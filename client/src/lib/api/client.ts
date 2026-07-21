/**
 * API client — Emby-plugin adapter edition.
 *
 * The guide's backend moved from the standalone Node server (/api/*, app
 * session tokens, camelCase, ISO times) into an Emby server plugin
 * (/emby/EmbyGuide/*, Emby access tokens, PascalCase, epoch-ms). To keep the
 * rest of the app untouched, this module keeps the legacy `api(path)` contract
 * and translates each known path to the plugin API, mapping responses back to
 * the legacy shapes. Auth tokens are now real Emby access tokens; images and
 * the Emby web player are same-origin via the nginx `/emby` + `/web` proxies.
 */

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(`${status} ${code}`);
    this.name = 'ApiError';
  }
}

let authToken: string | null = null;
let onUnauthorized: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function setUnauthorizedHandler(fn: () => void): void {
  onUnauthorized = fn;
}

// ---------------------------------------------------------------- plumbing

const DEVICE_ID_KEY = 'emby-guide.deviceId';

function deviceId(): string {
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = crypto.randomUUID().replace(/-/g, '');
    localStorage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
}

/** Error bodies from Emby are plain text; the plugin throws UPPER_SNAKE codes. */
async function errorCode(res: Response): Promise<string> {
  try {
    const text = await res.text();
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed.error) return parsed.error;
    } catch {
      // not JSON — fall through to the raw text
    }
    const trimmed = text.trim();
    if (/^[A-Z0-9_]{2,64}$/.test(trimmed)) return trimmed;
  } catch {
    // no body
  }
  return 'UNKNOWN';
}

