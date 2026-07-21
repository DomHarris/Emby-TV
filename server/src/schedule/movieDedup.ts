import { makeDayGrid } from './localDay.js';
import { hash32 } from './prng.js';

const DAY_MS = 24 * 3600_000;
const STREAM_LOOKBACK_DAYS = 1096;

export interface CuratedMoviePool {
  channelId: string;
  movieIds: readonly string[];
}

export interface DailyMovieAllocation {
  allowedMovieIds(channelId: string, startMs: number): ReadonlySet<string>;
}

/**
 * Assign each movie to one curated channel per local day. Channels with the
 * fewest alternatives win; equal pools rotate deterministically by day.
 */
export function makeDailyMovieAllocation(
  channels: readonly CuratedMoviePool[],
  epochMs: number,
  timeZone: string,
): DailyMovieAllocation {
  const pools = channels.map((channel, index) => ({
    channelId: channel.channelId,
    index,
    movies: new Set(channel.movieIds),
  }));
  const byMovie = new Map<string, typeof pools>();
  for (const pool of pools) {
    for (const movieId of pool.movies) {
      const candidates = byMovie.get(movieId) ?? [];
      candidates.push(pool);
      byMovie.set(movieId, candidates);
    }
  }

  const grid = makeDayGrid(timeZone, epochMs - STREAM_LOOKBACK_DAYS * DAY_MS);
  const cache = new Map<number, Map<string, ReadonlySet<string>>>();

  function allocation(day: number): Map<string, ReadonlySet<string>> {
    const hit = cache.get(day);
    if (hit) return hit;
    const mutable = new Map(pools.map((pool) => [pool.channelId, new Set<string>()]));
    for (const [movieId, candidates] of byMovie) {
      const owner = [...candidates].sort((a, b) =>
        a.movies.size - b.movies.size ||
        hash32(`${day}:${movieId}:${a.channelId}`) - hash32(`${day}:${movieId}:${b.channelId}`) ||
        a.index - b.index
      )[0];
      mutable.get(owner.channelId)!.add(movieId);
    }
    const result = new Map<string, ReadonlySet<string>>(mutable);
    cache.set(day, result);
    return result;
  }

  return {
    allowedMovieIds(channelId: string, startMs: number): ReadonlySet<string> {
      const day = grid.dayIndex(startMs);
      if (day < 0) return new Set();
      return allocation(day).get(channelId) ?? new Set();
    },
  };
}

