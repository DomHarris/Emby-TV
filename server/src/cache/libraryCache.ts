import { config } from '../config.js';
import { emby, EmbyUnreachableError } from '../emby/client.js';
import type { Category, EmbyItem, GuideItem } from '../emby/types.js';
import { deriveChannels, type ChannelDef } from '../channels/channels.js';
import {
  makeChannelSchedule,
  makeVariableChannelSchedule,
  type ChannelSchedule,
} from '../schedule/schedule.js';
import { pickEpisodeIndex } from '../schedule/episodePick.js';
import { groupMultipart } from '../schedule/multipart.js';
import { makeDailyMovieSchedule } from '../schedule/dailyMovie.js';
import { makeDailyFilteredChannelSchedule } from '../schedule/dailyFiltered.js';
import {
  makeDailyMovieAllocation,
  type DailyMovieAllocation,
} from '../schedule/movieDedup.js';
import { listCuratedChannels } from '../store/curatedChannels.js';

export interface EpisodeRef {
  id: string;
  seriesId: string;
  name: string;
  season: number | null;
  number: number | null;
  overview: string | null;
  runtimeSeconds: number;
}

export interface Snapshot {
  fetchedAt: number;
  serverId: string;
  serverName: string;
  items: Map<string, GuideItem>;
  categories: Record<Category, string[]>;
  channels: ChannelDef[];
  schedules: Map<string, ChannelSchedule>;
  /** Full episode lists (sorted by id) for series on random-episode channels. */
  episodesBySeries: Map<string, EpisodeRef[]>;
  episodeById: Map<string, EpisodeRef>;
}

export interface ItemSummary {
  id: string;
  name: string;
  type: string;
  category: Category;
  year: number | null;
  runtimeSeconds: number;
  genres: string[];
  imageUrl: string | null;
  backdropUrl: string | null;
  performer?: string;
  title?: string;
}

const FALLBACK_RUNTIME: Record<Category, number> = {
  movies: 105 * 60,
  tv: 40 * 60,
  anime: 24 * 60,
  standup: 60 * 60,
  theatre: 120 * 60,
};

const FIELDS =
  'Genres,Overview,RunTimeTicks,ProductionYear,PremiereDate,DateCreated,ImageTags,BackdropImageTags';

let snapshot: Snapshot | null = null;
let refreshing: Promise<void> | null = null;
let cacheLoopStarted = false;

export function getSnapshot(): Snapshot | null {
  return snapshot;
}

export function toSummary(item: GuideItem): ItemSummary {
  return {
    id: item.id,
    name: item.name,
    type: item.type,
    category: item.category,
    year: item.year ?? null,
    runtimeSeconds: item.runtimeSeconds,
    genres: item.genres,
    imageUrl: item.primaryImageTag
      ? `/api/images/item/${item.id}/Primary?tag=${item.primaryImageTag}`
      : null,
    backdropUrl: item.backdropImageTag
      ? `/api/images/item/${item.id}/Backdrop?tag=${item.backdropImageTag}`
      : null,
    performer: item.performer,
    title: item.title,
  };
}

async function fetchAll(query: Record<string, string | number | boolean>): Promise<EmbyItem[]> {
  const out: EmbyItem[] = [];
  const limit = 500;
  for (let start = 0; ; start += limit) {
    const page = await emby.items({ ...query, Limit: limit, StartIndex: start });
    out.push(...(page.Items ?? []));
    if (out.length >= (page.TotalRecordCount ?? out.length) || (page.Items ?? []).length === 0) break;
  }
  return out;
}

/** Small async concurrency pool. */
async function pool<T>(jobs: (() => Promise<T>)[], concurrency: number): Promise<T[]> {
  const results: T[] = new Array(jobs.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= jobs.length) return;
      results[i] = await jobs[i]();
    }
  });
  await Promise.all(workers);
  return results;
}

