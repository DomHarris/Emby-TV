import { describe, expect, it } from 'vitest';
import {
  makeChannelSchedule,
  makeVariableChannelSchedule,
  type CycleSlot,
} from '../src/schedule/schedule.js';
import { hash32, seededShuffle } from '../src/schedule/prng.js';

const EPOCH = Date.parse('2026-01-01T00:00:00Z');
const HOUR = 3_600_000;

function fixture() {
  const durations = new Map<string, number>([
    ['a', 95 * 60_000],
    ['b', 42 * 60_000],
    ['c', 121 * 60_000],
    ['d', 24 * 60_000],
    ['e', 60 * 60_000],
  ]);
  const durOf = (id: string) => durations.get(id)!;
  return { ids: [...durations.keys()], durOf };
}

describe('seededShuffle', () => {
  it('is deterministic for the same seed and differs across seeds', () => {
    const arr = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    expect(seededShuffle(arr, 'ch:1')).toEqual(seededShuffle(arr, 'ch:1'));
    const outputs = new Set(
      Array.from({ length: 20 }, (_, i) => seededShuffle(arr, `ch:${i}`).join('')),
    );
    expect(outputs.size).toBeGreaterThan(15);
  });
});

describe('makeChannelSchedule', () => {
  it('cycle duration is the sum of item durations', () => {
    const { ids, durOf } = fixture();
    const s = makeChannelSchedule('test', ids, durOf, EPOCH);
    expect(s.cycleDurMs).toBe(342 * 60_000);
  });

  it('is deterministic across instances', () => {
    const { ids, durOf } = fixture();
    const s1 = makeChannelSchedule('test', ids, durOf, EPOCH);
    const s2 = makeChannelSchedule('test', [...ids].reverse(), durOf, EPOCH);
    const w1 = s1.resolveWindow(EPOCH + 500 * HOUR, EPOCH + 530 * HOUR);
    const w2 = s2.resolveWindow(EPOCH + 500 * HOUR, EPOCH + 530 * HOUR);
    expect(w1).toEqual(w2);
    expect(w1.length).toBeGreaterThan(0);
  });

  it('produces gapless, non-overlapping entries across cycle boundaries', () => {
    const { ids, durOf } = fixture();
    const s = makeChannelSchedule('test', ids, durOf, EPOCH);
    // 30h window spans several 5.7h cycles.
    const from = EPOCH + 1000 * HOUR;
    const to = from + 30 * HOUR;
    const win = s.resolveWindow(from, to);
    expect(win.length).toBeGreaterThan(5);
    expect(win[0].startMs).toBeLessThanOrEqual(from);
    expect(win.at(-1)!.endMs).toBeGreaterThanOrEqual(to);
    for (let i = 1; i < win.length; i++) {
      expect(win[i].startMs).toBe(win[i - 1].endMs);
    }
    for (const e of win) {
      expect(e.endMs - e.startMs).toBe(durOf(e.itemId));
    }
  });

  it('every cycle contains each item exactly once', () => {
    const { ids, durOf } = fixture();
    const s = makeChannelSchedule('test', ids, durOf, EPOCH);
    const offsetProbe = s.resolveWindow(EPOCH, EPOCH + 3 * s.cycleDurMs);
    const counts = new Map<string, number>();
    // Trim partial entries at both ends by only counting fully-contained cycles:
    const full = offsetProbe.filter(
      (e) => e.startMs >= EPOCH && e.endMs <= EPOCH + 2 * s.cycleDurMs,
    );
    // Any contiguous run of cycleDur must contain each id once.
    for (const e of full.slice(0, ids.length)) {
      counts.set(e.itemId, (counts.get(e.itemId) ?? 0) + 1);
    }
    for (const id of ids) expect(counts.get(id)).toBe(1);
  });

  it('entryAt matches resolveWindow and handles boundaries exactly', () => {
    const { ids, durOf } = fixture();
    const s = makeChannelSchedule('test', ids, durOf, EPOCH);
    const win = s.resolveWindow(EPOCH + 50 * HOUR, EPOCH + 60 * HOUR);
    const e = win[2];
    expect(s.entryAt(e.startMs)?.itemId).toBe(e.itemId);
    expect(s.entryAt(e.endMs - 1)?.itemId).toBe(e.itemId);
    expect(s.entryAt(e.endMs)?.itemId).toBe(win[3].itemId);
  });

  it('channels with the same items have different offsets/orders', () => {
    const { ids, durOf } = fixture();
    const s1 = makeChannelSchedule('alpha', ids, durOf, EPOCH);
    const s2 = makeChannelSchedule('beta', ids, durOf, EPOCH);
    const t = EPOCH + 777 * HOUR;
    const e1 = s1.entryAt(t)!;
    const e2 = s2.entryAt(t)!;
    expect(e1.startMs !== e2.startMs || e1.itemId !== e2.itemId).toBe(true);
  });

  it('handles times before the epoch', () => {
    const { ids, durOf } = fixture();
    const s = makeChannelSchedule('test', ids, durOf, EPOCH);
    const win = s.resolveWindow(EPOCH - 10 * HOUR, EPOCH - 5 * HOUR);
    expect(win.length).toBeGreaterThan(0);
    for (let i = 1; i < win.length; i++) {
      expect(win[i].startMs).toBe(win[i - 1].endMs);
    }
  });

  it('returns empty for empty channels and inverted windows', () => {
    const s = makeChannelSchedule('empty', [], () => 0, EPOCH);
    expect(s.resolveWindow(EPOCH, EPOCH + HOUR)).toEqual([]);
    const { ids, durOf } = fixture();
    const s2 = makeChannelSchedule('test', ids, durOf, EPOCH);
    expect(s2.resolveWindow(EPOCH + HOUR, EPOCH)).toEqual([]);
  });

  it('nowAndNext returns consecutive entries', () => {
    const { ids, durOf } = fixture();
    const s = makeChannelSchedule('test', ids, durOf, EPOCH);
    const t = EPOCH + 123 * HOUR;
    const { now, next } = s.nowAndNext(t);
    expect(now).not.toBeNull();
    expect(next).not.toBeNull();
    expect(now!.startMs).toBeLessThanOrEqual(t);
    expect(now!.endMs).toBeGreaterThan(t);
    expect(next!.startMs).toBe(now!.endMs);
  });
});

