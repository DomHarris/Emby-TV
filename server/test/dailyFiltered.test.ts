import { describe, expect, it } from 'vitest';
import { makeDailyFilteredChannelSchedule } from '../src/schedule/dailyFiltered.js';

const EPOCH = Date.parse('2026-01-01T00:00:00Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('makeDailyFilteredChannelSchedule', () => {
  it('skips unavailable movies and keeps mixed channels gapless with TV', () => {
    const schedule = makeDailyFilteredChannelSchedule(
      'mixed', ['movie', 'tv'], () => HOUR, EPOCH, 'UTC', (id) => id === 'tv',
    );
    const entries = schedule.resolveWindow(EPOCH, EPOCH + 6 * HOUR);
    expect(entries.map((entry) => entry.itemId)).toEqual(Array(6).fill('tv'));
    for (let i = 1; i < entries.length; i++) expect(entries[i].startMs).toBe(entries[i - 1].endMs);
  });

  it('supports the movie-only fallback without going off air', () => {
    const allowed = new Set<string>();
    const schedule = makeDailyFilteredChannelSchedule(
      'movies', ['m1', 'm2'], () => HOUR, EPOCH, 'UTC',
      (id) => allowed.has(id) || allowed.size === 0,
    );
    const entries = schedule.resolveWindow(EPOCH, EPOCH + 4 * HOUR);
    expect(entries).toHaveLength(4);
    expect(new Set(entries.map((entry) => entry.itemId))).toEqual(new Set(['m1', 'm2']));
  });

  it('owns a movie by its local start date when it crosses midnight', () => {
    const schedule = makeDailyFilteredChannelSchedule(
      'crossing', ['movie'], () => 25 * HOUR, EPOCH, 'UTC', () => true,
    );
    const entries = schedule.resolveWindow(EPOCH, EPOCH + 3 * DAY);
    const crossing = entries.find((entry) => entry.startMs < EPOCH + DAY && entry.endMs > EPOCH + DAY);
    expect(crossing).toBeDefined();
    expect(schedule.entryAt(EPOCH + DAY)).toEqual(crossing);
  });

  it('is deterministic across instances and query order', () => {
    const make = () => makeDailyFilteredChannelSchedule(
      'stable', ['m1', 'm2', 'tv'], () => HOUR, EPOCH, 'Europe/London',
      (id, startMs) => id === 'tv' || Math.floor(startMs / DAY) % 2 === 0,
    );
    const a = make();
    const b = make();
    b.resolveWindow(EPOCH + 2 * DAY, EPOCH + 3 * DAY);
    expect(a.resolveWindow(EPOCH + 10 * DAY, EPOCH + 11 * DAY)).toEqual(
      b.resolveWindow(EPOCH + 10 * DAY, EPOCH + 11 * DAY),
    );
  });
});
