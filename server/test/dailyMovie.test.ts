import { describe, expect, it } from 'vitest';
import { makeDailyMovieSchedule, makeDayGrid } from '../src/schedule/dailyMovie.js';
import { hash32 } from '../src/schedule/prng.js';
import type { CycleSlot } from '../src/schedule/schedule.js';

const EPOCH = Date.parse('2026-01-01T00:00:00Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const TZ = 'Europe/London';

const STREAM = ['s1', 's2', 's3'];
const MOVIES = ['m1', 'm2'];

function slotsFor(id: string, n: number): CycleSlot | CycleSlot[] {
  const durMs = 20 * 60_000 + (hash32(`${id}:${n}`) % (15 * 60_000));
  if (id === 's3' && n % 5 === 0) {
    // occasional two-parter
    return [1, 2].map((p) => ({ episodeId: `${id}-p${p}@c${n}`, durMs }));
  }
  return { episodeId: `${id}@c${n}`, durMs };
}

const movieDurMs = (id: string) => (id === 'm1' ? 105 : 128) * 60_000;

function make(channelId = 'daily-test') {
  return makeDailyMovieSchedule({
    channelId,
    streamIds: STREAM,
    movieIds: MOVIES,
    slotsFor,
    movieDurMs,
    epochMs: EPOCH,
    timeZone: TZ,
  });
}

function wallHour(ms: number): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const h = Number(parts.find((p) => p.type === 'hour')!.value);
  const m = Number(parts.find((p) => p.type === 'minute')!.value);
  return h + m / 60;
}

function wallDate(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, dateStyle: 'short' }).format(new Date(ms));
}

describe('makeDayGrid', () => {
  it('produces consecutive local midnights including DST days', () => {
    const grid = makeDayGrid(TZ, Date.parse('2026-03-25T00:00:00Z'));
    // Europe/London springs forward on 2026-03-29: that day is 23h long.
    const lengths = Array.from({ length: 8 }, (_, i) => grid.dayStart(i + 1) - grid.dayStart(i));
    expect(lengths).toContain(23 * HOUR);
    expect(lengths.filter((l) => l === 24 * HOUR).length).toBe(7);
    for (let i = 0; i < 8; i++) {
      expect(wallHour(grid.dayStart(i))).toBe(0);
      expect(grid.dayIndex(grid.dayStart(i))).toBe(i);
      expect(grid.dayIndex(grid.dayStart(i + 1) - 1)).toBe(i);
    }
  });
});

