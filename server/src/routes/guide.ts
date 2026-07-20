import type { FastifyInstance } from 'fastify';
import { getSnapshot, reloadCuratedChannels, toSummary, type Snapshot } from '../cache/libraryCache.js';
import type { ScheduleEntry } from '../schedule/schedule.js';
import { requireUser } from '../plugins/auth.js';
import {
  createCuratedChannel,
  deleteCuratedChannel,
  getCuratedChannel,
  getCuratedChannelIcon,
  updateCuratedChannel,
} from '../store/curatedChannels.js';
import { getChannelOrder, setChannelOrder } from '../store/channelOrder.js';
import { applyChannelOrder } from '../channels/order.js';
import { getPinnedChannelId, setPinnedChannelId } from '../store/pinnedChannel.js';
import {
  DEFAULT_CHANNEL_COLOR,
  isChannelColor,
  isMaterialChannelIcon,
} from '../channels/appearance.js';
import { decodeChannelIcon } from '../channels/icon.js';

interface ChannelBody {
  name?: string;
  itemIds?: string[];
  color?: string;
  iconData?: string | null;
  materialIcon?: string | null;
  randomEpisodes?: boolean;
}

function validChannelBody(body: ChannelBody | undefined) {
  const name = body?.name?.trim();
  const itemIds = [...new Set(body?.itemIds ?? [])];
  return name && name.length <= 80 && itemIds.length ? { name, itemIds } : null;
}

/** Episode advertised for a schedule entry (random-episode channels only). */
function episodeOf(snapshot: Snapshot, entry: ScheduleEntry) {
  if (!entry.episodeId) return undefined;
  const ep = snapshot.episodeById.get(entry.episodeId);
  return ep
    ? { id: ep.id, name: ep.name, season: ep.season, number: ep.number, runtimeSeconds: ep.runtimeSeconds }
    : undefined;
}

const MAX_WINDOW_MS = 48 * 60 * 60 * 1000;

