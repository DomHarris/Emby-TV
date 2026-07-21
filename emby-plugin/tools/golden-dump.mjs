// Golden-file generator for the C# port of the emby-guide scheduling engine.
//
// Dumps PRNG streams, shuffles, day grids, and schedule outputs from the Node
// implementation (the reference) into tests/EmbyGuide.Core.Tests/golden/*.json.
// The xUnit suite replays the same inputs through EmbyGuide.Core and asserts
// bit-exact equality. Deterministic fixture callbacks (slotFor / isAllowed /
// durations) are defined purely in terms of hash32, which the `prng` section
// verifies independently — so if section 1 passes, the callbacks are known to
// agree on both sides.
//
// Usage: node emby-plugin/tools/golden-dump.mjs   (run from the repo root;
// requires `npm run build` in server/ first)

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '../../server/dist/schedule');

const { xmur3, mulberry32, seededShuffle, hash32 } = await import(join(dist, 'prng.js'));
const { makeChannelSchedule, makeVariableChannelSchedule } = await import(join(dist, 'schedule.js'));
const { makeDailyMovieSchedule } = await import(join(dist, 'dailyMovie.js'));
const { makeDailyFilteredChannelSchedule } = await import(join(dist, 'dailyFiltered.js'));
const { makeDailyMovieAllocation } = await import(join(dist, 'movieDedup.js'));
const { makeDayGrid } = await import(join(dist, 'localDay.js'));
const { groupMultipart, parsePartName } = await import(join(dist, 'multipart.js'));
const { pickEpisodeIndex } = await import(join(dist, 'episodePick.js'));

const EPOCH_MS = Date.UTC(2026, 0, 1); // 1767225600000 — the schedule epoch
const DAY_MS = 24 * 3600_000;

