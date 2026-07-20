import type { FastifyInstance } from 'fastify';
import { emby } from '../emby/client.js';
import { getSnapshot, refreshSnapshot } from '../cache/libraryCache.js';
import { requireUser } from '../plugins/auth.js';

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/health', async () => {
    const snapshot = getSnapshot();
    let embyInfo: { reachable: boolean; serverName?: string; version?: string } = { reachable: false };
    try {
      const info = await emby.systemInfo();
      embyInfo = { reachable: true, serverName: info.ServerName, version: info.Version };
    } catch {
      // reported as unreachable
    }
    return {
      status: snapshot && embyInfo.reachable ? 'ok' : 'degraded',
      emby: embyInfo,
      snapshotAgeSeconds: snapshot ? Math.round((Date.now() - snapshot.fetchedAt) / 1000) : null,
    };
  });

  app.post('/api/admin/refresh', { preHandler: requireUser }, async (req, reply) => {
    if (!req.user.isAdmin) return reply.code(403).send({ error: 'ADMIN_ONLY' });
    void refreshSnapshot().catch((err) => req.log.warn({ err }, 'manual refresh failed'));
    return reply.code(202).send({ refreshing: true });
  });
}
