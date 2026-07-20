import { emby } from '../emby/client.js';
import type { Snapshot } from '../cache/libraryCache.js';

/**
 * Movies/videos play themselves; series play the slot's advertised episode
 * when one is scheduled, otherwise the user's next episode.
 */
export async function resolvePlayableId(
  snapshot: Snapshot,
  itemId: string,
  userId: string,
  embyToken: string,
  scheduledEpisodeId: string | null,
): Promise<string | null> {
  const item = snapshot.items.get(itemId);
  if (!item) return null;
  if (item.type !== 'Series') return item.id;
  if (scheduledEpisodeId) return scheduledEpisodeId;
  try {
    const next = await emby.nextUp(item.id, userId, embyToken);
    if (next.Items?.[0]) return next.Items[0].Id;
  } catch {
    // fall through to first episode
  }
  const first = await emby.firstEpisode(item.id);
  return first?.Id ?? null;
}
