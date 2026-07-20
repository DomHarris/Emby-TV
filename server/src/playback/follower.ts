import type { EmbySession } from '../emby/types.js';

const TICKS_PER_MILLISECOND = 10_000;

/** A queued programme must appear as the session's now-playing within this window. */
export const START_TIMEOUT_MS = 60_000;
/** Stopping with this little left counts as finishing the programme. */
export const END_SLOP_TICKS = 60_000 * TICKS_PER_MILLISECOND;
/** Consecutive polls a session may be absent before the channel is dropped. */
export const MAX_MISSED_POLLS = 3;

/**
 * One device session "tuned" to a channel: when the programme we queued
 * finishes, the next schedule entry is queued automatically, like linear TV.
 *
 * entryEndMs doubles as a schedule cursor. A viewer who joined live finishes
 * each slot roughly when it ends, so the cursor tracks the live schedule; a
 * viewer who played from the beginning (or paused) lags it, and each next
 * programme plays from its start instead of being joined mid-way.
 */
export interface FollowerState {
  sessionId: string;
  channelId: string;
  userId: string;
  embyToken: string;
  /** Concrete media id last commanded (movie, video, or episode). */
  mediaId: string;
  entryStartMs: number;
  entryEndMs: number;
  /** 'starting' until the queued media shows up as the session's now-playing. */
  phase: 'starting' | 'playing';
  commandedAtMs: number;
  lastPositionTicks: number;
  /** Runtime reported by the session; 0 until known (slot length then stands in). */
  runtimeTicks: number;
  missedPolls: number;
}

export type FollowerAction =
  | { kind: 'missing' } // session absent this poll — tolerate a few
  | { kind: 'wait' } // command sent, media not visible yet
  | { kind: 'track' } // playing what we queued
  | { kind: 'advance' } // programme finished — queue the next entry
  | { kind: 'drop'; reason: string };

/** Decide what to do with one follower given the session's current state. */
export function assessFollower(
  follower: FollowerState,
  session: EmbySession | undefined,
  nowMs: number,
): FollowerAction {
  if (!session) {
    return follower.missedPolls + 1 >= MAX_MISSED_POLLS
      ? { kind: 'drop', reason: 'device session went away' }
      : { kind: 'missing' };
  }
  if (session.UserId !== follower.userId) {
    return { kind: 'drop', reason: 'another profile took over the device' };
  }

  const nowPlayingId = session.NowPlayingItem?.Id;
  if (nowPlayingId === follower.mediaId) return { kind: 'track' };

  if (follower.phase === 'starting') {
    // The previous programme may linger in the session for a poll or two.
    return nowMs - follower.commandedAtMs >= START_TIMEOUT_MS
      ? { kind: 'drop', reason: 'queued programme never started' }
      : { kind: 'wait' };
  }

  if (nowPlayingId) return { kind: 'drop', reason: 'viewer started something else' };

  // Playback stopped: finished if the last seen position was at (or within a
  // minute of) the end, otherwise the viewer pressed stop deliberately.
  const slotTicks = (follower.entryEndMs - follower.entryStartMs) * TICKS_PER_MILLISECOND;
  const runtimeTicks = follower.runtimeTicks > 0 ? follower.runtimeTicks : slotTicks;
  return follower.lastPositionTicks >= Math.max(0, runtimeTicks - END_SLOP_TICKS)
    ? { kind: 'advance' }
    : { kind: 'drop', reason: 'viewer stopped mid-programme' };
}

/** Record the observed playback state while the queued media is playing. */
export function applyTrack(follower: FollowerState, session: EmbySession): void {
  follower.phase = 'playing';
  follower.missedPolls = 0;
  follower.lastPositionTicks = session.PlayState?.PositionTicks ?? follower.lastPositionTicks;
  follower.runtimeTicks = session.NowPlayingItem?.RunTimeTicks ?? follower.runtimeTicks;
}

const followers = new Map<string, FollowerState>();

export interface FollowStart {
  sessionId: string;
  channelId: string;
  userId: string;
  userToken: string;
  mediaId: string;
  entryStartMs: number;
  entryEndMs: number;
}

/** Tune a session to a channel, replacing any previous follow for it. */
export function followChannel(start: FollowStart, nowMs = Date.now()): void {
  followers.set(start.sessionId, {
    sessionId: start.sessionId,
    channelId: start.channelId,
    userId: start.userId,
    embyToken: start.userToken,
    mediaId: start.mediaId,
    entryStartMs: start.entryStartMs,
    entryEndMs: start.entryEndMs,
    phase: 'starting',
    commandedAtMs: nowMs,
    lastPositionTicks: 0,
    runtimeTicks: 0,
    missedPolls: 0,
  });
}

export function unfollowSession(sessionId: string): void {
  followers.delete(sessionId);
}

export function listFollowers(): FollowerState[] {
  return [...followers.values()];
}

export function getFollower(sessionId: string): FollowerState | undefined {
  return followers.get(sessionId);
}