export async function guideRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/channels', { preHandler: requireUser }, async (req, reply) => {
    const snapshot = getSnapshot();
    if (!snapshot) return reply.code(503).send({ error: 'EMBY_UNREACHABLE' });
    const pinnedChannelId = getPinnedChannelId();
    return applyChannelOrder(snapshot.channels, getChannelOrder(req.user.userId), pinnedChannelId).map((ch, index) => ({
      id: ch.id,
      number: index + 1,
      name: ch.name,
      category: ch.category,
      kind: ch.kind,
      itemCount: ch.itemIds.length,
      editable: ch.editable ?? false,
      pinned: ch.id === pinnedChannelId,
      color: ch.color,
      iconUrl: ch.iconUrl,
      symbol: ch.symbol,
      randomEpisodes: ch.randomEpisodes ?? false,
    }));
  });

  app.put<{ Body: { channelIds?: string[] } }>(
    '/api/channels/order',
    { preHandler: requireUser },
    async (req, reply) => {
      const snapshot = getSnapshot();
      if (!snapshot) return reply.code(503).send({ error: 'EMBY_UNREACHABLE' });
      const channelIds = req.body?.channelIds;
      const available = new Set(snapshot.channels.map((channel) => channel.id));
      if (
        !Array.isArray(channelIds) ||
        channelIds.length !== available.size ||
        new Set(channelIds).size !== channelIds.length ||
        channelIds.some((id) => !available.has(id))
      ) {
        return reply.code(400).send({ error: 'INVALID_CHANNEL_ORDER' });
      }
      setChannelOrder(req.user.userId, channelIds);
      return reply.code(204).send();
    },
  );

  app.get('/api/admin/library', { preHandler: requireUser }, async (req, reply) => {
    if (!req.user.isAdmin) return reply.code(403).send({ error: 'ADMIN_ONLY' });
    const snapshot = getSnapshot();
    if (!snapshot) return reply.code(503).send({ error: 'EMBY_UNREACHABLE' });
    return [...snapshot.items.values()].map(toSummary).sort((a, b) => a.name.localeCompare(b.name));
  });

  app.get<{ Params: { id: string } }>('/api/images/channel/:id', async (req, reply) => {
    const icon = getCuratedChannelIcon(req.params.id);
    if (!icon) return reply.code(404).send();
    reply.header('content-type', 'image/webp');
    reply.header('cache-control', 'public, max-age=31536000, immutable');
    return reply.send(icon);
  });

  app.put<{ Body: { channelId?: string | null } }>(
    '/api/admin/pinned-channel',
    { preHandler: requireUser },
    async (req, reply) => {
      if (!req.user.isAdmin) return reply.code(403).send({ error: 'ADMIN_ONLY' });
      const snapshot = getSnapshot();
      if (!snapshot) return reply.code(503).send({ error: 'EMBY_UNREACHABLE' });
      const channelId = req.body?.channelId ?? null;
      if (channelId !== null && !snapshot.channels.some((channel) => channel.id === channelId)) {
        return reply.code(404).send({ error: 'CHANNEL_NOT_FOUND' });
      }
      setPinnedChannelId(channelId);
      return { channelId };
    },
  );

  app.get<{ Params: { id: string } }>('/api/admin/channels/:id', { preHandler: requireUser }, async (req, reply) => {
    if (!req.user.isAdmin) return reply.code(403).send({ error: 'ADMIN_ONLY' });
    const channel = getCuratedChannel(req.params.id);
    return channel ?? reply.code(404).send({ error: 'CHANNEL_NOT_FOUND' });
  });

  app.post<{ Body: ChannelBody }>('/api/admin/channels', { preHandler: requireUser }, async (req, reply) => {
    if (!req.user.isAdmin) return reply.code(403).send({ error: 'ADMIN_ONLY' });
    const snapshot = getSnapshot();
    if (!snapshot) return reply.code(503).send({ error: 'EMBY_UNREACHABLE' });
    const body = validChannelBody(req.body);
    if (!body) return reply.code(400).send({ error: 'INVALID_CHANNEL' });
    if (body.itemIds.some((id) => !snapshot.items.has(id))) return reply.code(400).send({ error: 'INVALID_ITEM' });
    const color = req.body.color?.toLowerCase() ?? DEFAULT_CHANNEL_COLOR;
    if (!isChannelColor(color)) return reply.code(400).send({ error: 'INVALID_CHANNEL_COLOR' });
    let icon: Buffer | null | undefined;
    try {
      icon = decodeChannelIcon(req.body.iconData);
    } catch {
      return reply.code(400).send({ error: 'INVALID_CHANNEL_ICON' });
    }
    const materialIcon = req.body.materialIcon ?? null;
    if (materialIcon !== null && !isMaterialChannelIcon(materialIcon)) {
      return reply.code(400).send({ error: 'INVALID_MATERIAL_ICON' });
    }
    if (icon && materialIcon) return reply.code(400).send({ error: 'MULTIPLE_CHANNEL_ICONS' });
    if (req.body.randomEpisodes !== undefined && typeof req.body.randomEpisodes !== 'boolean') {
      return reply.code(400).send({ error: 'INVALID_CHANNEL' });
    }
    const channel = createCuratedChannel(
      body.name,
      body.itemIds,
      color,
      icon ?? null,
      materialIcon,
      req.body.randomEpisodes ?? false,
    );
    await reloadCuratedChannels();
    return reply.code(201).send(channel);
  });

  app.put<{ Params: { id: string }; Body: ChannelBody }>('/api/admin/channels/:id', { preHandler: requireUser }, async (req, reply) => {
    if (!req.user.isAdmin) return reply.code(403).send({ error: 'ADMIN_ONLY' });
    const snapshot = getSnapshot();
    const body = validChannelBody(req.body);
    if (!snapshot) return reply.code(503).send({ error: 'EMBY_UNREACHABLE' });
    if (!body) return reply.code(400).send({ error: 'INVALID_CHANNEL' });
    if (body.itemIds.some((id) => !snapshot.items.has(id))) return reply.code(400).send({ error: 'INVALID_ITEM' });
    const existing = getCuratedChannel(req.params.id);
    if (!existing) return reply.code(404).send({ error: 'CHANNEL_NOT_FOUND' });
    const color = req.body.color?.toLowerCase() ?? existing.color;
    if (!isChannelColor(color)) return reply.code(400).send({ error: 'INVALID_CHANNEL_COLOR' });
    let icon: Buffer | null | undefined;
    try {
      icon = decodeChannelIcon(req.body.iconData);
    } catch {
      return reply.code(400).send({ error: 'INVALID_CHANNEL_ICON' });
    }
    const materialIcon = req.body.materialIcon === undefined
      ? existing.materialIcon
      : req.body.materialIcon;
    if (materialIcon !== null && !isMaterialChannelIcon(materialIcon)) {
      return reply.code(400).send({ error: 'INVALID_MATERIAL_ICON' });
    }
    if (icon && materialIcon) return reply.code(400).send({ error: 'MULTIPLE_CHANNEL_ICONS' });
    if (req.body.randomEpisodes !== undefined && typeof req.body.randomEpisodes !== 'boolean') {
      return reply.code(400).send({ error: 'INVALID_CHANNEL' });
    }
    // A selected Material icon always replaces an uploaded image.
    const nextIcon = materialIcon ? null : icon;
    const channel = updateCuratedChannel(
      req.params.id,
      body.name,
      body.itemIds,
      color,
      nextIcon,
      materialIcon,
      req.body.randomEpisodes ?? existing.randomEpisodes,
    );
    await reloadCuratedChannels();
    return channel;
  });

  app.delete<{ Params: { id: string } }>('/api/admin/channels/:id', { preHandler: requireUser }, async (req, reply) => {
    if (!req.user.isAdmin) return reply.code(403).send({ error: 'ADMIN_ONLY' });
    if (!deleteCuratedChannel(req.params.id)) return reply.code(404).send({ error: 'CHANNEL_NOT_FOUND' });
    if (getPinnedChannelId() === req.params.id) setPinnedChannelId(null);
    await reloadCuratedChannels();
    return reply.code(204).send();
  });

  app.get<{ Querystring: { from?: string; to?: string; channels?: string } }>(
    '/api/guide',
    async (req, reply) => {
      const snapshot = getSnapshot();
      if (!snapshot) return reply.code(503).send({ error: 'EMBY_UNREACHABLE' });

      const fromMs = Date.parse(req.query.from ?? '');
      const toMs = Date.parse(req.query.to ?? '');
      if (Number.isNaN(fromMs) || Number.isNaN(toMs) || toMs <= fromMs) {
        return reply.code(400).send({ error: 'INVALID_WINDOW' });
      }
      if (toMs - fromMs > MAX_WINDOW_MS) {
        return reply.code(400).send({ error: 'WINDOW_TOO_LARGE' });
      }

      const wanted = req.query.channels ? new Set(req.query.channels.split(',')) : null;
      const now = Date.now();

      const channels = applyChannelOrder(snapshot.channels, [], getPinnedChannelId())
        .filter((ch) => !wanted || wanted.has(ch.id))
        .map((ch) => {
          const schedule = snapshot.schedules.get(ch.id)!;
          return {
            channelId: ch.id,
            entries: schedule.resolveWindow(fromMs, toMs).map((e) => ({
              item: toSummary(snapshot.items.get(e.itemId)!),
              episode: episodeOf(snapshot, e),
              start: new Date(e.startMs).toISOString(),
              end: new Date(e.endMs).toISOString(),
              airingNow: e.startMs <= now && now < e.endMs,
            })),
          };
        });

      return {
        from: new Date(fromMs).toISOString(),
        to: new Date(toMs).toISOString(),
        serverNow: new Date(now).toISOString(),
        channels,
      };
    },
  );

  app.get<{ Params: { id: string } }>('/api/channels/:id/now', async (req, reply) => {
    const snapshot = getSnapshot();
    if (!snapshot) return reply.code(503).send({ error: 'EMBY_UNREACHABLE' });
    const schedule = snapshot.schedules.get(req.params.id);
    if (!schedule) return reply.code(404).send({ error: 'CHANNEL_NOT_FOUND' });
    const { now, next } = schedule.nowAndNext(Date.now());
    const wrap = (e: ScheduleEntry | null) =>
      e
        ? {
            item: toSummary(snapshot.items.get(e.itemId)!),
            episode: episodeOf(snapshot, e),
            start: new Date(e.startMs).toISOString(),
            end: new Date(e.endMs).toISOString(),
          }
        : null;
    return { now: wrap(now), next: wrap(next) };
  });
}
