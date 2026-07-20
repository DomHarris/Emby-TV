import { hash32 } from './prng.js';

/**
 * Deterministic per-cycle episode index for a series slot on a random-episode
 * channel. Episodes must be canonically sorted (by id) before indexing so the
 * pick is stable across processes and snapshot rebuilds.
 */
export function pickEpisodeIndex(
  channelId: string,
  seriesId: string,
  cycleIndex: number,
  episodeCount: number,
): number {
  return hash32(`${channelId}:${seriesId}:${cycleIndex}`) % episodeCount;
}
