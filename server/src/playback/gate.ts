import type { Snapshot } from '../cache/libraryCache.js';
import type { ScheduleEntry } from '../schedule/schedule.js';
import { getForUser, statusOf } from '../store/savedItems.js';

export interface GateResult {
  ok: boolean;
  /** Live entry when playing from an explicit channel context (drives resume offset). */
  liveEntry: ScheduleEntry | null;
  /** Episode advertised for the slot being played (random-episode channels). */
  scheduledEpisodeId: string | null;
}

export const DENIED: GateResult = { ok: false, liveEntry: null, scheduledEpisodeId: null };

/** Whether the item may be played right now by this user, plus slot context. */
export function playGate(
  snapshot: Snapshot,
  userId: string,
  itemId: string,
  channelId: string | undefined,
  savedId: number | undefined,
  now: number,
): GateResult {
  if (savedId !== undefined) {
    const row = getForUser(userId, savedId, now);
    if (!row || row.itemId !== itemId || statusOf(row, now) !== 'available') return DENIED;
    return { ok: true, liveEntry: null, scheduledEpisodeId: row.episodeId };
  }
  if (channelId) {
    const entry = snapshot.schedules.get(channelId)?.entryAt(now);
    if (entry?.itemId !== itemId) return DENIED;
    return { ok: true, liveEntry: entry, scheduledEpisodeId: entry.episodeId ?? null };
  }
  // No channel context: playable if airing on any channel right now. The
  // entry is not used for the resume offset here (matches prior behavior),
  // but its episode pick still applies.
  for (const ch of snapshot.channels) {
    if (!ch.itemIds.includes(itemId)) continue;
    const entry = snapshot.schedules.get(ch.id)?.entryAt(now);
    if (entry?.itemId === itemId) {
      return { ok: true, liveEntry: null, scheduledEpisodeId: entry.episodeId ?? null };
    }
  }
  return DENIED;
}
