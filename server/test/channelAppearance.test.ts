import { describe, expect, it } from 'vitest';
import { isMaterialChannelIcon } from '../src/channels/appearance.js';

describe('Material channel icon catalogue', () => {
  it('accepts icons across the full Google catalogue', () => {
    expect(isMaterialChannelIcon('account_circle')).toBe(true);
    expect(isMaterialChannelIcon('movie')).toBe(true);
    expect(isMaterialChannelIcon('zoom_in_map')).toBe(true);
  });

  it('rejects values outside the generated catalogue', () => {
    expect(isMaterialChannelIcon('not_a_real_material_symbol')).toBe(false);
    expect(isMaterialChannelIcon('<script>')).toBe(false);
    expect(isMaterialChannelIcon(null)).toBe(false);
  });
});
