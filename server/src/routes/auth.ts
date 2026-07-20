import type { FastifyInstance } from 'fastify';
import { request as undiciRequest } from 'undici';
import { config } from '../config.js';
import { emby, EmbyHttpError, EmbyUnreachableError } from '../emby/client.js';
import { createSession, deleteSession } from '../store/sessions.js';
import { requireUser } from '../plugins/auth.js';
import { getSnapshot } from '../cache/libraryCache.js';

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/config', async () => ({
    serverName: getSnapshot()?.serverName ?? 'Emby Server',
    connectLoginAvailable: config.enableEmbyConnect,
    savedMax: config.savedMaxPerUser,
    epoch: new Date(config.scheduleEpochMs).toISOString(),
  }));

  app.get('/api/users', async (_req, reply) => {
    try {
      const users = await emby.users();
      // IsHidden only governs Emby's own login screen; the guide's whole
      // premise is picking your user from the household list.
      return users
        .filter((u) => !u.Policy?.IsDisabled)
        .map((u) => ({
          id: u.Id,
          name: u.Name,
          hasPassword: u.HasPassword,
          imageUrl: u.PrimaryImageTag ? `/api/images/user/${u.Id}?tag=${u.PrimaryImageTag}` : null,
        }));
    } catch (err) {
      if (err instanceof EmbyUnreachableError) {
        return reply.code(503).send({ error: 'EMBY_UNREACHABLE' });
      }
      throw err;
    }
  });

  // Rehydrate permission data for browser sessions created by older client
  // builds. The server session remains the source of truth for admin access.
  app.get('/api/auth/session', { preHandler: requireUser }, async (req) => ({
    user: {
      id: req.user.userId,
      name: req.user.userName,
      isAdmin: req.user.isAdmin,
    },
  }));

  app.post<{ Body: { username?: string; password?: string } }>('/api/auth/login', async (req, reply) => {
    const { username, password } = req.body ?? {};
    if (!username) return reply.code(400).send({ error: 'USERNAME_REQUIRED' });
    try {
      const auth = await emby.authenticateByName(username, password ?? '');
      const session = createSession(
        auth.User.Id,
        auth.User.Name,
        auth.AccessToken,
        auth.User.Policy?.IsAdministrator ?? false,
      );
      return {
        token: session.token,
        user: {
          id: auth.User.Id,
          name: auth.User.Name,
          isAdmin: session.isAdmin,
          imageUrl: auth.User.PrimaryImageTag
            ? `/api/images/user/${auth.User.Id}?tag=${auth.User.PrimaryImageTag}`
            : null,
        },
      };
    } catch (err) {
      if (err instanceof EmbyHttpError && (err.status === 401 || err.status === 403)) {
        return reply.code(401).send({ error: 'INVALID_PASSWORD' });
      }
      if (err instanceof EmbyUnreachableError) {
        return reply.code(503).send({ error: 'EMBY_UNREACHABLE' });
      }
      throw err;
    }
  });

  app.post('/api/auth/logout', { preHandler: requireUser }, async (req, reply) => {
    try {
      await emby.logout(req.user.embyToken);
    } catch {
      // best effort — the app session is what matters
    }
    deleteSession(req.user.token);
    return reply.code(204).send();
  });

  // Stretch: Emby Connect. The Connect API is undocumented and may change;
  // any failure is reported as CONNECT_UNAVAILABLE and normal login still works.
  app.post<{ Body: { email?: string; password?: string } }>('/api/auth/connect', async (req, reply) => {
    if (!config.enableEmbyConnect) return reply.code(501).send({ error: 'CONNECT_DISABLED' });
    const { email, password } = req.body ?? {};
    if (!email || !password) return reply.code(400).send({ error: 'CREDENTIALS_REQUIRED' });
    try {
      const authRes = await undiciRequest('https://connect.emby.media/service/user/authenticate', {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'x-application': `${config.clientName}/${config.clientVersion}`,
        },
        body: new URLSearchParams({ nameOrEmail: email, rawpw: password }).toString(),
      });
      if (authRes.statusCode >= 400) throw new Error(`connect auth ${authRes.statusCode}`);
      const auth = (await authRes.body.json()) as {
        AccessToken: string;
        User: { Id: string };
      };

      const serversRes = await undiciRequest(
        `https://connect.emby.media/service/servers?userId=${encodeURIComponent(auth.User.Id)}`,
        {
          headers: {
            'x-application': `${config.clientName}/${config.clientVersion}`,
            'x-connect-usertoken': auth.AccessToken,
          },
        },
      );
      if (serversRes.statusCode >= 400) throw new Error(`connect servers ${serversRes.statusCode}`);
      const servers = (await serversRes.body.json()) as { SystemId: string; AccessKey: string }[];
      const snapshot = getSnapshot();
      const ours = servers.find((s) => !snapshot || s.SystemId === snapshot.serverId);
      if (!ours) return reply.code(401).send({ error: 'SERVER_NOT_LINKED' });

      const exchange = await emby
        .systemInfo() // cheap reachability check first for a clean 503
        .then(() =>
          undiciRequest(
            `${config.embyUrl}/emby/Connect/Exchange?format=json&ConnectUserId=${encodeURIComponent(auth.User.Id)}`,
            { headers: { 'x-emby-token': ours.AccessKey } },
          ),
        );
      if (exchange.statusCode >= 400) throw new Error(`connect exchange ${exchange.statusCode}`);
      const local = (await exchange.body.json()) as { LocalUserId: string; AccessToken: string };

      const users = await emby.users();
      const user = users.find((u) => u.Id === local.LocalUserId);
      const session = createSession(
        local.LocalUserId,
        user?.Name ?? email,
        local.AccessToken,
        user?.Policy?.IsAdministrator ?? false,
      );
      return {
        token: session.token,
        user: { id: local.LocalUserId, name: user?.Name ?? email, imageUrl: null, isAdmin: session.isAdmin },
      };
    } catch (err) {
      req.log.warn({ err }, 'emby connect login failed');
      return reply.code(502).send({ error: 'CONNECT_UNAVAILABLE' });
    }
  });
}
