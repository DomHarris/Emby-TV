import { randomUUID } from 'node:crypto';
import { getDb } from './db.js';

export interface AppSession {
  token: string;
  userId: string;
  userName: string;
  embyToken: string;
  isAdmin: boolean;
}

export function createSession(userId: string, userName: string, embyToken: string, isAdmin: boolean): AppSession {
  const token = randomUUID();
  getDb()
    .prepare(
      `INSERT INTO sessions (token, user_id, user_name, emby_token, is_admin, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(token, userId, userName, embyToken, isAdmin ? 1 : 0, Date.now());
  return { token, userId, userName, embyToken, isAdmin };
}

export function getSession(token: string): AppSession | null {
  const row = getDb()
    .prepare(`SELECT token, user_id, user_name, emby_token, is_admin FROM sessions WHERE token = ?`)
    .get(token) as
    | { token: string; user_id: string; user_name: string; emby_token: string; is_admin: number }
    | undefined;
  if (!row) return null;
  return {
    token: row.token,
    userId: row.user_id,
    userName: row.user_name,
    embyToken: row.emby_token,
    isAdmin: row.is_admin === 1,
  };
}

export function deleteSession(token: string): void {
  getDb().prepare(`DELETE FROM sessions WHERE token = ?`).run(token);
}
