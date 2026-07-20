import { describe, expect, it } from 'vitest';
import {
  applyTrack,
  assessFollower,
  END_SLOP_TICKS,
  MAX_MISSED_POLLS,
  START_TIMEOUT_MS,
  type FollowerState,
} from '../src/playback/follower.js';
import type { EmbySession } from '../src/emby/types.js';

const TICKS_PER_MS = 10_000;
const SLOT_START = 1_000_000;
const SLOT_END = 2_800_000; // 30-minute slot

function makeFollower(overrides: Partial<FollowerState> = {}): FollowerState {
  return {
    sessionId: 'session-1',
    channelId: 'movies',
    userId: 'cat',
    embyToken: 'token',
    mediaId: 'episode-1',
    entryStartMs: SLOT_START,
    entryEndMs: SLOT_END,
    phase: 'playing',
    commandedAtMs: SLOT_START,
    lastPositionTicks: 0,
    runtimeTicks: (SLOT_END - SLOT_START) * TICKS_PER_MS,
    missedPolls: 0,
    ...overrides,
  };
}

function makeSession(overrides: Partial<EmbySession> = {}): EmbySession {
  return {
    Id: 'session-1',
    DeviceId: 'living-room',
    DeviceName: 'Apple TV',
    Client: 'Emby for Apple TV',
    UserId: 'cat',
    ...overrides,
  };
}

const playingSession = (id: string, positionTicks: number) =>
  makeSession({
    NowPlayingItem: { Id: id, RunTimeTicks: (SLOT_END - SLOT_START) * TICKS_PER_MS },
    PlayState: { PositionTicks: positionTicks },
  });

describe('channel follower decisions', () => {
  it('waits while a queued programme spins up, then tracks it', () => {
    const f = makeFollower({ phase: 'starting', commandedAtMs: 0 });
    expect(assessFollower(f, makeSession(), 5_000).kind).toBe('wait');
    expect(assessFollower(f, playingSession('episode-1', 0), 10_000).kind).toBe('track');
  });

  it('tolerates the previous programme lingering while starting', () => {
    const f = makeFollower({ phase: 'starting', commandedAtMs: 0 });
    expect(assessFollower(f, playingSession('previous-item', 0), 5_000).kind).toBe('wait');
  });

  it('drops when the queued programme never starts', () => {
    const f = makeFollower({ phase: 'starting', commandedAtMs: 0 });
    const action = assessFollower(f, makeSession(), START_TIMEOUT_MS);
    expect(action).toEqual({ kind: 'drop', reason: 'queued programme never started' });
  });

  it('advances when playback stopped at the end of the programme', () => {
    const f = makeFollower();
    applyTrack(f, playingSession('episode-1', f.runtimeTicks - END_SLOP_TICKS / 2));
    expect(assessFollower(f, makeSession(), SLOT_END).kind).toBe('advance');
  });

  it('stops following when the viewer stops mid-programme', () => {
    const f = makeFollower();
    applyTrack(f, playingSession('episode-1', Math.floor(f.runtimeTicks / 2)));
    const action = assessFollower(f, makeSession(), SLOT_END);
    expect(action).toEqual({ kind: 'drop', reason: 'viewer stopped mid-programme' });
  });

  it('falls back to the slot length when the session never reported a runtime', () => {
    const f = makeFollower({ runtimeTicks: 0 });
    f.lastPositionTicks = (SLOT_END - SLOT_START) * TICKS_PER_MS - END_SLOP_TICKS / 2;
    expect(assessFollower(f, makeSession(), SLOT_END).kind).toBe('advance');
  });

  it('stops following when the viewer starts something else', () => {
    const f = makeFollower();
    const action = assessFollower(f, playingSession('some-movie', 0), SLOT_END);
    expect(action).toEqual({ kind: 'drop', reason: 'viewer started something else' });
  });

  it('stops following when another profile takes over the device', () => {
    const f = makeFollower();
    const action = assessFollower(f, makeSession({ UserId: 'dom' }), SLOT_END);
    expect(action).toEqual({ kind: 'drop', reason: 'another profile took over the device' });
  });

  it('tolerates a briefly absent session but drops a vanished one', () => {
    const f = makeFollower();
    expect(assessFollower(f, undefined, SLOT_END).kind).toBe('missing');
    f.missedPolls = MAX_MISSED_POLLS - 1;
    expect(assessFollower(f, undefined, SLOT_END).kind).toBe('drop');
  });

  it('records position and runtime while tracking', () => {
    const f = makeFollower({ phase: 'starting', runtimeTicks: 0, missedPolls: 2 });
    applyTrack(f, playingSession('episode-1', 123));
    expect(f.phase).toBe('playing');
    expect(f.missedPolls).toBe(0);
    expect(f.lastPositionTicks).toBe(123);
    expect(f.runtimeTicks).toBe((SLOT_END - SLOT_START) * TICKS_PER_MS);
  });
});
