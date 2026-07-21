import type { FastifyInstance } from 'fastify';
import { publicEmbyUrl } from '../config.js';
import { emby, EmbyHttpError, EmbyUnreachableError, getDeviceId } from '../emby/client.js';
import { getSnapshot } from '../cache/libraryCache.js';
import { requireUser } from '../plugins/auth.js';
import { guideStartPositionTicks } from '../playback/startPosition.js';
import { resolvePlayableId } from '../playback/resolve.js';
import { playGate } from '../playback/gate.js';
import { buildStreamUrl, pickMediaSource } from '../playback/streamUrl.js';

// Baseline Apple TV capabilities; native clients may send their own profile.
const APPLE_TV_PROFILE = {
  Name: 'Emby Guide tvOS',
  DirectPlayProfiles: [
    { Container: 'mp4,m4v,mov', Type: 'Video', VideoCodec: 'hevc,h264', AudioCodec: 'aac,ac3,eac3,alac' },
    { Container: 'mp3,aac,m4a,flac', Type: 'Audio' },
  ],
  TranscodingProfiles: [
    {
      Container: 'ts',
      Type: 'Video',
      VideoCodec: 'h264',
      AudioCodec: 'aac,ac3',
      Protocol: 'hls',
      Context: 'Streaming',
      MinSegments: 1,
    },
  ],
};

/**
 * Playback for clients that render video themselves (the tvOS app). The gate
 * and resume offset stay server-side; the response hands the client a stream
 * URL on Emby plus the user-scoped token for progress reporting.
 */
export async function playbackRoutes(app: FastifyInstance): Promise<void> {
  app.post<{
    Body: {
      itemId?: string;
      channelId?: string;
      savedId?: number;
      playFromBeginning?: boolean;
      deviceProfile?: unknown;
    };
  }>('/api/playback/native', { preHandler: requireUser }, async (req, reply) => {
    const snapshot = getSnapshot();
    if (!snapshot) return reply.code(503).send({ error: 'EMBY_UNREACHABLE' });
    const { itemId, channelId, savedId } = req.body ?? {};
    const playFromBeginning = req.body?.playFromBeginning !== false;
    if (!itemId) return reply.code(400).send({ error: 'BAD_REQUEST' });

    const now = Date.now();
    const gate = playGate(snapshot, req.user.userId, itemId, channelId, savedId, now);
    if (!gate.ok) return reply.code(403).send({ error: 'NOT_AIRING' });

    const startPositionTicks = guideStartPositionTicks(gate.liveEntry, now, playFromBeginning);

    const playId = await resolvePlayableId(
      snapshot,
      itemId,
      req.user.userId,
      req.user.embyToken,
      gate.scheduledEpisodeId,
    );
    if (!playId) return reply.code(409).send({ error: 'NO_EPISODES' });

    let info;
    try {
      info = await emby.playbackInfo(
        playId,
        req.user.userId,
        req.user.embyToken,
        req.body?.deviceProfile ?? APPLE_TV_PROFILE,
        startPositionTicks,
      );
    } catch (err) {
      if (err instanceof EmbyUnreachableError) {
        return reply.code(503).send({ error: 'EMBY_UNREACHABLE' });
      }
      if (err instanceof EmbyHttpError) {
        return reply.code(502).send({ error: 'PLAYBACK_INFO_FAILED' });
      }
      throw err;
    }

    const source = pickMediaSource(info.MediaSources ?? []);
    const playSessionId = info.PlaySessionId ?? '';
    const mediaUrl =
      source &&
      buildStreamUrl(publicEmbyUrl(), playId, source, playSessionId, getDeviceId(), req.user.embyToken);
    if (!source || !mediaUrl) {
      return reply.code(502).send({ error: 'NO_COMPATIBLE_STREAM' });
    }

    return {
      mediaUrl,
      playSessionId,
      mediaSourceId: source.Id,
      startPositionTicks: startPositionTicks ?? null,
      // Transcodes bake StartTimeTicks into the stream itself — the client
      // must only seek when playing the original file directly.
      seekRequired: Boolean(source.SupportsDirectPlay || source.SupportsDirectStream),
      embyBaseUrl: publicEmbyUrl(),
      embyToken: req.user.embyToken,
      embyUserId: req.user.userId,
      entry: gate.liveEntry
        ? {
            channelId: channelId ?? null,
            itemId,
            playedId: playId,
            startMs: gate.liveEntry.startMs,
            endMs: gate.liveEntry.endMs,
          }
        : null,
    };
  });
}
