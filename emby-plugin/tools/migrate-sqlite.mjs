// One-off migration: Node server SQLite → plugin JSON store.
//
// Reads curated channels, per-user channel orders, and the pinned channel from
// the live guide.db and writes channels.json / userprefs.json / {id}.webp into
// the plugin's data folder (Emby's /config/data/emby-guide on the host).
// Saved items are deliberately not migrated (24h ephemeral catch-up rows).
//
// Usage: node migrate-sqlite.mjs <guide.db path> <plugin data folder>

import { DatabaseSync } from 'node:sqlite';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const [dbPath, outDir] = process.argv.slice(2);
if (!dbPath || !outDir) {
  console.error('usage: node migrate-sqlite.mjs <guide.db> <plugin data dir>');
  process.exit(1);
}

const db = new DatabaseSync(dbPath, { readOnly: true });
mkdirSync(outDir, { recursive: true });

const channels = db.prepare(
  'SELECT id, name, item_ids, color, icon_webp, material_icon, random_episodes, created_at, updated_at ' +
  'FROM curated_channels ORDER BY created_at',
).all();

const records = [];
for (const ch of channels) {
  const hasIcon = ch.icon_webp != null && ch.icon_webp.length > 0;
  if (hasIcon) writeFileSync(join(outDir, `${ch.id}.webp`), ch.icon_webp);
  records.push({
    Id: ch.id, // preserved verbatim — schedule seeds depend on it
    Name: ch.name,
    ItemIds: JSON.parse(ch.item_ids),
    Color: ch.color,
    MaterialIcon: ch.material_icon ?? null,
    RandomEpisodes: ch.random_episodes === 1,
    HasIcon: hasIcon,
    CreatedAt: ch.created_at,
    UpdatedAt: ch.updated_at,
  });
}
writeFileSync(join(outDir, 'channels.json'), JSON.stringify({ Channels: records }, null, 2));

const orders = db.prepare('SELECT user_id, channel_ids FROM channel_orders').all();
const channelOrders = {};
for (const row of orders) channelOrders[row.user_id] = JSON.parse(row.channel_ids);
const pinned = db.prepare("SELECT value FROM app_meta WHERE key = 'pinned_channel_id'").get();
writeFileSync(join(outDir, 'userprefs.json'), JSON.stringify({
  ChannelOrders: channelOrders,
  PinnedChannelId: pinned?.value ?? '',
}, null, 2));

console.log(`migrated ${records.length} channels (${records.filter((r) => r.HasIcon).length} icons), ` +
  `${orders.length} user orders, pinned=${pinned?.value ?? 'none'} → ${outDir}`);
