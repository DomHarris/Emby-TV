import { request } from 'undici';
import { config } from '../config.js';
import type {
  EmbyAuthResult,
  EmbyItem,
  EmbyItemsResult,
  EmbyPlaybackInfoResult,
  EmbySession,
  EmbyUser,
} from './types.js';

export class EmbyUnreachableError extends Error {
  constructor(cause?: unknown) {
    super('Emby server is unreachable');
    this.name = 'EmbyUnreachableError';
    this.cause = cause;
  }
}

export class EmbyHttpError extends Error {
  constructor(
    public status: number,
    public path: string,
  ) {
    super(`Emby responded ${status} for ${path}`);
    this.name = 'EmbyHttpError';
  }
}

type Query = Record<string, string | number | boolean | undefined>;

interface EmbyRequestOpts {
  method?: 'GET' | 'POST' | 'DELETE';
  token?: string; // defaults to the admin API key
  query?: Query;
  body?: unknown;
  identity?: boolean; // send the X-Emby-Authorization identity header
}

interface EmbyConnection {
  url: string;
  apiKey: string;
}

function authHeader(deviceId: string): string {
  return `MediaBrowser Client="${config.clientName}", Device="Emby Guide Server", DeviceId="${deviceId}", Version="${config.clientVersion}"`;
}

let deviceId = 'emby-guide-server';
export function setDeviceId(id: string) {
  deviceId = id;
}
export function getDeviceId(): string {
  return deviceId;
}

async function requestConnection<T>(
  connection: EmbyConnection,
  path: string,
  opts: EmbyRequestOpts = {},
): Promise<T> {
  const url = new URL(`${connection.url}/emby${path}`);
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }
  const headers: Record<string, string> = {
    'X-Emby-Token': opts.token ?? connection.apiKey,
    'X-Emby-Authorization': authHeader(deviceId),
    accept: 'application/json',
  };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';

  let res;
  try {
    res = await request(url, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      headersTimeout: 10_000,
      bodyTimeout: 20_000,
    });
  } catch (err) {
    throw new EmbyUnreachableError(err);
  }

  if (res.statusCode >= 400) {
    await res.body.dump();
    throw new EmbyHttpError(res.statusCode, path);
  }
  if (res.statusCode === 204) {
    await res.body.dump();
    return undefined as T;
  }
  const text = await res.body.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

export async function embyRequest<T = unknown>(path: string, opts: EmbyRequestOpts = {}): Promise<T> {
  return requestConnection<T>({ url: config.embyUrl, apiKey: config.embyApiKey }, path, opts);
}

/** Validate first-run credentials without changing the active connection. */
export async function testEmbyConnection(
  url: string,
  apiKey: string,
): Promise<{ Id: string; ServerName: string; Version: string }> {
  const connection = { url, apiKey };
  const info = await requestConnection<{ Id: string; ServerName: string; Version: string }>(
    connection,
    '/System/Info',
  );
  // The guide needs server-wide user and library access. A public-only or
  // user token can pass System/Info but cannot provide the data we need.
  await requestConnection<EmbyUser[]>(connection, '/Users');
  return info;
}

// ---- typed convenience calls ----

export const emby = {
  systemInfo: () =>
    embyRequest<{ Id: string; ServerName: string; Version: string }>('/System/Info'),

  mediaFolders: () =>
    embyRequest<EmbyItemsResult>('/Library/MediaFolders'),

  items: (query: Query) => embyRequest<EmbyItemsResult>('/Items', { query }),

  users: () => embyRequest<EmbyUser[]>('/Users'),

  authenticateByName: (username: string, password: string) =>
    embyRequest<EmbyAuthResult>('/Users/AuthenticateByName', {
      method: 'POST',
      identity: true,
      body: { Username: username, Pw: password },
    }),

  logout: (token: string) =>
    embyRequest<void>('/Sessions/Logout', { method: 'POST', token }),

  /** All active sessions (admin view) or only those a user may control. */
  sessions: (controllableByUserId?: string) =>
    embyRequest<EmbySession[]>('/Sessions', {
      query: { ControllableByUserId: controllableByUserId },
    }),

  play: (sessionId: string, itemId: string, token: string, startPositionTicks?: number) =>
    embyRequest<void>(`/Sessions/${sessionId}/Playing`, {
      method: 'POST',
      token,
      query: { ItemIds: itemId, PlayCommand: 'PlayNow', StartPositionTicks: startPositionTicks },
    }),

  /** Negotiate playable media sources for a native client's device profile. */
  playbackInfo: (
    itemId: string,
    userId: string,
    token: string,
    deviceProfile: unknown,
    startTimeTicks?: number,
  ) =>
    embyRequest<EmbyPlaybackInfoResult>(`/Items/${itemId}/PlaybackInfo`, {
      method: 'POST',
      token,
      query: {
        UserId: userId,
        IsPlayback: true,
        AutoOpenLiveStream: false,
        StartTimeTicks: startTimeTicks,
      },
      body: { DeviceProfile: deviceProfile },
    }),

  nextUp: (seriesId: string, userId: string, token: string) =>
    embyRequest<EmbyItemsResult>('/Shows/NextUp', {
      token,
      query: { SeriesId: seriesId, UserId: userId, Limit: 1, Fields: 'RunTimeTicks,Overview' },
    }),

  firstEpisode: async (seriesId: string): Promise<EmbyItem | undefined> => {
    const res = await embyRequest<EmbyItemsResult>('/Items', {
      query: {
        ParentId: seriesId,
        IncludeItemTypes: 'Episode',
        Recursive: true,
        SortBy: 'ParentIndexNumber,IndexNumber',
        SortOrder: 'Ascending',
        Fields: 'Overview',
        Limit: 8,
      },
    });
    const items = res.Items ?? [];
    // Stray unnumbered files sort before S1E1 — prefer a numbered episode.
    return items.find((e) => e.IndexNumber != null) ?? items[0];
  },

  episodeRuntimes: (seriesId: string) =>
    embyRequest<EmbyItemsResult>('/Items', {
      query: {
        ParentId: seriesId,
        IncludeItemTypes: 'Episode',
        Recursive: true,
        Fields: 'RunTimeTicks',
        Limit: 10,
      },
    }),
};

export type { EmbyItem };
