import type { FastifyInstance } from 'fastify';
import { getSnapshot, toSummary } from '../cache/libraryCache.js';
import { requireUser } from '../plugins/auth.js';
import {
  CATCHUP_MS,
  listForUser,
  removeForUser,
  saveItem,
  statusOf,
} from '../store/savedItems.js';

const SLOT_TOLERANCE_MS = 2_000;

export async function savedRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/saved', { preHandler: requireUser }, async (req) => {
    const snapshot = getSnapshot();
    const now = Date.now();
    return listForUser(req.user.userId, now)
      .map((row) => {
        const item = snapshot?.items.get(row.itemId);
        if (!item) return null; // item left the library since it was saved
        return {
          id: row.id,
          item: toSummary(item),
          channelId: row.channelId,
          slotStart: new Date(row.slotStart).toISOString(),
          slotEnd: new Date(row.slotEnd).toISOString(),
          status: statusOf(row, now),
          availableUntil: new Date(row.slotEnd + CATCHUP_MS).toISOString(),
        };
      })
      .filter((r) => r !== null);
  });

  app.post<{ Body: { itemId?: string; channelId?: string; slotStart?: string } }>(
    '/api/saved',
    { preHandler: requireUser },
    async (req, reply) => {
      const snapshot = getSnapshot();
      if (!snapshot) return reply.code(503).send({ error: 'EMBY_UNREACHABLE' });
      const { itemId, channelId, slotStart } = req.body ?? {};
      const slotStartMs = Date.parse(slotStart ?? '');
      if (!itemId || !channelId || Number.isNaN(slotStartMs)) {
        return reply.code(400).send({ error: 'BAD_REQUEST' });
      }
      const now = Date.now();
      if (slotStartMs <= now) return reply.code(422).send({ error: 'SLOT_IN_PAST' });

      const schedule = snapshot.schedules.get(channelId);
      const entry = schedule?.entryAt(slotStartMs + 1);
      if (
        !entry ||
        entry.itemId !== itemId ||
        Math.abs(entry.startMs - slotStartMs) > SLOT_TOLERANCE_MS
      ) {
        return reply.code(422).send({ error: 'SLOT_NOT_FOUND' });
      }

      const result = saveItem(
        req.user.userId,
        itemId,
        channelId,
        entry.startMs,
        entry.endMs,
        now,
        entry.episodeId ?? null,
      );
      if (!result.ok) return reply.code(409).send({ error: result.error });

      const item = snapshot.items.get(itemId)!;
      return reply.code(201).send({
        id: result.row.id,
        item: toSummary(item),
        channelId,
        slotStart: new Date(result.row.slotStart).toISOString(),
        slotEnd: new Date(result.row.slotEnd).toISOString(),
        status: 'upcoming',
        availableUntil: new Date(result.row.slotEnd + CATCHUP_MS).toISOString(),
      });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/saved/:id',
    { preHandler: requireUser },
    async (req, reply) => {
      const ok = removeForUser(req.user.userId, Number(req.params.id));
      return reply.code(ok ? 204 : 404).send();
    },
  );
}
