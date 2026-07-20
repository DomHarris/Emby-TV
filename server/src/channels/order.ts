/**
 * Applies known IDs first, appends channels introduced after the order was
 * saved, then moves the shared pinned channel ahead of every personal order.
 */
export function applyChannelOrder<T extends { id: string }>(
  channels: T[],
  savedIds: string[],
  pinnedId: string | null = null,
): T[] {
  const byId = new Map(channels.map((channel) => [channel.id, channel]));
  const ordered: T[] = [];
  for (const id of savedIds) {
    const channel = byId.get(id);
    if (!channel) continue;
    ordered.push(channel);
    byId.delete(id);
  }
  for (const channel of channels) {
    if (byId.delete(channel.id)) ordered.push(channel);
  }

  if (pinnedId) {
    const pinnedIndex = ordered.findIndex((channel) => channel.id === pinnedId);
    if (pinnedIndex > 0) {
      const [pinned] = ordered.splice(pinnedIndex, 1);
      ordered.unshift(pinned);
    }
  }
  return ordered;
}
