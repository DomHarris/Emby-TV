import type { FastifyReply, FastifyRequest } from 'fastify';
import { getSession, type AppSession } from '../store/sessions.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: AppSession;
  }
}

export async function requireUser(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const header = request.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : null;
  const session = token ? getSession(token) : null;
  if (!session) {
    reply.code(401).send({ error: 'UNAUTHORIZED' });
    return reply;
  }
  request.user = session;
}
