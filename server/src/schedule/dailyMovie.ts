import { hash32, seededShuffle } from './prng.js';
import type { ChannelSchedule, CycleSlot, CycleSlots, ScheduleEntry } from './schedule.js';
import { makeDayGrid } from './localDay.js';

export { makeDayGrid } from './localDay.js';

/**
 * Daily-movie schedule for random-episode channels that mix movies with
 * series. Series (and flat videos) fill the timeline exactly like the
 * variable engine — per-cycle shuffled, one group pick per item per cycle —
 * while movies are lifted out into a daily overlay: each local calendar day
 * gets exactly one movie, chosen by a seeded no-repeat rotation, inserted at
 * the first group boundary after a seeded target time in the 16:00–20:00
 * window (so real starts land in the requested 4–9pm range; a rare monster
 * serial straddling the target can push it later).
 *
 * The stream is laid gaplessly from a fixed anchor (the local midnight
 * STREAM_LOOKBACK_DAYS before the schedule epoch); per-day walk states are
 * memoized so queries replay at most a couple of days. Times before the
 * anchor return no entries.
 */

/** How far before the schedule epoch the stream is defined (~3 years). */
const STREAM_LOOKBACK_DAYS = 1096;
const MAX_DAYS = 100_000;
const DAY_MS = 24 * 3600_000;
const MOVIE_WINDOW_START_HOUR = 16;
const MOVIE_WINDOW_JITTER_MS = 4 * 3600_000;

export interface DailyMovieOptions {
  channelId: string;
  /** Series/videos that fill the stream via per-cycle group picks. */
  streamIds: readonly string[];
  movieIds: readonly string[];
  slotsFor: (itemId: string, cycleIndex: number) => CycleSlots;
  movieDurMs: (id: string) => number;
  epochMs: number;
  timeZone: string;
  /** Movies this channel owns for the local day beginning at the supplied UTC ms. */
  allowedMovieIds?: (dayStartMs: number) => ReadonlySet<string>;
}

interface DayState {
  posMs: number;
  cycle: number;
  index: number; // position within cycleOrder(cycle)
}

const SHUFFLE_CACHE_MAX = 64;

export function makeDailyMovieSchedule(opts: DailyMovieOptions): ChannelSchedule {
  const { channelId, epochMs, timeZone } = opts;
  const base = [...opts.streamIds].sort();
  const movies = [...opts.movieIds].sort();
  if (base.length === 0 || movies.length === 0) {
    throw new Error('daily movie schedule needs at least one stream item and one movie');
  }

  const grid = makeDayGrid(timeZone, epochMs - STREAM_LOOKBACK_DAYS * DAY_MS);

  const partsOf = (id: string, n: number): readonly CycleSlot[] => {
    const slots = opts.slotsFor(id, n);
    return Array.isArray(slots) ? slots : [slots as CycleSlot];
  };

  const shuffleCache = new Map<number, string[]>();
  function cycleOrder(n: number): string[] {
    const hit = shuffleCache.get(n);
    if (hit) return hit;
    const order = seededShuffle(base, `${channelId}:${n}`);
    if (shuffleCache.size >= SHUFFLE_CACHE_MAX) {
      const oldest = shuffleCache.keys().next().value!;
      shuffleCache.delete(oldest);
    }
    shuffleCache.set(n, order);
    return order;
  }

  function movieTarget(day: number): number {
    return grid.wallHour(day, MOVIE_WINDOW_START_HOUR) +
      (hash32(`${channelId}:movietime:${day}`) % MOVIE_WINDOW_JITTER_MS);
  }

  /** Seeded no-repeat rotation: every movie airs once per `movies.length` days. */
  function movieOf(day: number): string | null {
    const allowed = opts.allowedMovieIds?.(grid.dayStart(day));
    const eligible = allowed ? movies.filter((id) => allowed.has(id)) : movies;
    if (eligible.length === 0) return null;
    const rotation = Math.floor(day / eligible.length);
    const order = seededShuffle(eligible, `${channelId}:movieorder:${rotation}`);
    return order[((day % eligible.length) + eligible.length) % eligible.length];
  }

  // Memoized state at the first slot decision of each day.
  const dayStates: DayState[] = [{ posMs: grid.dayStart(0), cycle: 0, index: 0 }];

  /** Lay day `d`'s slots; returns entries (some may straddle into day d+1). */
  function walkDay(d: number, collect: boolean): ScheduleEntry[] {
    ensureState(d);
    const state = dayStates[d];
    const dayEnd = grid.dayStart(d + 1);
    const entries: ScheduleEntry[] = [];
    let { posMs, cycle, index } = state;
    const target = movieTarget(d);
    let moviePlaced = false;
    while (posMs < dayEnd) {
      if (!moviePlaced && posMs >= target) {
        const movieId = movieOf(d);
        if (movieId !== null) {
          const durMs = opts.movieDurMs(movieId);
          if (collect) entries.push({ itemId: movieId, startMs: posMs, endMs: posMs + durMs });
          posMs += durMs;
        }
        moviePlaced = true;
        continue;
      }
      const itemId = cycleOrder(cycle)[index];
      for (const slot of partsOf(itemId, cycle)) {
        if (collect) {
          const entry: ScheduleEntry = { itemId, startMs: posMs, endMs: posMs + slot.durMs };
          if (slot.episodeId !== undefined) entry.episodeId = slot.episodeId;
          entries.push(entry);
        }
        posMs += slot.durMs;
      }
      index += 1;
      if (index >= base.length) {
        index = 0;
        cycle += 1;
      }
    }
    if (dayStates.length === d + 1) dayStates.push({ posMs, cycle, index });
    return entries;
  }

  function ensureState(d: number): void {
    if (d > MAX_DAYS) throw new Error(`schedule walk exceeded ${MAX_DAYS} days`);
    for (let i = dayStates.length - 1; i < d; i++) walkDay(i, false);
  }

  function resolveWindow(fromMs: number, toMs: number): ScheduleEntry[] {
    if (toMs <= fromMs) return [];
    const first = grid.dayStart(0);
    if (toMs <= first) return [];
    const dFrom = Math.max(0, grid.dayIndex(Math.max(fromMs, first)) - 1);
    const dTo = grid.dayIndex(toMs - 1);
    const entries: ScheduleEntry[] = [];
    for (let d = dFrom; d <= dTo; d++) {
      for (const e of walkDay(d, true)) {
        if (e.endMs > fromMs && e.startMs < toMs) entries.push(e);
      }
    }
    return entries;
  }

  function entryAt(tMs: number): ScheduleEntry | null {
    return resolveWindow(tMs, tMs + 1)[0] ?? null;
  }

  function nowAndNext(tMs: number) {
    const now = entryAt(tMs);
    return { now, next: now ? entryAt(now.endMs) : null };
  }

  return { cycleDurMs: DAY_MS, resolveWindow, entryAt, nowAndNext };
}
