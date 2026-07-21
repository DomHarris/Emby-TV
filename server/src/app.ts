import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { authRoutes } from './routes/auth.js';
import { guideRoutes } from './routes/guide.js';
import { itemRoutes } from './routes/items.js';
import { playRoutes } from './routes/play.js';
import { playbackRoutes } from './routes/playback.js';
import { savedRoutes } from './routes/saved.js';
import { healthRoutes } from './routes/health.js';
import { setupRoutes } from './routes/setup.js';

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: 'warn' } });

  await app.register(setupRoutes);
  await app.register(authRoutes);
  await app.register(guideRoutes);
  await app.register(itemRoutes);
  await app.register(playRoutes);
  await app.register(playbackRoutes);
  await app.register(savedRoutes);
  await app.register(healthRoutes);

  // Serve the built client in production; SPA fallback to index.html.
  const here = dirname(fileURLToPath(import.meta.url));
  const clientDist = join(here, '..', '..', 'client', 'dist');
  if (existsSync(clientDist)) {
    await app.register(fastifyStatic, { root: clientDist });
    app.setNotFoundHandler((req, reply) => {
      if (req.raw.url?.startsWith('/api/')) {
        return reply.code(404).send({ error: 'NOT_FOUND' });
      }
      return reply.sendFile('index.html');
    });
  }

  return app;
}
