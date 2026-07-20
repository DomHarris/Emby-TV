import { describe, expect, it } from 'vitest';
import { pickEpisodeIndex } from '../src/schedule/episodePick.js';

describe('pickEpisodeIndex', () => {
  it('is stable for the same inputs', () => {
    expect(pickEpisodeIndex('ch1', 'series1', 42, 100)).toBe(
      pickEpisodeIndex('ch1', 'series1', 42, 100),
    );
  });

  it('always returns an index within bounds', () => {
    for (const count of [1, 2, 7, 100, 731]) {
      for (let n = -20; n < 20; n++) {
        const idx = pickEpisodeIndex('ch', 'series', n, count);
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(count);
      }
    }
  });

  it('varies across cycles and channels', () => {
    const acrossCycles = new Set(
      Array.from({ length: 50 }, (_, n) => pickEpisodeIndex('ch1', 'series1', n, 500)),
    );
    expect(acrossCycles.size).toBeGreaterThan(30);
    const acrossChannels = new Set(
      Array.from({ length: 50 }, (_, i) => pickEpisodeIndex(`ch${i}`, 'series1', 0, 500)),
    );
    expect(acrossChannels.size).toBeGreaterThan(30);
  });
});
