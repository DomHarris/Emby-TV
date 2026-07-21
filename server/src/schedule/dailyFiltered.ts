import { makeDayGrid } from './localDay.js';
import { hash32, seededShuffle } from './prng.js';
import type { ChannelSchedule, ScheduleEntry } from './schedule.js';

const DAY_MS = 24 * 3600_000;
const STREAM_LOOKBACK_DAYS = 1096;
const MAX_DAYS = 100_000;
const MAX_SKIPS = 500_000;
const SHUFFLE_CACHE_MAX = 64;

/**
 * Gapless fixed-duration schedule whose eligible items can change by local
 * start date. Skipped items consume no timeline time, but still advance the
 * deterministic cycle cursor.
 */
export function makeDailyFilteredChannelSchedule(
  channelId: string,
  itemIds: readonly string[],
  durMsOf: (id: string) => number,
  epochMs: number,
  timeZone: string,
  isAllowed: (itemId: string, startMs: number) => boolean,
): ChannelSchedule {
  const base = [...itemIds].sort();
  if (base.length === 0) {
    return {
      cycleDurMs: 0,
      resolveWindow: () => [],
      entryAt: () => null,
      nowAndNext: () => ({ now: null, next: null }),
    };
  }
  const nominalDurMs = base.reduce((sum, id) => sum + durMsOf(id), 0);
  const grid = makeDayGrid(timeZone, epochMs - STREAM_LOOKBACK_DAYS * DAY_MS);
  const shuffleCache = new Map<number, string[]>();
  function order(n: number): string[] {
    const hit = shuffleCache.get(n);
    if (hit) return hit;
    const value = seededShuffle(base, `${channelId}:${n}`);
    if (shuffleCache.size >= SHUFFLE_CACHE_MAX) shuffleCache.delete(shuffleCache.keys().next().value!);
    shuffleCache.set(n, value);
    return value;
  }

  interface State { posMs: number; cycle: number; index: number }
  const states: State[] = [{
    posMs: grid.dayStart(0),
    cycle: 0,
    index: hash32(`${channelId}:offset`) % base.length,
  }];

  function walkDay(day: number, collect: boolean): ScheduleEntry[] {
    ensureState(day);
    let { posMs, cycle, index } = states[day];
    const end = grid.dayStart(day + 1);
    const entries: ScheduleEntry[] = [];
    let skips = 0;
    while (posMs < end) {
      const itemId = order(cycle)[index];
      index += 1;
      if (index >= base.length) {
        index = 0;
        cycle += 1;
      }
      if (!isAllowed(itemId, posMs)) {
        if (++skips > MAX_SKIPS) throw new Error('daily filtered schedule has no eligible items');
        continue;
      }
      skips = 0;
      const durMs = durMsOf(itemId);
      if (collect) entries.push({ itemId, startMs: posMs, endMs: posMs + durMs });
      posMs += durMs;
    }
    if (states.length === day + 1) states.push({ posMs, cycle, index });
    return entries;
  }

  function ensureState(day: number): void {
    if (day > MAX_DAYS) throw new Error(`schedule walk exceeded ${MAX_DAYS} days`);
    for (let i = states.length - 1; i < day; i++) walkDay(i, false);
  }

  function resolveWindow(fromMs: number, toMs: number): ScheduleEntry[] {
    if (toMs <= fromMs) return [];
    const first = grid.dayStart(0);
    if (toMs <= first) return [];
    const fromDay = Math.max(0, grid.dayIndex(Math.max(fromMs, first)) - 1);
    const toDay = grid.dayIndex(toMs - 1);
    const entries: ScheduleEntry[] = [];
    for (let day = fromDay; day <= toDay; day++) {
      for (const entry of walkDay(day, true)) {
        if (entry.endMs > fromMs && entry.startMs < toMs) entries.push(entry);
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

  return { cycleDurMs: nominalDurMs, resolveWindow, entryAt, nowAndNext };
}

