import { getDb } from './db.js';
import { config } from '../config.js';

export const CATCHUP_MS = 24 * 60 * 60 * 1000;

export interface SavedRow {
  id: number;
  userId: string;
  itemId: string;
  channelId: string;
  slotStart: number;
  slotEnd: number;
  /** Episode advertised for the slot (random-episode channels only). */
  episodeId: string | null;
}

export type SavedStatus = 'upcoming' | 'available';

export function statusOf(row: SavedRow, now: number): SavedStatus {
  return now < row.slotEnd ? 'upcoming' : 'available';
}

function mapRow(r: Record<string, unknown>): SavedRow {
  return {
    id: r.id as number,
    userId: r.user_id as string,
    itemId: r.item_id as string,
    channelId: r.channel_id as string,
    slotStart: r.slot_start as number,
    slotEnd: r.slot_end as number,
    episodeId: (r.episode_id as string | null) ?? null,
  };
}

export function cleanupExpired(now: number): void {
  getDb().prepare(`DELETE FROM saved_items WHERE slot_end + ? <= ?`).run(CATCHUP_MS, now);
}

export function listForUser(userId: string, now: number): SavedRow[] {
  cleanupExpired(now);
  const rows = getDb()
    .prepare(`SELECT * FROM saved_items WHERE user_id = ? ORDER BY slot_start ASC`)
    .all(userId) as Record<string, unknown>[];
  return rows.map(mapRow);
}

export function getForUser(userId: string, savedId: number, now: number): SavedRow | null {
  cleanupExpired(now);
  const row = getDb()
    .prepare(`SELECT * FROM saved_items WHERE id = ? AND user_id = ?`)
    .get(savedId, userId) as Record<string, unknown> | undefined;
  return row ? mapRow(row) : null;
}

export type SaveResult =
  | { ok: true; row: SavedRow }
  | { ok: false; error: 'LIMIT_REACHED' | 'ALREADY_SAVED' };

export function saveItem(
  userId: string,
  itemId: string,
  channelId: string,
  slotStart: number,
  slotEnd: number,
  now: number,
  episodeId: string | null,
): SaveResult {
  const db = getDb();
  db.exec('BEGIN');
  try {
    cleanupExpired(now);
    const dup = db
      .prepare(`SELECT id FROM saved_items WHERE user_id = ? AND item_id = ? AND slot_start = ?`)
      .get(userId, itemId, slotStart);
    if (dup) {
      db.exec('ROLLBACK');
      return { ok: false, error: 'ALREADY_SAVED' };
    }
    const { n } = db
      .prepare(`SELECT COUNT(*) AS n FROM saved_items WHERE user_id = ?`)
      .get(userId) as { n: number };
    if (n >= config.savedMaxPerUser) {
      db.exec('ROLLBACK');
      return { ok: false, error: 'LIMIT_REACHED' };
    }
    const res = db
      .prepare(
        `INSERT INTO saved_items
           (user_id, item_id, channel_id, slot_start, slot_end, created_at, episode_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(userId, itemId, channelId, slotStart, slotEnd, now, episodeId);
    db.exec('COMMIT');
    return {
      ok: true,
      row: {
        id: Number(res.lastInsertRowid),
        userId,
        itemId,
        channelId,
        slotStart,
        slotEnd,
        episodeId,
      },
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function removeForUser(userId: string, savedId: number): boolean {
  const res = getDb()
    .prepare(`DELETE FROM saved_items WHERE id = ? AND user_id = ?`)
    .run(savedId, userId);
  return res.changes > 0;
}
