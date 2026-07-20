import { getDb } from './db.js';

export function getChannelOrder(userId: string): string[] {
  const row = getDb().prepare('SELECT channel_ids FROM channel_orders WHERE user_id = ?').get(userId) as
    | { channel_ids: string }
    | undefined;
  if (!row) return [];
  try {
    const ids = JSON.parse(row.channel_ids);
    return Array.isArray(ids) ? [...new Set(ids.filter((id): id is string => typeof id === 'string'))] : [];
  } catch {
    return [];
  }
}

export function setChannelOrder(userId: string, channelIds: string[]): void {
  getDb().prepare(`
    INSERT INTO channel_orders (user_id, channel_ids, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET channel_ids = excluded.channel_ids, updated_at = excluded.updated_at
  `).run(userId, JSON.stringify(channelIds), Date.now());
}
