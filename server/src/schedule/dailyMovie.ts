import { hash32, seededShuffle } from './prng.js';
import type { ChannelSchedule, CycleSlot, CycleSlots, ScheduleEntry } from './schedule.js';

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

interface WallParts {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
}

function wallPartsAt(fmt: Intl.DateTimeFormat, ms: number): WallParts {
  const p: Record<string, number> = {};
  for (const part of fmt.formatToParts(new Date(ms))) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  return { y: p.year, mo: p.month, d: p.day, h: p.hour, mi: p.minute, s: p.second };
}

/** UTC ms at which the wall clock in `fmt`'s zone reads y-mo-d h:00:00. */
function wallToUtc(fmt: Intl.DateTimeFormat, y: number, mo: number, d: number, h: number): number {
  const target = Date.UTC(y, mo - 1, d, h);
  let ms = target;
  for (let i = 0; i < 2; i++) {
    const w = wallPartsAt(fmt, ms);
    const asUtc = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
    ms -= asUtc - target;
  }
  return ms;
}

/**
 * Lazily-extended grid of local calendar days from an anchor midnight.
 * Handles DST (23/25h days) because each start is computed from the wall
 * calendar, not by adding 24h.
 */
export function makeDayGrid(timeZone: string, anchorMs: number) {
  const fmt = partsFormatter(timeZone);
  const a = wallPartsAt(fmt, anchorMs);
  const starts: number[] = [wallToUtc(fmt, a.y, a.mo, a.d, 0)];
  const dates: WallParts[] = [a];

  function ensure(index: number): void {
    if (index > MAX_DAYS) throw new Error(`day grid walk exceeded ${MAX_DAYS} days`);
    while (starts.length <= index) {
      const prev = dates[starts.length - 1];
      const nextDate = new Date(Date.UTC(prev.y, prev.mo - 1, prev.d + 1, 12));
      const next: WallParts = {
        y: nextDate.getUTCFullYear(),
        mo: nextDate.getUTCMonth() + 1,
        d: nextDate.getUTCDate(),
        h: 0,
        mi: 0,
        s: 0,
      };
      dates.push(next);
      starts.push(wallToUtc(fmt, next.y, next.mo, next.d, 0));
    }
  }

  return {
    /** Day index containing `ms`, or -1 before the anchor. */
    dayIndex(ms: number): number {
      if (ms < starts[0]) return -1;
      // Estimate then correct — day lengths only deviate by DST hours.
      let i = Math.max(0, Math.floor((ms - starts[0]) / DAY_MS) - 2);
      ensure(i + 1);
      for (;;) {
        ensure(i + 1);
        if (ms < starts[i]) i -= 1;
        else if (ms >= starts[i + 1]) i += 1;
        else return i;
        if (i < 0) return -1;
      }
    },
    dayStart(index: number): number {
      ensure(index);
      return starts[index];
    },
    /** UTC ms at wall-clock `hour` on day `index`. */
    wallHour(index: number, hour: number): number {
      ensure(index);
      const d = dates[index];
      return wallToUtc(fmt, d.y, d.mo, d.d, hour);
    },
  };
}

export interface DailyMovieOptions {
  channelId: string;
  /** Series/videos that fill the stream via per-cycle group picks. */
  streamIds: readonly string[];
  movieIds: readonly string[];
  slotsFor: (itemId: string, cycleIndex: number) => CycleSlots;
  movieDurMs: (id: string) => number;
  epochMs: number;
  timeZone: string;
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
  function movieOf(day: number): string {
    const rotation = Math.floor(day / movies.length);
    const order = seededShuffle(movies, `${channelId}:movieorder:${rotation}`);
    return order[((day % movies.length) + movies.length) % movies.length];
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
        const durMs = opts.movieDurMs(movieId);
        if (collect) entries.push({ itemId: movieId, startMs: posMs, endMs: posMs + durMs });
        posMs += durMs;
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