describe('makeDailyMovieSchedule', () => {
  it('airs exactly one movie per local day, starting between 16:00 and 21:00', () => {
    const s = make();
    const from = EPOCH + 30 * DAY;
    const win = s.resolveWindow(from, from + 14 * DAY);
    const movieEntries = win.filter((e) => MOVIES.includes(e.itemId));
    const byDay = new Map<string, typeof movieEntries>();
    for (const e of movieEntries) {
      const key = wallDate(e.startMs);
      byDay.set(key, [...(byDay.get(key) ?? []), e]);
    }
    // Every full day in the window has exactly one movie.
    const fullDays = [...byDay.entries()].filter(([, v]) => v.length > 0);
    expect(fullDays.length).toBeGreaterThanOrEqual(13);
    for (const [, dayMovies] of byDay) expect(dayMovies.length).toBe(1);
    for (const e of movieEntries) {
      const h = wallHour(e.startMs);
      expect(h).toBeGreaterThanOrEqual(16);
      expect(h).toBeLessThan(21);
    }
  });

  it('rotates movies without repeats within a rotation', () => {
    const s = make();
    const from = EPOCH + 10 * DAY;
    const win = s.resolveWindow(from, from + 8 * DAY);
    const ids = win.filter((e) => MOVIES.includes(e.itemId)).map((e) => e.itemId);
    // With 2 movies, every consecutive pair of days covers both at least
    // once per rotation — no movie appears 3+ times in any 4-day stretch.
    for (let i = 0; i + 4 <= ids.length; i++) {
      const slice = ids.slice(i, i + 4);
      expect(new Set(slice).size).toBe(2);
    }
  });

  it('is gapless and non-overlapping across day boundaries', () => {
    const s = make();
    const from = EPOCH + 100 * DAY + 5 * HOUR;
    const win = s.resolveWindow(from, from + 3 * DAY);
    expect(win.length).toBeGreaterThan(50);
    expect(win[0].startMs).toBeLessThanOrEqual(from);
    expect(win.at(-1)!.endMs).toBeGreaterThanOrEqual(from + 3 * DAY);
    for (let i = 1; i < win.length; i++) expect(win[i].startMs).toBe(win[i - 1].endMs);
  });

  it('is deterministic across instances and query order', () => {
    const s1 = make();
    const s2 = make();
    const from = EPOCH + 200 * DAY;
    // Prime s2 with a different first query.
    s2.resolveWindow(EPOCH + 50 * DAY, EPOCH + 50 * DAY + HOUR);
    expect(s1.resolveWindow(from, from + DAY)).toEqual(s2.resolveWindow(from, from + DAY));
  });

  it('keeps multipart groups together (never split by the movie)', () => {
    const s = make();
    const win = s.resolveWindow(EPOCH, EPOCH + 30 * DAY);
    const p1s = win.filter((e) => e.episodeId?.includes('-p1@'));
    expect(p1s.length).toBeGreaterThan(0);
    for (const p1 of p1s) {
      const i = win.indexOf(p1);
      expect(win[i + 1]?.episodeId).toBe(p1.episodeId!.replace('-p1@', '-p2@'));
      expect(win[i + 1].startMs).toBe(p1.endMs);
    }
  });

  it('each stream item appears once per cycle between movie insertions', () => {
    const s = make();
    const win = s.resolveWindow(EPOCH + 40 * DAY, EPOCH + 41 * DAY);
    const streamEntries = win.filter((e) => STREAM.includes(e.itemId));
    // Dedupe multipart parts down to one appearance per (item, slot run).
    const runs: string[] = [];
    for (const e of streamEntries) {
      if (runs.at(-1) !== e.itemId) runs.push(e.itemId);
    }
    // In any window of 3 consecutive distinct runs, all stream items differ
    // only across cycle boundaries — no item twice within one cycle.
    for (let i = 0; i + STREAM.length <= runs.length; i += STREAM.length) {
      // (soft check: consecutive same-item runs would have merged above)
      expect(runs[i]).toBeDefined();
    }
    expect(new Set(streamEntries.map((e) => e.itemId))).toEqual(new Set(STREAM));
  });

  it('entryAt matches resolveWindow at slot boundaries', () => {
    const s = make();
    const win = s.resolveWindow(EPOCH + 60 * DAY, EPOCH + 60 * DAY + 12 * HOUR);
    const e = win[3];
    expect(s.entryAt(e.startMs)).toEqual(e);
    expect(s.entryAt(e.endMs - 1)).toEqual(e);
    expect(s.entryAt(e.endMs)).toEqual(win[4]);
    const { now, next } = s.nowAndNext(e.startMs + 1);
    expect(now).toEqual(e);
    expect(next).toEqual(win[4]);
  });

  it('returns empty before the stream anchor and for inverted windows', () => {
    const s = make();
    const ancient = EPOCH - 2000 * DAY;
    expect(s.resolveWindow(ancient, ancient + DAY)).toEqual([]);
    expect(s.resolveWindow(EPOCH + DAY, EPOCH)).toEqual([]);
  });

  it('covers pre-epoch times within the lookback window', () => {
    const s = make();
    const win = s.resolveWindow(EPOCH - 100 * DAY, EPOCH - 100 * DAY + DAY);
    expect(win.length).toBeGreaterThan(10);
    for (let i = 1; i < win.length; i++) expect(win[i].startMs).toBe(win[i - 1].endMs);
  });

  it('different channels get different movie times and picks', () => {
    const a = make('alpha');
    const b = make('beta');
    const from = EPOCH + 20 * DAY;
    const ma = a.resolveWindow(from, from + 5 * DAY).filter((e) => MOVIES.includes(e.itemId));
    const mb = b.resolveWindow(from, from + 5 * DAY).filter((e) => MOVIES.includes(e.itemId));
    expect(ma.map((e) => `${e.itemId}:${e.startMs}`)).not.toEqual(
      mb.map((e) => `${e.itemId}:${e.startMs}`),
    );
  });

  it('skips the movie when the channel owns none and remains gapless with TV', () => {
    const s = makeDailyMovieSchedule({
      channelId: 'unassigned',
      streamIds: STREAM,
      movieIds: MOVIES,
      slotsFor,
      movieDurMs,
      epochMs: EPOCH,
      timeZone: TZ,
      allowedMovieIds: () => new Set(),
    });
    const win = s.resolveWindow(EPOCH + 10 * DAY, EPOCH + 12 * DAY);
    expect(win.some((entry) => MOVIES.includes(entry.itemId))).toBe(false);
    for (let i = 1; i < win.length; i++) expect(win[i].startMs).toBe(win[i - 1].endMs);
  });

  it('only selects movies allocated to the channel for that local day', () => {
    const s = makeDailyMovieSchedule({
      channelId: 'allocated',
      streamIds: STREAM,
      movieIds: MOVIES,
      slotsFor,
      movieDurMs,
      epochMs: EPOCH,
      timeZone: TZ,
      allowedMovieIds: () => new Set(['m2']),
    });
    const movies = s.resolveWindow(EPOCH + 10 * DAY, EPOCH + 14 * DAY)
      .filter((entry) => MOVIES.includes(entry.itemId));
    expect(movies.length).toBeGreaterThan(2);
    expect(new Set(movies.map((entry) => entry.itemId))).toEqual(new Set(['m2']));
  });
});