/** IEEE 754 bits of a double as fixed-width hex — exact cross-language compare. */
function doubleBits(x) {
  const buf = new ArrayBuffer(8);
  new DataView(buf).setFloat64(0, x);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Zones chosen for DST nastiness: fall-back/spring-forward in both hemispheres
// plus Lord Howe's 30-minute DST shift. Keep to stable, well-known zones so
// Node ICU and .NET OS tzdata agree.
const ZONES = ['UTC', 'Europe/London', 'America/New_York', 'Australia/Lord_Howe', 'Pacific/Auckland'];

// Probe instants: around every 2026 DST transition in the zones above, plus
// pre-epoch history (2024/2025) and far future. All UTC ms.
const PROBES = [
  EPOCH_MS,
  EPOCH_MS + 1,
  EPOCH_MS - 1,
  Date.UTC(2024, 1, 29, 12, 0, 0), // leap day
  Date.UTC(2025, 5, 15, 3, 30, 0),
  Date.UTC(2026, 2, 8, 6, 59, 59), // US spring-forward boundary (07:00 UTC)
  Date.UTC(2026, 2, 8, 7, 0, 1),
  Date.UTC(2026, 2, 29, 0, 59, 59), // UK spring-forward (01:00 UTC)
  Date.UTC(2026, 2, 29, 1, 0, 1),
  Date.UTC(2026, 3, 4, 14, 0, 0), // Lord Howe / NZ fall-back weekend
  Date.UTC(2026, 8, 26, 14, 0, 0), // NZ spring-forward weekend
  Date.UTC(2026, 9, 25, 0, 30, 0), // UK fall-back half-window
  Date.UTC(2026, 9, 25, 1, 30, 0),
  Date.UTC(2026, 10, 1, 5, 30, 0), // US fall-back
  Date.UTC(2026, 10, 1, 6, 30, 0),
  Date.UTC(2027, 6, 4, 20, 15, 30),
];

const out = { meta: { epochMs: EPOCH_MS, generated: 'golden-dump.mjs' } };

// ---------------------------------------------------------------- 1. prng
{
  const seeds = ['', 'a', 'hello world', 'ch-3:offset', 'movies:12', 'café:1', 'ch-1:-5', '☃:snow'];
  out.prng = seeds.map((seed) => {
    const next = xmur3(seed);
    const xm = Array.from({ length: 16 }, () => next());
    const rng = mulberry32(xmur3(seed)());
    const doubles = Array.from({ length: 32 }, () => doubleBits(rng()));
    return { seed, hash32: hash32(seed), xmur3: xm, mulberry32Bits: doubles };
  });
}

// ------------------------------------------------------------ 2. shuffles
{
  out.shuffles = [];
  for (const n of [1, 2, 5, 13, 20, 64]) {
    const arr = Array.from({ length: n }, (_, i) => `it-${String(i).padStart(3, '0')}`);
    for (const seed of ['ch-1:0', 'ch-1:1', 'ch-2:0', 'ch-2:-3', 'x:999']) {
      out.shuffles.push({ size: n, seed, order: seededShuffle(arr, seed) });
    }
  }
}

// ------------------------------------------------------------ 3. day grid
{
  out.dayGrid = ZONES.map((zone) => {
    const grid = makeDayGrid(zone, EPOCH_MS - 1096 * DAY_MS);
    return {
      zone,
      anchorMs: EPOCH_MS - 1096 * DAY_MS,
      dayStarts: Array.from({ length: 60 }, (_, i) => grid.dayStart(i * 20)), // days 0,20,…,1180
      wallHours: [0, 100, 799, 800, 801, 1100].flatMap((d) =>
        [0, 4, 16, 20].map((h) => ({ day: d, hour: h, ms: grid.wallHour(d, h) }))),
      dayIndex: PROBES.map((ms) => ({ ms, index: grid.dayIndex(ms) })),
    };
  });
}

// ----------------------------------------------------- fixture helpers
// Item durations: pure function of id via hash32 (mirrored in C# tests).
const durMsOf = (id) => (300 + (hash32(`dur:${id}`) % 7200)) * 1000;
const ids = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix}-${String(i).padStart(3, '0')}`);

// slotFor for variable/dailyMovie channels: series ids ("ser-*") get 1–3 parts
// with per-part durations and episode ids; everything else is a single slot.
const slotsFor = (itemId, cycleIndex) => {
  if (!itemId.startsWith('ser-')) return { durMs: durMsOf(itemId) };
  const parts = 1 + (hash32(`parts:${itemId}:${cycleIndex}`) % 3);
  return Array.from({ length: parts }, (_, p) => ({
    episodeId: `${itemId}-e${cycleIndex}-${p}`,
    durMs: (600 + (hash32(`pd:${itemId}:${cycleIndex}:${p}`) % 3600)) * 1000,
  }));
};

const WINDOWS = [
  [EPOCH_MS, EPOCH_MS + 48 * 3600_000],
  [EPOCH_MS - 36 * 3600_000, EPOCH_MS + 3600_000],
  [Date.UTC(2026, 2, 28), Date.UTC(2026, 2, 30)], // UK spring-forward weekend
  [Date.UTC(2026, 9, 24), Date.UTC(2026, 9, 26)], // UK fall-back weekend
  [Date.UTC(2024, 5, 10), Date.UTC(2024, 5, 11)], // pre-epoch
  [Date.UTC(2027, 0, 15, 6), Date.UTC(2027, 0, 15, 18)],
];

const entryJson = (e) => e === null
  ? null
  : { itemId: e.itemId, episodeId: e.episodeId ?? null, startMs: e.startMs, endMs: e.endMs };

// ------------------------------------------------- 4. fixed-cycle schedule
{
  out.fixed = [];
  for (const [channelId, n] of [['movies', 17], ['standup', 1], ['theatre', 40]]) {
    const itemIds = ids(`${channelId}-it`, n);
    const sched = makeChannelSchedule(channelId, itemIds, durMsOf, EPOCH_MS);
    out.fixed.push({
      channelId,
      itemIds,
      durations: Object.fromEntries(itemIds.map((id) => [id, durMsOf(id)])),
      cycleDurMs: sched.cycleDurMs,
      entryAt: PROBES.map((ms) => ({ ms, entry: entryJson(sched.entryAt(ms)) })),
      windows: WINDOWS.map(([f, t]) => ({ fromMs: f, toMs: t, entries: sched.resolveWindow(f, t).map(entryJson) })),
      nowAndNext: PROBES.slice(0, 6).map((ms) => {
        const { now, next } = sched.nowAndNext(ms);
        return { ms, now: entryJson(now), next: entryJson(next) };
      }),
    });
  }
}

// --------------------------------------------- 5. variable-cycle schedule
{
  out.variable = [];
  for (const [channelId, series, videos] of [['anime', 6, 2], ['tv', 12, 0], ['mixed', 1, 1]]) {
    const itemIds = [...ids('ser', series), ...ids('vid', videos)];
    const sched = makeVariableChannelSchedule(channelId, itemIds, slotsFor, EPOCH_MS);
    out.variable.push({
      channelId,
      itemIds,
      cycleDurMs: sched.cycleDurMs,
      entryAt: PROBES.map((ms) => ({ ms, entry: entryJson(sched.entryAt(ms)) })),
      windows: WINDOWS.map(([f, t]) => ({ fromMs: f, toMs: t, entries: sched.resolveWindow(f, t).map(entryJson) })),
    });
  }
}

// ------------------------------------------------ 6. movie dedup allocation
const dedupChannels = [
  { channelId: 'curated-a', movieIds: [...ids('mv', 8), 'mv-shared-1', 'mv-shared-2'] },
  { channelId: 'curated-b', movieIds: [...ids('mv', 4), 'mv-shared-1'] },
  { channelId: 'curated-c', movieIds: ['mv-shared-1', 'mv-shared-2', 'mv-only-c'] },
];
{
  const allocation = makeDailyMovieAllocation(dedupChannels, EPOCH_MS, 'Europe/London');
  out.movieDedup = {
    channels: dedupChannels,
    timeZone: 'Europe/London',
    allowed: dedupChannels.flatMap((ch) =>
      PROBES.map((ms) => ({
        channelId: ch.channelId,
        ms,
        movieIds: [...allocation.allowedMovieIds(ch.channelId, ms)].sort(),
      }))),
  };
}

// --------------------------------------------------- 7. daily-movie channel
{
  out.dailyMovie = [];
  const allocation = makeDailyMovieAllocation(dedupChannels, EPOCH_MS, 'Europe/London');
  for (const zone of ZONES) {
    const streamIds = [...ids('ser', 4), ...ids('vid', 2)];
    const movieIds = ids('mv', 8);
    const sched = makeDailyMovieSchedule({
      channelId: `daily-${zone}`,
      streamIds,
      movieIds,
      slotsFor,
      movieDurMs: durMsOf,
      epochMs: EPOCH_MS,
      timeZone: zone,
    });
    out.dailyMovie.push({
      channelId: `daily-${zone}`,
      timeZone: zone,
      streamIds,
      movieIds,
      withAllocation: false,
      entryAt: PROBES.map((ms) => ({ ms, entry: entryJson(sched.entryAt(ms)) })),
      windows: WINDOWS.map(([f, t]) => ({ fromMs: f, toMs: t, entries: sched.resolveWindow(f, t).map(entryJson) })),
    });
  }
  // One channel wired to the dedup allocation (integration path used by libraryCache).
  const sched = makeDailyMovieSchedule({
    channelId: 'curated-a',
    streamIds: ids('ser', 3),
    movieIds: dedupChannels[0].movieIds,
    slotsFor,
    movieDurMs: durMsOf,
    epochMs: EPOCH_MS,
    timeZone: 'Europe/London',
    allowedMovieIds: (dayStartMs) => allocation.allowedMovieIds('curated-a', dayStartMs),
  });
  out.dailyMovie.push({
    channelId: 'curated-a',
    timeZone: 'Europe/London',
    streamIds: ids('ser', 3),
    movieIds: dedupChannels[0].movieIds,
    withAllocation: true,
    entryAt: PROBES.map((ms) => ({ ms, entry: entryJson(sched.entryAt(ms)) })),
    windows: WINDOWS.map(([f, t]) => ({ fromMs: f, toMs: t, entries: sched.resolveWindow(f, t).map(entryJson) })),
  });
}

// ------------------------------------------------ 8. daily-filtered channel
{
  // Eligibility must be a pure cross-language function: hash of item + UTC day.
  const isAllowed = (itemId, startMs) =>
    hash32(`allow:${itemId}:${Math.floor(startMs / DAY_MS)}`) % 4 !== 0;
  out.dailyFiltered = [];
  for (const zone of ['UTC', 'Europe/London', 'Australia/Lord_Howe']) {
    const itemIds = ids('df', 9);
    const sched = makeDailyFilteredChannelSchedule(`filt-${zone}`, itemIds, durMsOf, EPOCH_MS, zone, isAllowed);
    out.dailyFiltered.push({
      channelId: `filt-${zone}`,
      timeZone: zone,
      itemIds,
      cycleDurMs: sched.cycleDurMs,
      entryAt: PROBES.map((ms) => ({ ms, entry: entryJson(sched.entryAt(ms)) })),
      windows: WINDOWS.map(([f, t]) => ({ fromMs: f, toMs: t, entries: sched.resolveWindow(f, t).map(entryJson) })),
    });
  }
}

// ------------------------------------------------------- 9. multipart
{
  const mkEp = (id, name, season, number) => ({ id, name, season, number });
  const fixtures = [
    {
      name: 'doctor-who-serial',
      episodes: [
        mkEp('dw-01', 'An Unearthly Child: An Unearthly Child (1)', 1, 1),
        mkEp('dw-02', 'An Unearthly Child: The Cave of Skulls (2)', 1, 2),
        mkEp('dw-03', 'An Unearthly Child: The Forest of Fear (3)', 1, 3),
        mkEp('dw-04', 'An Unearthly Child: The Firemaker (4)', 1, 4),
        mkEp('dw-05', 'The Daleks: The Dead Planet (1)', 1, 5),
        mkEp('dw-06', 'The Daleks: The Survivors (2)', 1, 6),
      ],
    },
    {
      name: 'simple-two-parter',
      episodes: [
        mkEp('tp-01', 'A Girl from Arizona (1)', 5, 1),
        mkEp('tp-02', 'A Girl from Arizona (2)', 5, 2),
        mkEp('tp-03', 'Ordinary Episode', 5, 3),
      ],
    },
    {
      name: 'part-words-and-roman',
      episodes: [
        mkEp('pw-01', 'The Heist, Part One', 2, 4),
        mkEp('pw-02', 'The Heist, Part Two', 2, 5),
        mkEp('pw-03', 'The Heist, Part Three', 2, 6),
        mkEp('pw-04', 'Agents in America, Part III', 2, 7), // gag title — must stay single
        mkEp('pw-05', 'Finale Pt. 1', 2, 8),
        mkEp('pw-06', 'Finale Pt. 2', 2, 9),
      ],
    },
    {
      name: 'broken-chains',
      episodes: [
        mkEp('bc-01', 'Story (2)', 1, 1), // starts at part 2 — never chains
        mkEp('bc-02', 'Story (3)', 1, 2),
        mkEp('bc-03', 'Gap (1)', 1, 4),
        mkEp('bc-04', 'Gap (2)', 1, 6), // number gap — breaks
        mkEp('bc-05', 'Cross (1)', 1, 7),
        mkEp('bc-06', 'Cross (2)', 2, 1), // season change — breaks
        mkEp('bc-07', 'No Season (1)', null, null),
        mkEp('bc-08', 'No Season (2)', null, null),
      ],
    },
    {
      name: 'part-of-n',
      episodes: [
        mkEp('po-01', 'Invasion Part 1 of 3', 3, 1),
        mkEp('po-02', 'Invasion Part 2 of 3', 3, 2),
        mkEp('po-03', 'Invasion Part 3 of 3', 3, 3),
      ],
    },
  ];
  out.multipart = fixtures.map((f) => ({
    name: f.name,
    episodes: f.episodes,
    groups: groupMultipart(f.episodes).map((g) => g.map((e) => e.id)),
  }));

  const names = [
    'An Unearthly Child: The Cave of Skulls (2)', 'A Girl from Arizona (1)',
    'The Heist, Part One', 'Agents in America, Part III', 'Finale Pt. 2',
    'Invasion Part 2 of 3', 'Part 4', 'Ordinary Episode', 'Story (15)',
    'Trial: Part Twelve', 'The End, Part X', '  Spaced Out (3)  ', 'part one',
    'Colon: But No Part', 'Dash — Part 2', 'Number Part 07',
  ];
  out.parsePartName = names.map((name) => {
    const p = parsePartName(name);
    return { name, parsed: p ? { base: p.base, prefix: p.prefix, part: p.part } : null };
  });
}

// ---------------------------------------------------- 10. episode pick
{
  out.episodePick = [];
  for (const ch of ['anime', 'curated-a']) {
    for (const series of ['ser-000', 'ser-011']) {
      for (const cycle of [0, 1, 7, -3, 4200]) {
        for (const count of [1, 7, 253]) {
          out.episodePick.push({
            channelId: ch, seriesId: series, cycleIndex: cycle, episodeCount: count,
            index: pickEpisodeIndex(ch, series, cycle, count),
          });
        }
      }
    }
  }
}

const outPath = join(here, '../tests/EmbyGuide.Core.Tests/golden/engine.json');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(out));
const kb = Math.round(JSON.stringify(out).length / 1024);
console.log(`wrote ${outPath} (${kb} KB)`);
