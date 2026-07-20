import type { FastifyInstance } from 'fastify';
import { request as undiciRequest } from 'undici';
import { config } from '../config.js';
import { emby } from '../emby/client.js';
import { getSnapshot, toSummary } from '../cache/libraryCache.js';
import { requireUser } from '../plugins/auth.js';

const AIRINGS_LOOKAHEAD_MS = 24 * 60 * 60 * 1000;
const NEXT_UP_BUDGET_MS = 1_200;

function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('optional lookup timed out')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function proxyImage(upstreamUrl: string, reply: import('fastify').FastifyReply) {
  let res;
  try {
    res = await undiciRequest(upstreamUrl, { headersTimeout: 10_000 });
  } catch {
    return reply.code(502).send();
  }
  if (res.statusCode >= 400) {
    await res.body.dump();
    return reply.code(res.statusCode).send();
  }
  reply.header('content-type', res.headers['content-type'] ?? 'image/jpeg');
  reply.header('cache-control', 'public, max-age=604800, immutable');
  if (res.headers.etag) reply.header('etag', res.headers.etag);
  return reply.send(res.body);
}

export async function itemRoutes(app: FastifyInstance): Promise<void> {
  app.get<{
    Params: { id: string; type: string };
    Querystring: { tag?: string; maxWidth?: string; quality?: string };
  }>('/api/images/item/:id/:type', async (req, reply) => {
    const { id, type } = req.params;
    if (!/^[A-Za-z]+$/.test(type) || !/^[a-zA-Z0-9]+$/.test(id)) return reply.code(400).send();
    const url = new URL(`${config.embyUrl}/emby/Items/${id}/Images/${type}`);
    if (req.query.tag) url.searchParams.set('tag', req.query.tag);
    url.searchParams.set('maxWidth', req.query.maxWidth ?? '800');
    url.searchParams.set('quality', req.query.quality ?? '90');
    return proxyImage(url.toString(), reply);
  });

  app.get<{ Params: { id: string }; Querystring: { tag?: string } }>(
    '/api/images/user/:id',
    async (req, reply) => {
      if (!/^[a-zA-Z0-9]+$/.test(req.params.id)) return reply.code(400).send();
      const url = new URL(`${config.embyUrl}/emby/Users/${req.params.id}/Images/Primary`);
      if (req.query.tag) url.searchParams.set('tag', req.query.tag);
      url.searchParams.set('maxWidth', '400');
      return proxyImage(url.toString(), reply);
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/items/:id',
    { preHandler: requireUser },
    async (req, reply) => {
      const snapshot = getSnapshot();
      if (!snapshot) return reply.code(503).send({ error: 'EMBY_UNREACHABLE' });
      const item = snapshot.items.get(req.params.id);
      if (!item) return reply.code(404).send({ error: 'ITEM_NOT_FOUND' });

      const now = Date.now();
      const airings: {
        channelId: string;
        start: string;
        end: string;
        episode?: {
          id: string;
          name: string;
          season: number | null;
          number: number | null;
          overview: string | null;
        };
      }[] = [];
      // Look back far enough to catch a currently airing slot — on random
      // channels an episode can run longer than the series' median runtime.
      const maxSlotSeconds = (snapshot.episodesBySeries.get(item.id) ?? []).reduce(
        (max, ep) => Math.max(max, ep.runtimeSeconds),
        item.runtimeSeconds,
      );
      for (const ch of snapshot.channels) {
        if (!ch.itemIds.includes(item.id)) continue;
        const schedule = snapshot.schedules.get(ch.id)!;
        for (const e of schedule.resolveWindow(now - maxSlotSeconds * 1000, now + AIRINGS_LOOKAHEAD_MS)) {
          if (e.itemId === item.id) {
            const ep = e.episodeId ? snapshot.episodeById.get(e.episodeId) : undefined;
            airings.push({
              channelId: ch.id,
              start: new Date(e.startMs).toISOString(),
              end: new Date(e.endMs).toISOString(),
              episode: ep
                ? {
                    id: ep.id,
                    name: ep.name,
                    season: ep.season,
                    number: ep.number,
                    overview: ep.overview,
                  }
                : undefined,
            });
          }
        }
      }
      airings.sort((a, b) => a.start.localeCompare(b.start));

      let nextUp: {
        id: string;
        name: string;
        season: number | null;
        episode: number | null;
        overview: string | null;
      } | null = null;
      if (item.type === 'Series') {
        try {
          // Mirror resolvePlayableId in play.ts: the user's NextUp episode,
          // falling back to episode 1 for a series they haven't started.
          const res = await within(
            emby.nextUp(item.id, req.user.userId, req.user.embyToken),
            NEXT_UP_BUDGET_MS,
          );
          const ep =
            res.Items?.[0] ?? (await within(emby.firstEpisode(item.id), NEXT_UP_BUDGET_MS));
          if (ep) {
            nextUp = {
              id: ep.Id,
              name: ep.Name,
              season: ep.ParentIndexNumber ?? null,
              episode: ep.IndexNumber ?? null,
              overview: ep.Overview ?? null,
            };
          }
        } catch {
          nextUp = null; // non-fatal — the detail view just omits the card
        }
      }

      const playableNow = airings.some(
        (a) => Date.parse(a.start) <= now && now < Date.parse(a.end),
      );

      return {
        ...toSummary(item),
        overview: item.overview ?? null,
        airings,
        nextUp,
        playableNow,
      };
    },
  );
}
