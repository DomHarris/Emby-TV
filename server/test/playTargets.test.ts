import { describe, expect, it } from 'vitest';
import { isUserPlayTarget } from '../src/playback/targets.js';
import type { EmbySession } from '../src/emby/types.js';

const base: EmbySession = {
  Id: 'session-1',
  DeviceId: 'living-room',
  DeviceName: 'Apple TV',
  Client: 'Emby for Apple TV',
  UserId: 'cat',
  UserName: 'cat',
  SupportsRemoteControl: true,
};

describe('user playback targets', () => {
  it('includes a controllable device owned by the signed-in user', () => {
    expect(isUserPlayTarget(base, 'cat', 'guide-device', 'Emby Guide')).toBe(true);
  });

  it("does not expose another user's device even if it is controllable", () => {
    expect(isUserPlayTarget({ ...base, UserId: 'dom', UserName: 'dom' }, 'cat', 'guide-device', 'Emby Guide')).toBe(false);
  });

  it('excludes the guide server and non-controllable sessions', () => {
    expect(isUserPlayTarget({ ...base, DeviceId: 'guide-device' }, 'cat', 'guide-device', 'Emby Guide')).toBe(false);
    expect(isUserPlayTarget({ ...base, SupportsRemoteControl: false }, 'cat', 'guide-device', 'Emby Guide')).toBe(false);
  });
});