function median(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const s = [...nums].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function toGuideItem(raw: EmbyItem, category: Category): GuideItem {
  const runtime = raw.RunTimeTicks ? raw.RunTimeTicks / 10_000_000 : 0;
  const item: GuideItem = {
    id: raw.Id,
    name: raw.Name,
    type: raw.Type === 'Series' ? 'Series' : raw.Type === 'Movie' ? 'Movie' : 'Video',
    category,
    overview: raw.Overview,
    year: raw.ProductionYear,
    premiereMs: Date.parse(raw.PremiereDate ?? raw.DateCreated ?? `${raw.ProductionYear ?? 0}-01-01`) || 0,
    genres: raw.Genres ?? [],
    runtimeSeconds: runtime,
    primaryImageTag: raw.ImageTags?.Primary,
    backdropImageTag: raw.BackdropImageTags?.[0],
  };
  if (category === 'standup') {
    const m = /^(.+?)\s+-\s+(.+)$/.exec(raw.Name);
    if (m) {
      item.performer = m[1];
      item.title = m[2];
    }
  }
  return item;
}

/**
 * Full episode list for one series, canonically sorted by episode id so
 * per-cycle picks are stable across processes and snapshot rebuilds.
 * Returns [] on failure — the series then airs sequentially (no episodeId).
 */
async function fetchSeriesEpisodes(series: GuideItem): Promise<EpisodeRef[]> {
  try {
    const raw = await fetchAll({
      ParentId: series.id,
      IncludeItemTypes: 'Episode',
      Recursive: true,
      IsMissing: false,
      Fields: 'RunTimeTicks,Overview',
    });
    // Prefer numbered episodes (matches firstEpisode's convention); keep
    // everything only when the series has no numbering at all.
    const numbered = raw.filter((e) => e.IndexNumber != null);
    const episodes = (numbered.length > 0 ? numbered : raw).map((e): EpisodeRef => {
      const runtime = e.RunTimeTicks ? e.RunTimeTicks / 10_000_000 : series.runtimeSeconds;
      return {
        id: e.Id,
        seriesId: series.id,
        name: e.Name,
        season: e.ParentIndexNumber ?? null,
        number: e.IndexNumber ?? null,
        overview: e.Overview ?? null,
        runtimeSeconds: Math.max(300, Math.round(runtime)),
      };
    });
    return episodes.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  } catch (err) {
    console.warn(`[cache] episode fetch failed for series ${series.id}: ${String(err)}`);
    return [];
  }
}

/** Series on random-episode channels whose episode lists we need. */
function randomSeriesIds(
  channels: readonly ChannelDef[],
  items: Map<string, GuideItem>,
): Set<string> {
  const ids = new Set<string>();
  for (const ch of channels) {
    if (!ch.randomEpisodes) continue;
    for (const id of ch.itemIds) {
      if (items.get(id)?.type === 'Series') ids.add(id);
    }
  }
  return ids;
}

function buildSchedule(
  ch: ChannelDef,
  items: Map<string, GuideItem>,
  episodesBySeries: Map<string, EpisodeRef[]>,
  groupsBySeries: Map<string, EpisodeRef[][]>,
  epochMs: number,
  movieAllocation?: DailyMovieAllocation,
): ChannelSchedule {
  const durMsOf = (id: string) => items.get(id)!.runtimeSeconds * 1000;
  const movieIds = ch.itemIds.filter((id) => items.get(id)?.type === 'Movie');
  const streamIds = ch.itemIds.filter((id) => items.get(id)?.type !== 'Movie');
  if (!ch.randomEpisodes) {
    if (!movieAllocation || movieIds.length === 0) {
      return makeChannelSchedule(ch.id, ch.itemIds, durMsOf, epochMs);
    }
    const movieOnly = streamIds.length === 0;
    return makeDailyFilteredChannelSchedule(
      ch.id,
      ch.itemIds,
      durMsOf,
      epochMs,
      config.scheduleTimeZone,
      (itemId, startMs) => {
        if (items.get(itemId)?.type !== 'Movie') return true;
        const allowed = movieAllocation.allowedMovieIds(ch.id, startMs);
        return allowed.has(itemId) || (movieOnly && allowed.size === 0);
      },
    );
  }
  // The random-episode toggle has no effect on movie-only channels, but they
  // still participate in daily ownership and use the availability fallback.
  if (movieAllocation && movieIds.length > 0 && streamIds.length === 0) {
    return makeDailyFilteredChannelSchedule(
      ch.id,
      ch.itemIds,
      durMsOf,
      epochMs,
      config.scheduleTimeZone,
      (itemId, startMs) => {
        const allowed = movieAllocation.allowedMovieIds(ch.id, startMs);
        return allowed.has(itemId) || allowed.size === 0;
      },
    );
  }

  // The pick unit is a multipart group (usually a single episode); a
  // two-parter or serial airs all its parts back-to-back in order.
  const slotsFor = (itemId: string, cycle: number) => {
    const groups = items.get(itemId)?.type === 'Series' ? groupsBySeries.get(itemId) : undefined;
    if (!groups?.length) return { durMs: durMsOf(itemId) };
    const group = groups[pickEpisodeIndex(ch.id, itemId, cycle, groups.length)];
    return group.map((ep) => ({ episodeId: ep.id, durMs: ep.runtimeSeconds * 1000 }));
  };

  // Random channels mixing movies with series/videos air one movie per local
  // day in the 4–9pm window instead of one per cycle.
  if (movieIds.length > 0 && streamIds.length > 0) {
    return makeDailyMovieSchedule({
      channelId: ch.id,
      streamIds,
      movieIds,
      slotsFor,
      movieDurMs: durMsOf,
      epochMs,
      timeZone: config.scheduleTimeZone,
      allowedMovieIds: movieAllocation
        ? (dayStartMs) => movieAllocation.allowedMovieIds(ch.id, dayStartMs)
        : undefined,
    });
  }
  return makeVariableChannelSchedule(ch.id, ch.itemIds, slotsFor, epochMs);
}

function buildSchedules(
  channels: readonly ChannelDef[],
  items: Map<string, GuideItem>,
  episodesBySeries: Map<string, EpisodeRef[]>,
  groupsBySeries: Map<string, EpisodeRef[][]>,
): Map<string, ChannelSchedule> {
  const curated = channels.filter((channel) => channel.kind === 'curated');
  const movieAllocation = makeDailyMovieAllocation(
    curated.map((channel) => ({
      channelId: channel.id,
      movieIds: channel.itemIds.filter((id) => items.get(id)?.type === 'Movie'),
    })),
    config.scheduleEpochMs,
    config.scheduleTimeZone,
  );
  return new Map(channels.map((channel) => [
    channel.id,
    buildSchedule(
      channel,
      items,
      episodesBySeries,
      groupsBySeries,
      config.scheduleEpochMs,
      channel.kind === 'curated' ? movieAllocation : undefined,
    ),
  ]));
}

/** Airing units per series: multipart chains grouped, sorted canonically. */
function buildGroups(episodesBySeries: Map<string, EpisodeRef[]>): Map<string, EpisodeRef[][]> {
  return new Map([...episodesBySeries].map(([id, eps]) => [id, groupMultipart(eps)]));
}

async function buildSnapshot(): Promise<Snapshot> {
  const [info, folders] = await Promise.all([emby.systemInfo(), emby.mediaFolders()]);
  const folderByName = new Map(folders.Items.map((f) => [f.Name.toLowerCase(), f.Id]));

  // A missing name warns and is skipped (the category just ends up smaller)
  // rather than failing the whole snapshot — one typo shouldn't blank the guide.
  const libIds = (names: string[], key: string): string[] => {
    const ids: string[] = [];
    for (const name of names) {
      const id = folderByName.get(name.toLowerCase());
      if (id) {
        ids.push(id);
      } else {
        console.warn(
          `[cache] Emby library "${name}" not found (configure ${key} in .env). ` +
            `Available: ${[...folderByName.keys()].join(', ')}`,
        );
      }
    }
    return ids;
  };

  // Each category may span several libraries; merge in configured order and
  // dedup by id (Emby surfaces one item under every library sharing a folder).
  const fetchLibraries = async (
    names: string[],
    key: string,
    query: Record<string, string | number | boolean>,
  ): Promise<EmbyItem[]> => {
    const merged: EmbyItem[] = [];
    const seen = new Set<string>();
    for (const id of libIds(names, key)) {
      for (const item of await fetchAll({ ...query, ParentId: id })) {
        if (seen.has(item.Id)) continue;
        seen.add(item.Id);
        merged.push(item);
      }
    }
    return merged;
  };

  const [movies, tv, anime, standup, theatre] = await Promise.all([
    fetchLibraries(config.libraries.movies, 'LIB_MOVIES', {
      IncludeItemTypes: 'Movie',
      Recursive: true,
      Fields: FIELDS,
    }),
    fetchLibraries(config.libraries.tv, 'LIB_TV', {
      IncludeItemTypes: 'Series',
      Recursive: true,
      Fields: FIELDS,
    }),
    fetchLibraries(config.libraries.anime, 'LIB_ANIME', {
      IncludeItemTypes: 'Series',
      Recursive: true,
      Fields: FIELDS,
    }),
    fetchLibraries(config.libraries.standup, 'LIB_STANDUP', {
      Recursive: true,
      Filters: 'IsNotFolder',
      Fields: FIELDS,
    }),
    fetchLibraries(config.libraries.theatre, 'LIB_THEATRE', {
      Recursive: true,
      Filters: 'IsNotFolder',
      Fields: FIELDS,
    }),
  ]);

  const flatVideos = (raw: EmbyItem[]) =>
    raw.filter((i) => i.MediaType === 'Video' || i.Type === 'Movie' || i.Type === 'Video');

  const items = new Map<string, GuideItem>();
  const categories: Record<Category, string[]> = { movies: [], tv: [], anime: [], standup: [], theatre: [] };
  const add = (raw: EmbyItem[], category: Category) => {
    for (const r of raw) {
      const gi = toGuideItem(r, category);
      items.set(gi.id, gi);
      categories[category].push(gi.id);
    }
  };
  add(movies, 'movies');
  add(tv, 'tv');
  add(anime, 'anime');
  add(flatVideos(standup), 'standup');
  add(flatVideos(theatre), 'theatre');

  // Series without their own runtime: use the median of a few episodes.
  const needEpisodeLookup = [...items.values()].filter(
    (i) => i.type === 'Series' && i.runtimeSeconds <= 0,
  );
  await pool(
    needEpisodeLookup.map((series) => async () => {
      try {
        const eps = await emby.episodeRuntimes(series.id);
        const ticks = (eps.Items ?? []).map((e) => e.RunTimeTicks ?? 0).filter((t) => t > 0);
        const med = median(ticks);
        if (med) series.runtimeSeconds = med / 10_000_000;
      } catch {
        // fall through to category default
      }
    }),
    5,
  );

  // Never leave a runtime unset — schedule math requires positive durations.
  for (const item of items.values()) {
    if (!(item.runtimeSeconds > 0)) item.runtimeSeconds = FALLBACK_RUNTIME[item.category];
    item.runtimeSeconds = Math.max(300, Math.round(item.runtimeSeconds));
  }

  const channels = deriveChannels(categories);
  for (const custom of listCuratedChannels()) {
    const validIds = custom.itemIds.filter((id) => items.has(id));
    if (!validIds.length) continue;
    channels.push({
      ...custom,
      number: channels.length + 1,
      category: 'curated',
      kind: 'curated',
      itemIds: validIds,
      editable: true,
      symbol: custom.materialIcon,
      randomEpisodes: custom.randomEpisodes,
    });
  }

  const episodesBySeries = new Map<string, EpisodeRef[]>();
  const seriesIds = [...randomSeriesIds(channels, items)];
  await pool(
    seriesIds.map((id) => async () => {
      const eps = await fetchSeriesEpisodes(items.get(id)!);
      if (eps.length) episodesBySeries.set(id, eps);
    }),
    5,
  );
  const episodeById = new Map<string, EpisodeRef>(
    [...episodesBySeries.values()].flat().map((ep) => [ep.id, ep]),
  );

  const groupsBySeries = buildGroups(episodesBySeries);
  const schedules = buildSchedules(channels, items, episodesBySeries, groupsBySeries);

  return {
    fetchedAt: Date.now(),
    serverId: info.Id,
    serverName: info.ServerName,
    items,
    categories,
    channels,
    schedules,
    episodesBySeries,
    episodeById,
  };
}

export async function reloadCuratedChannels(): Promise<void> {
  if (!snapshot) return;
  const fixed = snapshot.channels.filter((ch) => ch.kind !== 'curated');
  const curated: ChannelDef[] = listCuratedChannels()
    .map((ch, index) => ({
      ...ch,
      number: fixed.length + index + 1,
      category: 'curated' as const,
      kind: 'curated' as const,
      editable: true,
      symbol: ch.materialIcon,
      itemIds: ch.itemIds.filter((id) => snapshot!.items.has(id)),
      randomEpisodes: ch.randomEpisodes,
    }))
    .filter((ch) => ch.itemIds.length > 0);
  const channels = [...fixed, ...curated];

  // Fetch episode lists for any newly random series; failures leave the
  // series airing sequentially until the next TTL refresh.
  const missing = [...randomSeriesIds(channels, snapshot.items)].filter(
    (id) => !snapshot!.episodesBySeries.has(id),
  );
  const episodesBySeries = new Map(snapshot.episodesBySeries);
  await pool(
    missing.map((id) => async () => {
      const eps = await fetchSeriesEpisodes(snapshot!.items.get(id)!);
      if (eps.length) episodesBySeries.set(id, eps);
    }),
    5,
  );

  snapshot.episodesBySeries = episodesBySeries;
  snapshot.episodeById = new Map(
    [...episodesBySeries.values()].flat().map((ep) => [ep.id, ep]),
  );
  const groupsBySeries = buildGroups(episodesBySeries);
  snapshot.channels = channels;
  snapshot.schedules = buildSchedules(channels, snapshot.items, episodesBySeries, groupsBySeries);
}

export async function refreshSnapshot(): Promise<void> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    try {
      const next = await buildSnapshot();
      snapshot = next; // atomic swap — readers never see a half-built state
      console.log(
        `[cache] snapshot: ${snapshot.items.size} items, ` +
          snapshot.channels.map((c) => `${c.id}(${c.itemIds.length})`).join(' '),
      );
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** Boot-time warm-up: keep retrying in the background if Emby is down. */
export function startCacheLoop(): void {
  if (cacheLoopStarted) return;
  cacheLoopStarted = true;
  const attempt = async () => {
    try {
      await refreshSnapshot();
    } catch (err) {
      const msg = err instanceof EmbyUnreachableError ? 'Emby unreachable' : String(err);
      console.warn(`[cache] refresh failed (${msg}), retrying in 60s`);
      setTimeout(attempt, 60_000).unref();
      return;
    }
    setTimeout(attempt, config.cacheTtlMs).unref();
  };
  void attempt();
}
