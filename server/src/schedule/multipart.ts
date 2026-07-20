/**
 * Multipart episode grouping for random-episode channels.
 *
 * Two-parters and classic serials should air back-to-back rather than as
 * independent random picks. Emby has no multipart metadata, so groups are
 * inferred from episode names: consecutive episodes in the same season whose
 * names parse to part numbers running 1, 2, 3… and that share either the
 * same base title ("A Girl from Arizona (1)" / "(2)") or the same colon
 * prefix ("An Unearthly Child: The Cave of Skulls (2)" — classic Doctor Who
 * serials, where each part has its own subtitle).
 *
 * Requiring the chain to start at part 1 with consecutive episode numbers
 * keeps gag titles like Frasier's one-off "Agents in America, Part III" as
 * ordinary single slots.
 */

export interface MultipartEpisode {
  id: string;
  name: string;
  season: number | null;
  number: number | null;
}

/** Longest real serials run to 12 parts (Doctor Who's "The Daleks' Master Plan"). */
const MAX_PARTS = 14;

const WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};

const ROMAN_NUMBERS: Record<string, number> = {
  i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6,
  vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12,
};

interface ParsedName {
  base: string;
  prefix: string | null;
  part: number;
}

function norm(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').replace(/[\s,:;.–—-]+$/, '').trim();
}

/** Extract a trailing part marker from an episode name, if any. */
export function parsePartName(name: string): ParsedName | null {
  const trimmed = name.trim();
  let base: string | undefined;
  let part = 0;

  let m = /^(.*?)[\s,:–—-]*\((\d{1,2})\)$/.exec(trimmed);
  if (m) {
    base = m[1];
    part = Number(m[2]);
  } else if ((m = /^(.*?)[\s,:–—-]*\bpart\b[\s.]*(\d{1,2}|[a-z]+)(?:\s+of\s+\d+)?$/i.exec(trimmed))) {
    base = m[1];
    const raw = m[2].toLowerCase();
    part = /^\d+$/.test(raw) ? Number(raw) : (WORD_NUMBERS[raw] ?? ROMAN_NUMBERS[raw] ?? 0);
  } else if ((m = /^(.*?)[\s,:–—-]*\bpt\.?\s*(\d{1,2})$/i.exec(trimmed))) {
    base = m[1];
    part = Number(m[2]);
  }

  if (!base?.trim() || part < 1 || part > MAX_PARTS) return null;
  const colon = trimmed.indexOf(':');
  const prefix = colon > 0 ? norm(trimmed.slice(0, colon)) : null;
  return { base: norm(base), prefix, part };
}

function chains(prev: MultipartEpisode, prevParsed: ParsedName, cur: MultipartEpisode, curParsed: ParsedName): boolean {
  return (
    curParsed.part === prevParsed.part + 1 &&
    prev.season !== null &&
    prev.season === cur.season &&
    prev.number !== null &&
    cur.number === prev.number + 1 &&
    (curParsed.base === prevParsed.base ||
      (curParsed.prefix !== null && curParsed.prefix === prevParsed.prefix))
  );
}

/**
 * Group episodes into airing units: multipart chains stay together in
 * broadcast order; everything else is a singleton. Groups are returned
 * sorted by their first episode's id (the canonical pick order), so a
 * series with no multipart episodes yields exactly the id-sorted episode
 * list, one group each.
 */
export function groupMultipart<T extends MultipartEpisode>(episodes: readonly T[]): T[][] {
  const bySeason = [...episodes].sort((a, b) => {
    const sa = a.season ?? Number.MAX_SAFE_INTEGER;
    const sb = b.season ?? Number.MAX_SAFE_INTEGER;
    if (sa !== sb) return sa - sb;
    const na = a.number ?? Number.MAX_SAFE_INTEGER;
    const nb = b.number ?? Number.MAX_SAFE_INTEGER;
    if (na !== nb) return na - nb;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const groups: T[][] = [];
  let group: T[] = [];
  let lastParsed: ParsedName | null = null;

  const flush = () => {
    if (group.length) groups.push(group);
    group = [];
    lastParsed = null;
  };

  for (const ep of bySeason) {
    const parsed = parsePartName(ep.name);
    const prev = group.at(-1);
    if (
      parsed &&
      prev &&
      lastParsed &&
      group.length < MAX_PARTS &&
      chains(prev, lastParsed, ep, parsed)
    ) {
      group.push(ep);
      lastParsed = parsed;
      continue;
    }
    flush();
    group = [ep];
    // Only a "part 1" opens a chainable group; anything else stays single.
    lastParsed = parsed?.part === 1 ? parsed : null;
  }
  flush();

  return groups.sort((a, b) => (a[0].id < b[0].id ? -1 : a[0].id > b[0].id ? 1 : 0));
}
