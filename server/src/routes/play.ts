import type { FastifyInstance } from 'fastify';
import { config } from '../config.js';
import { emby, EmbyHttpError, EmbyUnreachableError, getDeviceId } from '../emby/client.js';
import { getSnapshot, type Snapshot } from '../cache/libraryCache.js';
import type { ScheduleEntry } from '../schedule/schedule.js';
import { requireUser } from '../plugins/auth.js';
import { getForUser, statusOf } from '../store/savedItems.js';
import { isUserPlayTarget } from '../playback/targets.js';
import { guideStartPositionTicks } from '../playback/startPosition.js';
import { resolvePlayableId } from '../playback/resolve.js';
import { followChannel, unfollowSession } from '../playback/follower.js';

async function userPlayTargets(userId: string) {
  const sessions = await emby.sessions(userId);
  return sessions.filter((session) =>
    isUserPlayTarget(session, userId, getDeviceId(), config.clientName),
  );
}

/** Emby base URL for web-player links. */
function publicEmbyUrl(): string {
  return config.publicEmbyUrl ?? config.embyUrl;
}

interface GateResult {
  ok: boolean;
  /** Live entry when playing from an explicit channel context (drives resume offset). */
  liveEntry: ScheduleEntry | null;
  /** Episode advertised for the slot being played (random-episode channels). */
  scheduledEpisodeId: string | null;
}

const DENIED: GateResult = { ok: false, liveEntry: null, scheduledEpisodeId: null };

/** Whether the item may be played right now by this user, plus slot context. */
function playGate(
  snapshot: Snapshot,
  userId: string,
  itemId: string,
  channelId: string | undefined,
  savedId: number | undefined,
  now: number,
): GateResult {
  if (savedId !== undefined) {
    const row = getForUser(userId, savedId, now);
    if (!row || row.itemId !== itemId || statusOf(row, now) !== 'available') return DENIED;
    return { ok: true, liveEntry: null, scheduledEpisodeId: row.episodeId };
  }
  if (channelId) {
    const entry = snapshot.schedules.get(channelId)?.entryAt(now);
    if (entry?.itemId !== itemId) return DENIED;
    return { ok: true, liveEntry: entry, scheduledEpisodeId: entry.episodeId ?? null };
  }
  // No channel context: playable if airing on any channel right now. The
  // entry is not used for the resume offset here (matches prior behavior),
  // but its episode pick still applies.
  for (const ch of snapshot.channels) {
    if (!ch.itemIds.includes(itemId)) continue;
    const entry = snapshot.schedules.get(ch.id)?.entryAt(now);
    if (entry?.itemId === itemId) {
      return { ok: true, liveEntry: null, scheduledEpisodeId: entry.episodeId ?? null };
    }
  }
  return DENIED;
}

export async function playRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { id: string }; Querystring: { channelId?: string; savedId?: string } }>(
    '/api/items/:id/play-targets',
    { preHandler: requireUser },
    async (req, reply) => {
      const snapshot = getSnapshot();
      if (!snapshot) return reply.code(503).send({ error: 'EMBY_UNREACHABLE' });
      const savedId = req.query.savedId ? Number(req.query.savedId) : undefined;
      if (!playGate(snapshot, req.user.userId, req.params.id, req.query.channelId, savedId, Date.now()).ok) {
        return reply.code(403).send({ error: 'NOT_AIRING' });
      }
      try {
        const targets = (await userPlayTargets(req.user.userId))
          .map((s) => ({
            sessionId: s.Id,
            deviceName: s.DeviceName,
            client: s.Client,
            userName: s.UserName ?? null,
          }));
        return { targets, web: { available: true } };
      } catch (err) {
        if (err instanceof EmbyUnreachableError) {
          return reply.code(503).send({ error: 'EMBY_UNREACHABLE' });
        }
        throw err;
      }
    },
  );

  app.post<{
    Body: {
      itemId?: string;
      channelId?: string;
      savedId?: number;
      playFromBeginning?: boolean;
      follow?: boolean;
      target?: { type: 'session'; sessionId: string } | { type: 'web' };
    };
  }>('/api/play', { preHandler: requireUser }, async (req, reply) => {
    const snapshot = getSnapshot();
    if (!snapshot) return reply.code(503).send({ error: 'EMBY_UNREACHABLE' });
    const { itemId, channelId, savedId, follow, target } = req.body ?? {};
    const playFromBeginning = req.body?.playFromBeginning !== false;
    if (!itemId || !target) return reply.code(400).send({ error: 'BAD_REQUEST' });

    const now = Date.now();
    const gate = playGate(snapshot, req.user.userId, itemId, channelId, savedId, now);
    if (!gate.ok) {
      return reply.code(403).send({ error: 'NOT_AIRING' });
    }

    const startPositionTicks = guideStartPositionTicks(gate.liveEntry, now, playFromBeginning);

    if (target.type === 'session') {
      try {
        const allowed = (await userPlayTargets(req.user.userId)).some(
          (session) => session.Id === target.sessionId,
        );
        if (!allowed) return reply.code(403).send({ error: 'TARGET_NOT_OWNED' });
      } catch (err) {
        if (err instanceof EmbyUnreachableError) {
          return reply.code(503).send({ error: 'EMBY_UNREACHABLE' });
        }
        throw err;
      }
    }

    const playId = await resolvePlayableId(
      snapshot,
      itemId,
      req.user.userId,
      req.user.embyToken,
      gate.scheduledEpisodeId,
    );
    if (!playId) return reply.code(409).send({ error: 'NO_EPISODES' });

    if (target.type === 'web') {
      const webUrl = `${publicEmbyUrl()}/web/index.html#!/item?id=${playId}&serverId=${snapshot.serverId}`;
      return { ok: true, webUrl };
    }

    // A fresh play command re-tunes or un-tunes the device: keeping a stale
    // channel follow alive would hijack the session once the new item ends.
    const settleFollow = () => {
      if (follow && channelId && gate.liveEntry) {
        followChannel({
          sessionId: target.sessionId,
          channelId,
          userId: req.user.userId,
          userToken: req.user.embyToken,
          mediaId: playId,
          entryStartMs: gate.liveEntry.startMs,
          entryEndMs: gate.liveEntry.endMs,
        });
      } else {
        unfollowSession(target.sessionId);
      }
    };

    try {
      await emby.play(target.sessionId, playId, req.user.embyToken, startPositionTicks);
    } catch (err) {
      if (err instanceof EmbyHttpError && err.status === 404) {
        return reply.code(410).send({ error: 'SESSION_GONE' });
      }
      if (err instanceof EmbyHttpError && (err.status === 401 || err.status === 403)) {
        // Some clients only accept commands from admin — retry with the API key.
        try {
          await emby.play(target.sessionId, playId, config.embyApiKey, startPositionTicks);
        } catch {
          return reply.code(502).send({ error: 'PLAY_FAILED' });
        }
        settleFollow();
        return { ok: true };
      }
      if (err instanceof EmbyUnreachableError) {
        return reply.code(503).send({ error: 'EMBY_UNREACHABLE' });
      }
      throw err;
    }
    settleFollow();
    return { ok: true };
  });
}
