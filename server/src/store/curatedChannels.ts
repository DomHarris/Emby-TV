import { randomUUID } from 'node:crypto';
import { getDb } from './db.js';

export interface CuratedChannelRecord {
  id: string;
  name: string;
  itemIds: string[];
  color: string;
  iconUrl: string | null;
  materialIcon: string | null;
  randomEpisodes: boolean;
}

type Row = {
  id: string;
  name: string;
  item_ids: string;
  color: string;
  has_icon: number;
  material_icon: string | null;
  random_episodes: number;
  updated_at: number;
};

const SELECT_FIELDS =
  'id, name, item_ids, color, icon_webp IS NOT NULL AS has_icon, material_icon, random_episodes, updated_at';

function fromRow(row: Row): CuratedChannelRecord {
  return {
    id: row.id,
    name: row.name,
    itemIds: JSON.parse(row.item_ids) as string[],
    color: row.color,
    iconUrl: row.has_icon ? `/api/images/channel/${row.id}?v=${row.updated_at}` : null,
    materialIcon: row.material_icon,
    randomEpisodes: !!row.random_episodes,
  };
}

export function listCuratedChannels(): CuratedChannelRecord[] {
  return (getDb().prepare(`SELECT ${SELECT_FIELDS} FROM curated_channels ORDER BY created_at`).all() as Row[])
    .map(fromRow);
}

export function getCuratedChannel(id: string): CuratedChannelRecord | null {
  const row = getDb().prepare(`SELECT ${SELECT_FIELDS} FROM curated_channels WHERE id = ?`).get(id) as
    | Row
    | undefined;
  return row ? fromRow(row) : null;
}

export function getCuratedChannelIcon(id: string): Buffer | null {
  const row = getDb().prepare('SELECT icon_webp FROM curated_channels WHERE id = ?').get(id) as
    | { icon_webp: Uint8Array | null }
    | undefined;
  return row?.icon_webp ? Buffer.from(row.icon_webp) : null;
}

export function createCuratedChannel(
  name: string,
  itemIds: string[],
  color: string,
  icon: Buffer | null,
  materialIcon: string | null,
  randomEpisodes: boolean,
): CuratedChannelRecord {
  const record = { id: `curated-${randomUUID()}`, name, itemIds, color };
  const now = Date.now();
  getDb().prepare(`
    INSERT INTO curated_channels
      (id, name, item_ids, color, icon_webp, material_icon, random_episodes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    record.id, record.name, JSON.stringify(record.itemIds), color, icon, materialIcon,
    randomEpisodes ? 1 : 0, now, now,
  );
  return {
    ...record,
    iconUrl: icon ? `/api/images/channel/${record.id}?v=${now}` : null,
    materialIcon,
    randomEpisodes,
  };
}

export function updateCuratedChannel(
  id: string,
  name: string,
  itemIds: string[],
  color: string,
  icon: Buffer | null | undefined,
  materialIcon: string | null,
  randomEpisodes: boolean,
): CuratedChannelRecord | null {
  const now = Date.now();
  const result = icon === undefined
    ? getDb().prepare(`
        UPDATE curated_channels
        SET name = ?, item_ids = ?, color = ?, material_icon = ?, random_episodes = ?, updated_at = ?
        WHERE id = ?
      `).run(name, JSON.stringify(itemIds), color, materialIcon, randomEpisodes ? 1 : 0, now, id)
    : getDb().prepare(`
        UPDATE curated_channels
        SET name = ?, item_ids = ?, color = ?, icon_webp = ?, material_icon = ?, random_episodes = ?,
            updated_at = ?
        WHERE id = ?
      `).run(name, JSON.stringify(itemIds), color, icon, materialIcon, randomEpisodes ? 1 : 0, now, id);
  return result.changes ? getCuratedChannel(id) : null;
}

export function deleteCuratedChannel(id: string): boolean {
  return getDb().prepare('DELETE FROM curated_channels WHERE id = ?').run(id).changes > 0;
}
