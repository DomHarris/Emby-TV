import { hash32, seededShuffle } from './prng.js';

export interface ScheduleEntry {
  itemId: string;
  /** Concrete episode airing in this slot (random-episode channels only). */
  episodeId?: string;
  startMs: number;
  endMs: number;
}

export interface ChannelSchedule {
  cycleDurMs: number;
  resolveWindow(fromMs: number, toMs: number): ScheduleEntry[];
  entryAt(tMs: number): ScheduleEntry | null;
  nowAndNext(tMs: number): { now: ScheduleEntry | null; next: ScheduleEntry | null };
}

const SHUFFLE_CACHE_MAX = 64;

/**
 * Deterministic continuous schedule for one channel.
 *
 * The channel's items (sorted by id — canonical order) are shuffled per
 * "cycle" with a seed of `${channelId}:${cycleIndex}`; cycles run
 * back-to-back from a fixed epoch. Every cycle is the same length (the sum
 * of item durations is shuffle-invariant), so locating the cycle covering a
 * timestamp is plain division. A per-channel hash offset desynchronises
 * channels from each other.
 */
export function makeChannelSchedule(
  channelId: string,
  itemIds: readonly string[],
  durMsOf: (id: string) => number,
  epochMs: number,
): ChannelSchedule {
  const base = [...itemIds].sort();
  const cycleDurMs = base.reduce((sum, id) => sum + durMsOf(id), 0);
  const offsetMs = cycleDurMs > 0 ? hash32(`${channelId}:offset`) % cycleDurMs : 0;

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

  function resolveWindow(fromMs: number, toMs: number): ScheduleEntry[] {
    if (toMs <= fromMs || cycleDurMs === 0) return [];
    const entries: ScheduleEntry[] = [];
    // Channel-local timeline: 0 is where cycle 0 starts.
    const local = fromMs - epochMs + offsetMs;
    let n = Math.floor(local / cycleDurMs);
    for (;;) {
      const cycleStartAbs = epochMs - offsetMs + n * cycleDurMs;
      if (cycleStartAbs >= toMs) break;
      let pos = cycleStartAbs;
      for (const itemId of cycleOrder(n)) {
        const d = durMsOf(itemId);
        if (pos + d > fromMs && pos < toMs) {
          entries.push({ itemId, startMs: pos, endMs: pos + d });
        }
        pos += d;
        if (pos >= toMs) break;
      }
      n += 1;
    }
    return entries;
  }

  function entryAt(tMs: number): ScheduleEntry | null {
    return resolveWindow(tMs, tMs + 1)[0] ?? null;
  }

  function nowAndNext(tMs: number) {
    const win = resolveWindow(tMs, tMs + cycleDurMs);
    return { now: win[0] ?? null, next: win[1] ?? null };
  }

  return { cycleDurMs, resolveWindow, entryAt, nowAndNext };
}

export interface CycleSlot {
  /** Episode airing in this slot, when the item is a series with a per-cycle pick. */
  episodeId?: string;
  durMs: number;
}

/** What an item occupies within one cycle: a single slot, or several laid back-to-back (multipart stories). */
export type CycleSlots = CycleSlot | readonly CycleSlot[];

/** Walk guard: no sane query spans this many cycles from the epoch. */
const MAX_CYCLES = 500_000;

const EMPTY_SCHEDULE: ChannelSchedule = {
  cycleDurMs: 0,
  resolveWindow: () => [],
  entryAt: () => null,
  nowAndNext: () => ({ now: null, next: null }),
};

/**
 * Variable-length variant of {@link makeChannelSchedule} for channels whose
 * slot durations differ per cycle (random-episode channels: a series slot
 * takes the chosen episode's real runtime).
 *
 * Same canonical order, per-cycle shuffle seed, and offset desync as the
 * fixed-length engine — with a constant `slotFor` the two produce identical
 * timelines. Because cycle lengths vary, locating the cycle covering a
 * timestamp walks cumulative cycle starts from the epoch, lazily memoized
 * in both directions. `slotFor` must be a pure function of (itemId,
 * cycleIndex) with positive durations; returning an array airs the parts
 * back-to-back as consecutive entries (multipart stories).
 */
