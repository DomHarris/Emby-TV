import { api, ApiError } from '../api/client.js';
import type { SavedItem } from '../api/types.js';

export const savedStore = $state<{ items: SavedItem[]; max: number }>({ items: [], max: 5 });

export async function loadSaved(): Promise<void> {
  try {
    savedStore.items = await api<SavedItem[]>('/api/saved');
  } catch {
    // shelf just stays as-is; next load will retry
  }
}

export async function saveOccurrence(
  itemId: string,
  channelId: string,
  slotStart: string,
): Promise<{ ok: true } | { ok: false; code: string }> {
  try {
    const row = await api<SavedItem>('/api/saved', {
      method: 'POST',
      body: { itemId, channelId, slotStart },
    });
    savedStore.items = [...savedStore.items, row].sort((a, b) =>
      a.slotStart.localeCompare(b.slotStart),
    );
    return { ok: true };
  } catch (err) {
    return { ok: false, code: err instanceof ApiError ? err.code : 'UNKNOWN' };
  }
}

export async function removeSaved(id: number): Promise<void> {
  const prev = savedStore.items;
  savedStore.items = prev.filter((s) => s.id !== id);
  try {
    await api(`/api/saved/${id}`, { method: 'DELETE' });
  } catch {
    savedStore.items = prev; // roll back
  }
}

export function findSaved(itemId: string, slotStart: string): SavedItem | undefined {
  return savedStore.items.find((s) => s.item.id === itemId && s.slotStart === slotStart);
}

/** Refresh statuses around slot boundaries (upcoming -> available -> expired). */
export function savedStatus(s: SavedItem, now: number): 'upcoming' | 'available' | 'expired' {
  if (now < Date.parse(s.slotEnd)) return 'upcoming';
  if (now < Date.parse(s.availableUntil)) return 'available';
  return 'expired';
}
