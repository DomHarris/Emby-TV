import { describe, expect, it } from 'vitest';
import { makeDailyMovieAllocation } from '../src/schedule/movieDedup.js';
import { makeDailyMovieSchedule } from '../src/schedule/dailyMovie.js';

const EPOCH = Date.parse('2026-01-01T00:00:00Z');
const DAY = 24 * 3_600_000;

describe('makeDailyMovieAllocation', () => {
  it('assigns shared items once and leaves unique items with their channel', () => {
    const allocation = makeDailyMovieAllocation([
      { channelId: 'narrow', movieIds: ['shared', 'shared'] },
      { channelId: 'broad', movieIds: ['shared', 'unique'] },
    ], EPOCH, 'Europe/London');
    const narrow = allocation.allowedMovieIds('narrow', EPOCH + DAY);
    const broad = allocation.allowedMovieIds('broad', EPOCH + DAY);
    expect(narrow).toEqual(new Set(['shared']));
    expect(broad).toEqual(new Set(['unique']));
  });

  it('gives a conflict to the channel with fewer alternatives', () => {
    const allocation = makeDailyMovieAllocation([
      { channelId: 'broad', movieIds: ['shared', 'b', 'c'] },
      { channelId: 'narrow', movieIds: ['shared'] },
    ], EPOCH, 'UTC');
    expect(allocation.allowedMovieIds('narrow', EPOCH).has('shared')).toBe(true);
    expect(allocation.allowedMovieIds('broad', EPOCH).has('shared')).toBe(false);
  });

  it('is stable across instances and query order, while equal ties can rotate by date', () => {
    const channels = [
      { channelId: 'first', movieIds: ['shared'] },
      { channelId: 'second', movieIds: ['shared'] },
    ];
    const a = makeDailyMovieAllocation(channels, EPOCH, 'UTC');
    const b = makeDailyMovieAllocation(channels, EPOCH, 'UTC');
    b.allowedMovieIds('second', EPOCH + 20 * DAY);
    for (let day = 0; day < 20; day++) {
      expect(a.allowedMovieIds('first', EPOCH + day * DAY)).toEqual(
        b.allowedMovieIds('first', EPOCH + day * DAY),
      );
    }
    const owners = new Set(Array.from({ length: 20 }, (_, day) =>
      a.allowedMovieIds('first', EPOCH + day * DAY).has('shared') ? 'first' : 'second'));
    expect(owners).toEqual(new Set(['first', 'second']));
  });

  it('uses the local start date, including across a DST transition', () => {
    const allocation = makeDailyMovieAllocation([
      { channelId: 'a', movieIds: ['shared'] },
      { channelId: 'b', movieIds: ['shared'] },
    ], EPOCH, 'Europe/London');
    const beforeMidnight = Date.parse('2026-03-29T22:59:00Z'); // 23:59 BST
    const afterMidnight = Date.parse('2026-03-29T23:01:00Z'); // 00:01 BST next day
    const beforeOwners = ['a', 'b'].filter((id) =>
      allocation.allowedMovieIds(id, beforeMidnight).has('shared'));
    const afterOwners = ['a', 'b'].filter((id) =>
      allocation.allowedMovieIds(id, afterMidnight).has('shared'));
    expect(beforeOwners).toHaveLength(1);
    expect(afterOwners).toHaveLength(1);
  });

  it('ignores channels and non-movie IDs that are not supplied to the allocator', () => {
    const allocation = makeDailyMovieAllocation([
      { channelId: 'curated', movieIds: ['movie'] },
    ], EPOCH, 'UTC');
    expect(allocation.allowedMovieIds('curated', EPOCH)).toEqual(new Set(['movie']));
    expect(allocation.allowedMovieIds('built-in', EPOCH)).toEqual(new Set());
  });

  it('prevents coordinated mixed channels from airing one movie on the same day', () => {
    const pools = [
      { channelId: 'a', movieIds: ['shared', 'a-only'] },
      { channelId: 'b', movieIds: ['shared', 'b-only'] },
    ];
    const allocation = makeDailyMovieAllocation(pools, EPOCH, 'UTC');
    const schedules = pools.map((pool) => makeDailyMovieSchedule({
      channelId: pool.channelId,
      streamIds: [`tv-${pool.channelId}`],
      movieIds: pool.movieIds,
      slotsFor: () => ({ durMs: 30 * 60_000 }),
      movieDurMs: () => 90 * 60_000,
      epochMs: EPOCH,
      timeZone: 'UTC',
      allowedMovieIds: (startMs) => allocation.allowedMovieIds(pool.channelId, startMs),
    }));
    for (let day = 5; day < 15; day++) {
      const movieChannels = new Map<string, Set<number>>();
      schedules.forEach((schedule, channelIndex) => {
        for (const entry of schedule.resolveWindow(EPOCH + day * DAY, EPOCH + (day + 1) * DAY)) {
          if (!entry.itemId.startsWith('tv-')) {
            const owners = movieChannels.get(entry.itemId) ?? new Set<number>();
            owners.add(channelIndex);
            movieChannels.set(entry.itemId, owners);
          }
        }
      });
      for (const owners of movieChannels.values()) expect(owners.size).toBe(1);
    }
  });
});
