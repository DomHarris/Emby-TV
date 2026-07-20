import { describe, expect, it } from 'vitest';
import { guideStartPositionTicks } from '../src/playback/startPosition.js';

const entry = {
  itemId: 'programme-1',
  startMs: 1_000_000,
  endMs: 2_800_000,
};

describe('guide playback start position', () => {
  it('preserves beginning playback when the option is checked', () => {
    expect(guideStartPositionTicks(entry, 1_900_000, true)).toBeUndefined();
  });

  it('converts elapsed guide time to Emby ticks when unchecked', () => {
    expect(guideStartPositionTicks(entry, 1_900_000, false)).toBe(9_000_000_000);
  });

  it('does not create an offset without a live guide entry', () => {
    expect(guideStartPositionTicks(null, 1_900_000, false)).toBeUndefined();
  });

  it('clamps offsets to the guide slot', () => {
    expect(guideStartPositionTicks(entry, 900_000, false)).toBe(0);
    expect(guideStartPositionTicks(entry, 3_000_000, false)).toBe(18_000_000_000);
  });
});
