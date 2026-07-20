import type { FastifyInstance } from 'fastify';
import { config } from '../config.js';
import { EmbyHttpError, EmbyUnreachableError, testEmbyConnection } from '../emby/client.js';
import { startCacheLoop } from '../cache/libraryCache.js';
import { isEmbyConfigured, persistEmbyConfig } from '../setup.js';

function normaliseServerUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    parsed.hash = '';
    parsed.search = '';
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

export async function setupRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/setup', async () => {
    const configured = isEmbyConfigured();
    return {
      configured,
      // The client only needs this value while completing first-run setup.
      // Do not disclose an internal Emby address after configuration.
      serverUrl: configured ? '' : config.embyUrl,
      needsApiKey: !config.embyApiKey,
    };
  });

  app.post<{ Body: { serverUrl?: string; apiKey?: string } }>('/api/setup', async (req, reply) => {
    if (isEmbyConfigured()) return reply.code(409).send({ error: 'ALREADY_CONFIGURED' });

    const serverUrl = normaliseServerUrl(req.body?.serverUrl ?? '');
    const apiKey = req.body?.apiKey?.trim() || config.embyApiKey;
    if (!serverUrl) return reply.code(400).send({ error: 'INVALID_SERVER_URL' });
    if (!apiKey) return reply.code(400).send({ error: 'API_KEY_REQUIRED' });

    try {
      const info = await testEmbyConnection(serverUrl, apiKey);
      persistEmbyConfig(serverUrl, apiKey);
      startCacheLoop();
      return { configured: true, serverName: info.ServerName };
    } catch (err) {
      if (err instanceof EmbyUnreachableError) {
        return reply.code(502).send({ error: 'EMBY_UNREACHABLE' });
      }
      if (err instanceof EmbyHttpError && (err.status === 401 || err.status === 403)) {
        return reply.code(401).send({ error: 'INVALID_API_KEY' });
      }
      req.log.warn({ err }, 'first-run Emby validation failed');
      return reply.code(502).send({ error: 'EMBY_REJECTED' });
    }
  });
}
