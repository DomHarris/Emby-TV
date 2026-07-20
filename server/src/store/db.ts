import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from '../config.js';

let db: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (db) return db;
  const path = resolve(config.dbPath);
  mkdirSync(dirname(path), { recursive: true });
  db = new DatabaseSync(path);
  db.exec(`
    PRAGMA secure_delete = ON;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      emby_token TEXT NOT NULL,
      is_admin INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS saved_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      slot_start INTEGER NOT NULL,
      slot_end INTEGER NOT NULL,
      episode_id TEXT,
      created_at INTEGER NOT NULL,
      UNIQUE (user_id, item_id, slot_start)
    );
    CREATE INDEX IF NOT EXISTS idx_saved_user ON saved_items(user_id);
    CREATE TABLE IF NOT EXISTS curated_channels (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      item_ids TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#6d3fc7',
      icon_webp BLOB,
      material_icon TEXT,
      random_episodes INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS channel_orders (
      user_id TEXT PRIMARY KEY,
      channel_ids TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  const curatedColumns = new Set(
    (db.prepare('PRAGMA table_info(curated_channels)').all() as { name: string }[])
      .map((column) => column.name),
  );
  if (!curatedColumns.has('color')) {
    db.exec("ALTER TABLE curated_channels ADD COLUMN color TEXT NOT NULL DEFAULT '#6d3fc7'");
  }
  if (!curatedColumns.has('icon_webp')) {
    db.exec('ALTER TABLE curated_channels ADD COLUMN icon_webp BLOB');
  }
  if (!curatedColumns.has('material_icon')) {
    db.exec('ALTER TABLE curated_channels ADD COLUMN material_icon TEXT');
  }
  if (!curatedColumns.has('random_episodes')) {
    db.exec('ALTER TABLE curated_channels ADD COLUMN random_episodes INTEGER NOT NULL DEFAULT 0');
  }
  const savedColumns = new Set(
    (db.prepare('PRAGMA table_info(saved_items)').all() as { name: string }[])
      .map((column) => column.name),
  );
  if (!savedColumns.has('episode_id')) {
    db.exec('ALTER TABLE saved_items ADD COLUMN episode_id TEXT');
  }
  return db;
}

export function getPersistedDeviceId(): string {
  const d = getDb();
  const row = d.prepare(`SELECT value FROM app_meta WHERE key = 'device_id'`).get() as
    | { value: string }
    | undefined;
  if (row) return row.value;
  const id = `emby-guide-${randomUUID()}`;
  d.prepare(`INSERT INTO app_meta (key, value) VALUES ('device_id', ?)`).run(id);
  return id;
}

export function getAppSetting(key: string): string | null {
  const row = getDb().prepare(`SELECT value FROM app_meta WHERE key = ?`).get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? null;
}

export function setAppSetting(key: string, value: string): void {
  getDb()
    .prepare(`INSERT INTO app_meta (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(key, value);
}

/** Remove stale page/WAL content after migrating a formerly plaintext secret. */
export function purgeDeletedContent(): void {
  const d = getDb();
  d.exec(`
    PRAGMA wal_checkpoint(TRUNCATE);
    VACUUM;
    PRAGMA wal_checkpoint(TRUNCATE);
  `);
}