async function embyFetch(
  path: string,
  opts: { method?: string; body?: unknown; headers?: Record<string, string>; auth?: boolean } = {},
): Promise<Response> {
  const useAuth = opts.auth !== false;
  const res = await fetch(path, {
    method: opts.method ?? 'GET',
    headers: {
      ...(useAuth && authToken ? { 'x-emby-token': authToken } : {}),
      ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(opts.headers ?? {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401 && useAuth && authToken) {
    onUnauthorized?.();
  }
  return res;
}

async function embyJson<T>(
  path: string,
  opts: { method?: string; body?: unknown; headers?: Record<string, string>; auth?: boolean } = {},
): Promise<T> {
  const res = await embyFetch(path, opts);
  if (!res.ok) throw new ApiError(res.status, await errorCode(res));
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

// ---------------------------------------------------------------- mapping

const iso = (ms: number): string => new Date(ms).toISOString();

/** The plugin bakes &maxWidth=800&quality=90 into image URLs; the UI appends
 * its own &maxWidth, so strip the baked sizing params. */
function imageUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  return url.replace(/&maxWidth=\d+/g, '').replace(/&quality=\d+/g, '');
}

interface PluginSummary {
  Id: string;
  Name: string;
  Type: string;
  Category: string;
  Year: number | null;
  RuntimeSeconds: number;
  Genres: string[];
  ImageUrl: string | null;
  BackdropUrl: string | null;
  Performer: string | null;
  Title: string | null;
}

function mapSummary(item: PluginSummary): Record<string, unknown> {
  return {
    id: item.Id,
    name: item.Name,
    type: item.Type,
    category: item.Category,
    year: item.Year ?? null,
    runtimeSeconds: item.RuntimeSeconds,
    genres: item.Genres ?? [],
    imageUrl: imageUrl(item.ImageUrl),
    backdropUrl: imageUrl(item.BackdropUrl),
    performer: item.Performer ?? null,
    title: item.Title ?? null,
  };
}

function mapEpisode(ep: { Id: string; Name: string; Season: number | null; Number: number | null; RuntimeSeconds?: number } | null | undefined) {
  if (!ep) return undefined;
  return {
    id: ep.Id,
    name: ep.Name,
    season: ep.Season ?? null,
    number: ep.Number ?? null,
    runtimeSeconds: ep.RuntimeSeconds,
  };
}

function mapChannel(ch: Record<string, any>): Record<string, unknown> {
  return {
    id: ch.Id,
    number: ch.Number,
    name: ch.Name,
    category: ch.Category,
    kind: ch.Kind,
    itemCount: ch.ItemCount,
    editable: ch.Editable,
    pinned: ch.Pinned,
    color: ch.Color,
    iconUrl: ch.IconUrl ?? null,
    symbol: ch.Symbol ?? null,
    randomEpisodes: ch.RandomEpisodes ?? false,
  };
}

function mapSaved(s: Record<string, any>): Record<string, unknown> {
  return {
    id: s.Id,
    item: mapSummary(s.Item),
    channelId: s.ChannelId,
    slotStart: iso(s.SlotStartMs),
    slotEnd: iso(s.SlotEndMs),
    status: s.Status,
    availableUntil: iso(s.AvailableUntilMs),
  };
}

function userImageUrl(user: { Id?: string; PrimaryImageTag?: string | null } | null): string | null {
  if (!user?.Id || !user.PrimaryImageTag) return null;
  return `/emby/Users/${user.Id}/Images/Primary?tag=${user.PrimaryImageTag}`;
}

// ------------------------------------------------------------ auth helpers

const SESSION_KEY = 'emby-guide.session';

function storedUserId(): string | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    return (JSON.parse(raw) as { user?: { id?: string } }).user?.id ?? null;
  } catch {
    return null;
  }
}

let serverIdCache: string | null = null;

async function serverId(): Promise<string> {
  if (serverIdCache) return serverIdCache;
  const info = await embyJson<{ Id: string }>('/emby/System/Info/Public', { auth: false });
  serverIdCache = info.Id;
  return serverIdCache;
}

async function login(body: { username?: string; password?: string }) {
  if (!body.username) throw new ApiError(400, 'USERNAME_REQUIRED');
  const res = await embyFetch('/emby/Users/AuthenticateByName', {
    method: 'POST',
    auth: false,
    body: { Username: body.username, Pw: body.password ?? '' },
    headers: {
      'x-emby-authorization': `Emby UserId="", Client="Emby Guide", Device="Web", DeviceId="${deviceId()}", Version="2.0.0"`,
    },
  });
  if (res.status === 401 || res.status === 403) throw new ApiError(401, 'INVALID_PASSWORD');
  if (!res.ok) throw new ApiError(res.status, await errorCode(res));
  const auth = (await res.json()) as {
    AccessToken: string;
    User: { Id: string; Name: string; PrimaryImageTag?: string; Policy?: { IsAdministrator?: boolean } };
  };
  return {
    token: auth.AccessToken,
    user: {
      id: auth.User.Id,
      name: auth.User.Name,
      isAdmin: auth.User.Policy?.IsAdministrator ?? false,
      imageUrl: userImageUrl(auth.User),
    },
  };
}

async function session() {
  const id = storedUserId();
  if (!id) throw new ApiError(401, 'UNAUTHORIZED');
  const user = await embyJson<{ Id: string; Name: string; Policy?: { IsAdministrator?: boolean } }>(
    `/emby/Users/${id}`,
  );
  return { user: { id: user.Id, name: user.Name, isAdmin: user.Policy?.IsAdministrator ?? false } };
}

// -------------------------------------------------------------- dispatch

export async function api<T>(
  path: string,
  opts: { method?: string; body?: unknown } = {},
): Promise<T> {
  const method = (opts.method ?? 'GET').toUpperCase();
  const body = opts.body as Record<string, any> | undefined;
  const url = new URL(path, 'http://local');
  const p = url.pathname;
  const q = url.searchParams;
  let m: RegExpExecArray | null;

  // --- setup: the plugin runs in-process, so setup never applies ---
  if (p === '/api/setup' && method === 'GET') {
    return { configured: true, serverUrl: '', needsApiKey: false } as T;
  }
  if (p === '/api/setup' && method === 'POST') throw new ApiError(409, 'ALREADY_CONFIGURED');

  // --- auth ---
  if (p === '/api/users' && method === 'GET') {
    const users = await embyJson<Array<Record<string, any>>>('/emby/EmbyGuide/Users', { auth: false });
    return users.map((u) => ({
      id: u.Id,
      name: u.Name,
      hasPassword: u.HasPassword,
      imageUrl: u.ImageUrl ?? null,
    })) as T;
  }
  if (p === '/api/auth/login' && method === 'POST') return (await login(body ?? {})) as T;
  if (p === '/api/auth/logout' && method === 'POST') {
    try {
      await embyFetch('/emby/Sessions/Logout', { method: 'POST' });
    } catch {
      // best effort — dropping the local session is what matters
    }
    return undefined as T;
  }
  if (p === '/api/auth/session' && method === 'GET') return (await session()) as T;

  // --- channels / guide ---
  if (p === '/api/channels' && method === 'GET') {
    const channels = await embyJson<Array<Record<string, any>>>('/emby/EmbyGuide/Channels');
    return channels.map(mapChannel) as T;
  }
  if (p === '/api/channels/order' && method === 'PUT') {
    await embyJson('/emby/EmbyGuide/Channels/Order', { method: 'PUT', body: { ChannelIds: body?.channelIds ?? [] } });
    return undefined as T;
  }
  if (p === '/api/admin/pinned-channel' && method === 'PUT') {
    await embyJson('/emby/EmbyGuide/Admin/PinnedChannel', { method: 'PUT', body: { ChannelId: body?.channelId ?? null } });
    return undefined as T;
  }
  if (p === '/api/guide' && method === 'GET') {
    const fromMs = Date.parse(q.get('from') ?? '');
    const toMs = Date.parse(q.get('to') ?? '');
    const g = await embyJson<{ ServerNowMs: number; Channels: Array<Record<string, any>> }>(
      `/emby/EmbyGuide/Guide?FromMs=${fromMs}&ToMs=${toMs}`,
    );
    return {
      from: iso(fromMs),
      to: iso(toMs),
      serverNow: iso(g.ServerNowMs),
      channels: g.Channels.map((ch) => ({
        channelId: ch.ChannelId,
        entries: (ch.Entries ?? []).map((e: Record<string, any>) => ({
          item: mapSummary(e.Item),
          episode: mapEpisode(e.Episode),
          start: iso(e.StartMs),
          end: iso(e.EndMs),
          airingNow: e.AiringNow,
        })),
      })),
    } as T;
  }

  // --- items ---
  if ((m = /^\/api\/items\/([^/]+)\/play-targets$/.exec(p)) && method === 'GET') {
    const params = new URLSearchParams({ ItemId: m[1] });
    if (q.get('channelId')) params.set('ChannelId', q.get('channelId')!);
    if (q.get('savedId')) params.set('SavedId', q.get('savedId')!);
    const res = await embyJson<{ Targets: Array<Record<string, any>> }>(`/emby/EmbyGuide/PlayTargets?${params}`);
    return {
      targets: res.Targets.map((t) => ({
        sessionId: t.SessionId,
        deviceName: t.DeviceName ?? null,
        client: t.Client ?? null,
        userName: t.UserName ?? null,
      })),
      web: { available: true },
    } as T;
  }
  if ((m = /^\/api\/items\/([^/]+)$/.exec(p)) && method === 'GET') {
    const d = await embyJson<Record<string, any>>(`/emby/EmbyGuide/Items/${m[1]}`);
    return {
      ...mapSummary(d as PluginSummary),
      overview: d.Overview ?? null,
      playableNow: d.PlayableNow ?? false,
      airings: (d.Airings ?? []).map((a: Record<string, any>) => ({
        channelId: a.ChannelId,
        start: iso(a.StartMs),
        end: iso(a.EndMs),
        episode: a.Episode
          ? { season: a.Episode.Season ?? null, number: a.Episode.Number ?? null, name: a.Episode.Name, overview: a.Episode.Overview ?? null }
          : undefined,
      })),
      nextUp: d.NextUp
        ? { season: d.NextUp.Season ?? null, episode: d.NextUp.Episode ?? null, name: d.NextUp.Name, overview: d.NextUp.Overview ?? null }
        : null,
    } as T;
  }

  // --- play ---
  if (p === '/api/play' && method === 'POST') {
    const target = body?.target as { type: 'session'; sessionId: string } | { type: 'web' } | undefined;
    if (!body?.itemId || !target) throw new ApiError(400, 'BAD_REQUEST');
    if (target.type === 'web') {
      const auth = await embyJson<{ Ok: boolean; PlayItemId?: string }>('/emby/EmbyGuide/PlaybackAuth', {
        method: 'POST',
        body: {
          ItemId: body.itemId,
          ChannelId: body.channelId ?? null,
          SavedId: body.savedId ?? null,
          PlayFromBeginning: body.playFromBeginning,
        },
      });
      if (!auth.Ok || !auth.PlayItemId) throw new ApiError(403, 'NOT_AIRING');
      const sid = await serverId();
      return { ok: true, webUrl: `/web/index.html#!/item?id=${auth.PlayItemId}&serverId=${sid}` } as T;
    }
    await embyJson('/emby/EmbyGuide/Play', {
      method: 'POST',
      body: {
        ItemId: body.itemId,
        ChannelId: body.channelId ?? null,
        SavedId: body.savedId ?? null,
        SessionId: target.sessionId,
        PlayFromBeginning: body.playFromBeginning,
        Follow: body.follow ?? false,
      },
    });
    return { ok: true } as T;
  }

  // --- saved ---
  if (p === '/api/saved' && method === 'GET') {
    const saved = await embyJson<Array<Record<string, any>>>('/emby/EmbyGuide/Saved');
    return saved.map(mapSaved) as T;
  }
  if (p === '/api/saved' && method === 'POST') {
    const s = await embyJson<Record<string, any>>('/emby/EmbyGuide/Saved', {
      method: 'POST',
      body: {
        ItemId: body?.itemId,
        ChannelId: body?.channelId,
        SlotStartMs: body?.slotStart ? Date.parse(body.slotStart) : undefined,
      },
    });
    return mapSaved(s) as T;
  }
  if ((m = /^\/api\/saved\/(\d+)$/.exec(p)) && method === 'DELETE') {
    await embyJson(`/emby/EmbyGuide/Saved/${m[1]}`, { method: 'DELETE' });
    return undefined as T;
  }

  // --- device link ---
  if (p === '/api/link/approve' && method === 'POST') {
    const res = await embyJson<{ Ok: boolean; DeviceName?: string | null }>(
      '/emby/EmbyGuide/Link/Approve',
      { method: 'POST', body: { Code: body?.code } },
    );
    return { ok: res.Ok === true, deviceName: res.DeviceName ?? null } as T;
  }

  // --- admin ---
  if (p === '/api/admin/library' && method === 'GET') {
    const items = await embyJson<PluginSummary[]>('/emby/EmbyGuide/Admin/Library');
    return items.map(mapSummary) as T;
  }
  if ((m = /^\/api\/admin\/channels\/([^/]+)$/.exec(p)) && method === 'GET') {
    const ch = await embyJson<Record<string, any>>(`/emby/EmbyGuide/Admin/Channels/${m[1]}`);
    return {
      id: ch.Id,
      name: ch.Name,
      itemIds: ch.ItemIds ?? [],
      color: ch.Color,
      iconUrl: ch.IconUrl ?? null,
      materialIcon: ch.MaterialIcon ?? null,
      randomEpisodes: ch.RandomEpisodes ?? false,
    } as T;
  }
  if (p === '/api/admin/channels' && method === 'POST') {
    await embyJson('/emby/EmbyGuide/Admin/Channels', {
      method: 'POST',
      body: {
        Name: body?.name,
        ItemIds: body?.itemIds ?? [],
        Color: body?.color,
        IconData: typeof body?.iconData === 'string' ? body.iconData : undefined,
        MaterialIcon: body?.materialIcon ?? null,
        RandomEpisodes: body?.randomEpisodes ?? false,
      },
    });
    return undefined as T;
  }
  if ((m = /^\/api\/admin\/channels\/([^/]+)$/.exec(p)) && method === 'PUT') {
    // Legacy tri-state: iconData undefined = keep, null = remove, string = replace.
    const iconData = body?.iconData;
    await embyJson(`/emby/EmbyGuide/Admin/Channels/${m[1]}`, {
      method: 'PUT',
      body: {
        Name: body?.name,
        ItemIds: body?.itemIds ?? [],
        Color: body?.color,
        MaterialIcon: body?.materialIcon ?? null,
        RandomEpisodes: body?.randomEpisodes ?? false,
        ...(iconData === undefined ? {} : iconData === null ? { RemoveIcon: true } : { IconData: iconData }),
      },
    });
    return undefined as T;
  }
  if ((m = /^\/api\/admin\/channels\/([^/]+)$/.exec(p)) && method === 'DELETE') {
    await embyJson(`/emby/EmbyGuide/Admin/Channels/${m[1]}`, { method: 'DELETE' });
    return undefined as T;
  }

  throw new ApiError(404, `UNMAPPED_PATH:${method}:${p}`);
}