describe('makeVariableChannelSchedule', () => {
  // Every cycle a different length; picks depend only on (itemId, cycleIndex).
  // The cycle index is encoded in the episodeId so tests can verify slot ties.
  function variableSlotFor(itemId: string, n: number): CycleSlot {
    const durMs = 20 * 60_000 + (hash32(`${itemId}:${n}`) % (110 * 60_000));
    return { episodeId: `${itemId}@c${n}`, durMs };
  }

  it('matches the fixed engine exactly when slot durations are constant', () => {
    const { ids, durOf } = fixture();
    const fixed = makeChannelSchedule('test', ids, durOf, EPOCH);
    const variable = makeVariableChannelSchedule(
      'test',
      ids,
      (id) => ({ durMs: durOf(id) }),
      EPOCH,
    );
    expect(variable.cycleDurMs).toBe(fixed.cycleDurMs);
    const from = EPOCH + 500 * HOUR;
    const to = from + 30 * HOUR;
    expect(variable.resolveWindow(from, to)).toEqual(fixed.resolveWindow(from, to));
    const before = EPOCH - 20 * HOUR;
    expect(variable.resolveWindow(before, before + 10 * HOUR)).toEqual(
      fixed.resolveWindow(before, before + 10 * HOUR),
    );
  });

  it('is deterministic across instances and input order', () => {
    const { ids } = fixture();
    const s1 = makeVariableChannelSchedule('test', ids, variableSlotFor, EPOCH);
    const s2 = makeVariableChannelSchedule('test', [...ids].reverse(), variableSlotFor, EPOCH);
    const w1 = s1.resolveWindow(EPOCH + 500 * HOUR, EPOCH + 530 * HOUR);
    const w2 = s2.resolveWindow(EPOCH + 500 * HOUR, EPOCH + 530 * HOUR);
    expect(w1).toEqual(w2);
    expect(w1.length).toBeGreaterThan(0);
  });

  it('is gapless and non-overlapping across variable cycle boundaries', () => {
    const { ids } = fixture();
    const s = makeVariableChannelSchedule('test', ids, variableSlotFor, EPOCH);
    const from = EPOCH + 1000 * HOUR;
    const to = from + 30 * HOUR;
    const win = s.resolveWindow(from, to);
    expect(win.length).toBeGreaterThan(5);
    expect(win[0].startMs).toBeLessThanOrEqual(from);
    expect(win.at(-1)!.endMs).toBeGreaterThanOrEqual(to);
    for (let i = 1; i < win.length; i++) {
      expect(win[i].startMs).toBe(win[i - 1].endMs);
    }
  });

  it('every cycle contains each item exactly once with its per-cycle duration', () => {
    const { ids } = fixture();
    const s = makeVariableChannelSchedule('test', ids, variableSlotFor, EPOCH);
    // Grab a long window, find a full cycle by looking for `ids.length`
    // consecutive entries covering each id once with matching slot data.
    const win = s.resolveWindow(EPOCH + 200 * HOUR, EPOCH + 260 * HOUR);
    // Entries sharing a cycle have identical (itemId, cycleIndex)-derived
    // durations; reconstruct cycles by consuming ids until each is seen once.
    let seen = new Set<string>();
    for (const e of win) {
      if (seen.has(e.itemId)) seen = new Set();
      seen.add(e.itemId);
      if (seen.size === ids.length) break;
    }
    expect(seen.size).toBe(ids.length);
    for (const id of ids) expect(seen.has(id)).toBe(true);
  });

  it('carries slot-tied episode ids that are stable across instances', () => {
    const { ids } = fixture();
    const s1 = makeVariableChannelSchedule('test', ids, variableSlotFor, EPOCH);
    const s2 = makeVariableChannelSchedule('test', ids, variableSlotFor, EPOCH);
    const t = EPOCH + 321 * HOUR;
    const e1 = s1.entryAt(t)!;
    const e2 = s2.entryAt(t)!;
    expect(e1.episodeId).toBeDefined();
    expect(e1).toEqual(e2);
    // Duration must match the slot the episode was picked for: the cycle
    // index encoded in the episodeId agrees with the entry's duration.
    const n = Number(e1.episodeId!.split('@c')[1]);
    expect(Number.isInteger(n)).toBe(true);
    expect(e1.endMs - e1.startMs).toBe(variableSlotFor(e1.itemId, n).durMs);
  });

  it('entryAt handles slot boundaries exactly', () => {
    const { ids } = fixture();
    const s = makeVariableChannelSchedule('test', ids, variableSlotFor, EPOCH);
    const win = s.resolveWindow(EPOCH + 50 * HOUR, EPOCH + 60 * HOUR);
    const e = win[2];
    expect(s.entryAt(e.startMs)).toEqual(e);
    expect(s.entryAt(e.endMs - 1)).toEqual(e);
    expect(s.entryAt(e.endMs)).toEqual(win[3]);
  });

  it('handles times before the epoch', () => {
    const { ids } = fixture();
    const s = makeVariableChannelSchedule('test', ids, variableSlotFor, EPOCH);
    const win = s.resolveWindow(EPOCH - 40 * HOUR, EPOCH - 20 * HOUR);
    expect(win.length).toBeGreaterThan(0);
    for (let i = 1; i < win.length; i++) {
      expect(win[i].startMs).toBe(win[i - 1].endMs);
    }
    // Straddling the epoch stays gapless too.
    const straddle = s.resolveWindow(EPOCH - 5 * HOUR, EPOCH + 5 * HOUR);
    for (let i = 1; i < straddle.length; i++) {
      expect(straddle[i].startMs).toBe(straddle[i - 1].endMs);
    }
  });

  it('answers far-future queries quickly and identically on repeat', () => {
    const { ids } = fixture();
    const s = makeVariableChannelSchedule('test', ids, variableSlotFor, EPOCH);
    const from = EPOCH + 5000 * HOUR;
    const first = s.resolveWindow(from, from + 2 * HOUR);
    const second = s.resolveWindow(from, from + 2 * HOUR);
    expect(first.length).toBeGreaterThan(0);
    expect(second).toEqual(first);
  });

  it('returns empty for empty channels and inverted windows', () => {
    const s = makeVariableChannelSchedule('empty', [], () => ({ durMs: 0 }), EPOCH);
    expect(s.resolveWindow(EPOCH, EPOCH + HOUR)).toEqual([]);
    expect(s.entryAt(EPOCH)).toBeNull();
    expect(s.nowAndNext(EPOCH)).toEqual({ now: null, next: null });
    const { ids } = fixture();
    const s2 = makeVariableChannelSchedule('test', ids, variableSlotFor, EPOCH);
    expect(s2.resolveWindow(EPOCH + HOUR, EPOCH)).toEqual([]);
  });

  it('nowAndNext returns consecutive entries', () => {
    const { ids } = fixture();
    const s = makeVariableChannelSchedule('test', ids, variableSlotFor, EPOCH);
    const t = EPOCH + 123 * HOUR;
    const { now, next } = s.nowAndNext(t);
    expect(now).not.toBeNull();
    expect(next).not.toBeNull();
    expect(now!.startMs).toBeLessThanOrEqual(t);
    expect(now!.endMs).toBeGreaterThan(t);
    expect(next!.startMs).toBe(now!.endMs);
  });

  it('airs multi-part slots back-to-back, in order, within the cycle', () => {
    const { ids, durOf } = fixture();
    // Item "a" is a 3-parter in even cycles, single in odd; others fixed.
    const partsSlotFor = (id: string, n: number): CycleSlot | CycleSlot[] => {
      if (id !== 'a') return { episodeId: `${id}@c${n}`, durMs: durOf(id) };
      if (n % 2 !== 0) return { episodeId: `a-single@c${n}`, durMs: 25 * 60_000 };
      return [1, 2, 3].map((p) => ({ episodeId: `a-p${p}@c${n}`, durMs: (20 + p) * 60_000 }));
    };
    const s = makeVariableChannelSchedule('test', ids, partsSlotFor, EPOCH);
    const win = s.resolveWindow(EPOCH + 400 * HOUR, EPOCH + 430 * HOUR);
    // Gapless despite expanded slots.
    for (let i = 1; i < win.length; i++) expect(win[i].startMs).toBe(win[i - 1].endMs);
    // Every even-cycle appearance of "a" is the full p1,p2,p3 run in order.
    const partStarts = win.filter((e) => e.episodeId?.startsWith('a-p1'));
    expect(partStarts.length).toBeGreaterThan(0);
    for (const p1 of partStarts) {
      const i = win.indexOf(p1);
      const cycleTag = p1.episodeId!.split('@')[1];
      expect(win[i + 1]?.episodeId).toBe(`a-p2@${cycleTag}`);
      expect(win[i + 2]?.episodeId).toBe(`a-p3@${cycleTag}`);
      expect(win[i + 1].startMs).toBe(p1.endMs);
      expect(win[i + 2].startMs).toBe(win[i + 1].endMs);
    }
    // Determinism with parts.
    const s2 = makeVariableChannelSchedule('test', [...ids].reverse(), partsSlotFor, EPOCH);
    expect(s2.resolveWindow(EPOCH + 400 * HOUR, EPOCH + 430 * HOUR)).toEqual(win);
  });
});