export function makeVariableChannelSchedule(
  channelId: string,
  itemIds: readonly string[],
  slotFor: (itemId: string, cycleIndex: number) => CycleSlots,
  epochMs: number,
): ChannelSchedule {
  const base = [...itemIds].sort();

  const partsOf = (id: string, n: number): readonly CycleSlot[] => {
    const slots = slotFor(id, n);
    return Array.isArray(slots) ? slots : [slots as CycleSlot];
  };

  const durCache = new Map<number, number>();
  function cycleDur(n: number): number {
    const hit = durCache.get(n);
    if (hit !== undefined) return hit;
    const dur = base.reduce(
      (sum, id) => sum + partsOf(id, n).reduce((s, p) => s + p.durMs, 0),
      0,
    );
    durCache.set(n, dur);
    return dur;
  }

  if (base.length === 0 || cycleDur(0) <= 0) return EMPTY_SCHEDULE;
  const offsetMs = hash32(`${channelId}:offset`) % cycleDur(0);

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

  // Cumulative cycle starts: startsFwd[i] = start of cycle i, startsBack[k] =
  // start of cycle -k (k >= 1). Grown on demand, never evicted — plain numbers.
  const startsFwd: number[] = [epochMs - offsetMs];
  const startsBack: number[] = [];
  const startOf = (n: number): number => (n >= 0 ? startsFwd[n] : startsBack[-n - 1]);

  /** Cycle index n such that startOf(n) <= t < startOf(n) + cycleDur(n). */
  function cycleAt(t: number): number {
    if (t >= startsFwd[0]) {
      let guard = 0;
      while (startsFwd[startsFwd.length - 1] + cycleDur(startsFwd.length - 1) <= t) {
        const last = startsFwd.length - 1;
        startsFwd.push(startsFwd[last] + cycleDur(last));
        if (++guard > MAX_CYCLES) throw new Error(`schedule walk exceeded ${MAX_CYCLES} cycles`);
      }
      // Greatest i with startsFwd[i] <= t (startsFwd is increasing).
      let lo = 0;
      let hi = startsFwd.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (startsFwd[mid] <= t) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    }
    let guard = 0;
    while (startsBack.length === 0 || startsBack[startsBack.length - 1] > t) {
      const k = startsBack.length + 1; // computing start of cycle -k
      const nextStart = k === 1 ? startsFwd[0] : startsBack[k - 2];
      startsBack.push(nextStart - cycleDur(-k));
      if (++guard > MAX_CYCLES) throw new Error(`schedule walk exceeded ${MAX_CYCLES} cycles`);
    }
    // Smallest k with startsBack[k-1] <= t (startsBack is decreasing).
    let lo = 0;
    let hi = startsBack.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (startsBack[mid] <= t) hi = mid;
      else lo = mid + 1;
    }
    return -(lo + 1);
  }

  function resolveWindow(fromMs: number, toMs: number): ScheduleEntry[] {
    if (toMs <= fromMs) return [];
    const entries: ScheduleEntry[] = [];
    let n = cycleAt(fromMs);
    let cycleStart = startOf(n);
    let guard = 0;
    while (cycleStart < toMs) {
      let pos = cycleStart;
      outer: for (const itemId of cycleOrder(n)) {
        for (const slot of partsOf(itemId, n)) {
          if (pos + slot.durMs > fromMs && pos < toMs) {
            const entry: ScheduleEntry = { itemId, startMs: pos, endMs: pos + slot.durMs };
            if (slot.episodeId !== undefined) entry.episodeId = slot.episodeId;
            entries.push(entry);
          }
          pos += slot.durMs;
          if (pos >= toMs) break outer;
        }
      }
      cycleStart += cycleDur(n);
      n += 1;
      if (++guard > MAX_CYCLES) throw new Error(`schedule walk exceeded ${MAX_CYCLES} cycles`);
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

  return { cycleDurMs: cycleDur(0), resolveWindow, entryAt, nowAndNext };
}
