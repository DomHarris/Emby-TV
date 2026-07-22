import { readFileSync } from 'node:fs';

function env(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v !== undefined && v !== '') return v;
  if (fallback !== undefined) return fallback;
  return '';
}

/** Comma-separated library names, e.g. "Movies, Animation Movies". */
function envList(name: string, fallback: string): string[] {
  return env(name, fallback)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function secretEnv(name: string): string {
  const file = process.env[`${name}_FILE`]?.trim();
  if (!file) return env(name);
  try {
    return readFileSync(file, 'utf8').trim();
  } catch (err) {
    throw new Error(`Unable to read ${name} from ${file}`, { cause: err });
  }
}

export const config = {
  // These two values may be supplied by the environment or completed through
  // the first-run screen. They deliberately have no defaults: silently
  // assuming localhost makes a fresh install look broken on another machine.
  embyUrl: env('EMBY_URL').trim().replace(/\/$/, ''),
  embyApiKey: secretEnv('EMBY_API_KEY').trim(),
  publicEmbyUrl: process.env.PUBLIC_EMBY_URL?.replace(/\/$/, '') || null,
  port: Number(env('PORT', '8687')),
  host: env('HOST', '0.0.0.0'),
  dbPath: env('DB_PATH', './data/guide.db'),
  scheduleEpochMs: Date.parse(env('SCHEDULE_EPOCH', '2026-01-01T00:00:00Z')),
  // Local timezone for day-based scheduling (daily movie slots). Containers
  // usually run UTC, so deployments should set this to the household zone.
  scheduleTimeZone: env('SCHEDULE_TZ', Intl.DateTimeFormat().resolvedOptions().timeZone),
  cacheTtlMs: Number(env('CACHE_TTL_MINUTES', '360')) * 60_000,
  libraries: {
    movies: envList('LIB_MOVIES', 'Movies'),
    tv: envList('LIB_TV', 'TV Shows'),
    anime: envList('LIB_ANIME', 'Anime'),
    standup: envList('LIB_STANDUP', 'Stand Up'),
    theatre: envList('LIB_THEATRE', 'Theatre'),
  },
  enableEmbyConnect: env('ENABLE_EMBY_CONNECT', 'false') === 'true',
  savedMaxPerUser: Number(env('SAVED_MAX_PER_USER', '5')),
  clientName: 'Emby Guide',
  clientVersion: '1.0.0',
};

/** Emby base URL as reachable by end-user devices (web links, native streaming). */
export function publicEmbyUrl(): string {
  return config.publicEmbyUrl ?? config.embyUrl;
}

export function isEmbyConfigured(): boolean {
  return Boolean(config.embyUrl && config.embyApiKey);
}

export function setEmbyConfig(embyUrl: string, embyApiKey: string): void {
  config.embyUrl = embyUrl.trim().replace(/\/$/, '');
  config.embyApiKey = embyApiKey.trim();
}

if (Number.isNaN(config.scheduleEpochMs)) {
  console.error('SCHEDULE_EPOCH is not a valid date');
  process.exit(1);
}

try {
  new Intl.DateTimeFormat('en-GB', { timeZone: config.scheduleTimeZone });
} catch {
  console.error(`SCHEDULE_TZ "${config.scheduleTimeZone}" is not a valid IANA timezone`);
  process.exit(1);
}

export type Config = typeof config;
