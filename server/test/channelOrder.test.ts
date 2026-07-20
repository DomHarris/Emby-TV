import { describe, expect, it } from 'vitest';
import { applyChannelOrder } from '../src/channels/order.js';

describe('applyChannelOrder', () => {
  it('uses the saved order, drops removed IDs, and appends new channels', () => {
    const channels = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(applyChannelOrder(channels, ['c', 'removed', 'a']).map((channel) => channel.id)).toEqual([
      'c',
      'a',
      'b',
    ]);
  });

  it('moves the shared pin ahead of a personal order', () => {
    const channels = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(applyChannelOrder(channels, ['c', 'a', 'b'], 'b').map((channel) => channel.id)).toEqual([
      'b',
      'c',
      'a',
    ]);
  });

  it('ignores a pin for a channel that no longer exists', () => {
    const channels = [{ id: 'a' }, { id: 'b' }];
    expect(applyChannelOrder(channels, ['b', 'a'], 'removed').map((channel) => channel.id)).toEqual([
      'b',
      'a',
    ]);
  });
});
