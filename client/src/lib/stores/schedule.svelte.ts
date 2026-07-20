import { SvelteMap } from 'svelte/reactivity';
import { api } from '../api/client.js';
import type { GuideEntry, GuideResponse } from '../api/types.js';
import { BUCKET_MS, bucketRange, bucketsForRange } from '../time.js';

export interface Occurrence {
  key: string;
  item: GuideEntry['item'];
  episode?: GuideEntry['episode'];
  startMs: number;
  endMs: number;
}

interface Bucket {
  status: 'loading' | 'loaded' | 'error';
  byChannel: Map<string, Occurrence[]>;
}

export const buckets = new SvelteMap<number, Bucket>();

export function resetSchedule(): void {
  buckets.clear();
}

async function fetchBucket(idx: number): Promise<void> {
  buckets.set(idx, { status: 'loading', byChannel: new Map() });
  const { from, to } = bucketRange(idx);
  try {
    const res = await api<GuideResponse>(
      `/api/guide?from=${new Date(from).toISOString()}&to=${new Date(to).toISOString()}`,
    );
    const byChannel = new Map<string, Occurrence[]>();
    for (const ch of res.channels) {
      byChannel.set(
        ch.channelId,
        ch.entries.map((e) => {
          const startMs = Date.parse(e.start);
          return {
            key: `${ch.channelId}:${startMs}`,
            item: e.item,
            episode: e.episode,
            startMs,
            endMs: Date.parse(e.end),
          };
        }),
      );
    }
    buckets.set(idx, { status: 'loaded', byChannel });
  } catch {
    buckets.set(idx, { status: 'error', byChannel: new Map() });
    // Retry once after a delay; scrolling will also re-trigger via ensureRange.
    setTimeout(() => {
      if (buckets.get(idx)?.status === 'error') buckets.delete(idx);
    }, 8_000);
  }
}

export function ensureRange(fromMs: number, toMs: number): void {
  for (const idx of bucketsForRange(fromMs, toMs)) {
    if (!buckets.has(idx)) void fetchBucket(idx);
  }
}

/** Merged, deduped entries for one channel overlapping [fromMs, toMs). */
export function entriesFor(channelId: string, fromMs: number, toMs: number): Occurrence[] {
  const seen = new Set<string>();
  const out: Occurrence[] = [];
  for (const idx of bucketsForRange(fromMs, toMs)) {
    const bucket = buckets.get(idx);
    if (bucket?.status !== 'loaded') continue;
    for (const occ of bucket.byChannel.get(channelId) ?? []) {
      if (occ.endMs <= fromMs || occ.startMs >= toMs || seen.has(occ.key)) continue;
      seen.add(occ.key);
      out.push(occ);
    }
  }
  return out.sort((a, b) => a.startMs - b.startMs);
}

/** True if any bucket overlapping the range is still loading. */
export function rangeLoading(fromMs: number, toMs: number): boolean {
  return bucketsForRange(fromMs, toMs).some((idx) => buckets.get(idx)?.status !== 'loaded');
}

export { BUCKET_MS };
