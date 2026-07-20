import { config } from '../config.js';
import { emby, EmbyHttpError, EmbyUnreachableError } from '../emby/client.js';
import type { EmbySession } from '../emby/types.js';
import { getSnapshot } from '../cache/libraryCache.js';
import { guideStartPositionTicks } from './startPosition.js';
import { resolvePlayableId } from './resolve.js';
import {
  applyTrack,
  assessFollower,
  getFollower,
  listFollowers,
  unfollowSession,
  type FollowerState,
} from './follower.js';

export const POLL_MS = 5_000;

function drop(follower: FollowerState, reason: string): void {
  // Never remove a follow that replaced this one while we were mid-await.
  if (getFollower(follower.sessionId) !== follower) return;
  unfollowSession(follower.sessionId);
  console.log(`[follow] ${follower.channelId} on session ${follower.sessionId}: ${reason}`);
}

async function playCommand(
  sessionId: string,
  itemId: string,
  token: string,
  startPositionTicks: number | undefined,
): Promise<void> {
  try {
    await emby.play(sessionId, itemId, token, startPositionTicks);
  } catch (err) {
    // Some clients only accept commands from admin — retry with the API key.
    if (err instanceof EmbyHttpError && (err.status === 401 || err.status === 403)) {
      await emby.play(sessionId, itemId, config.embyApiKey, startPositionTicks);
      return;
    }
    throw err;
  }
}

async function advanceFollower(follower: FollowerState, nowMs: number): Promise<void> {
  const snapshot = getSnapshot();
  if (!snapshot) return; // cache rebuilding — try again next poll
  const schedule = snapshot.schedules.get(follower.channelId);
  if (!schedule) return drop(follower, 'channel no longer exists');

  const cursorMs = follower.entryEndMs;
  const entry = schedule.entryAt(cursorMs);
  if (!entry) return drop(follower, 'channel schedule is empty');

  let mediaId: string | null;
  try {
    mediaId = await resolvePlayableId(
      snapshot,
      entry.itemId,
      follower.userId,
      follower.embyToken,
      entry.episodeId ?? null,
    );
  } catch (err) {
    if (err instanceof EmbyUnreachableError) return;
    mediaId = null;
  }
  if (!mediaId) return drop(follower, 'next programme has no playable media');

  try {
    await playCommand(
      follower.sessionId,
      mediaId,
      follower.embyToken,
      guideStartPositionTicks(entry, cursorMs, false),
    );
  } catch (err) {
    if (err instanceof EmbyUnreachableError) return;
    return drop(
      follower,
      err instanceof EmbyHttpError && err.status === 404
        ? 'device session ended'
        : 'play command failed',
    );
  }

  follower.mediaId = mediaId;
  follower.entryStartMs = entry.startMs;
  follower.entryEndMs = entry.endMs;
  follower.phase = 'starting';
  follower.commandedAtMs = nowMs;
  follower.lastPositionTicks = 0;
  follower.runtimeTicks = 0;
  follower.missedPolls = 0;
}

let polling = false;

async function tick(): Promise<void> {
  const followers = listFollowers();
  if (polling || followers.length === 0) return;
  polling = true;
  try {
    let sessions: EmbySession[];
    try {
      sessions = await emby.sessions();
    } catch {
      return; // transient — keep followers and try again next poll
    }
    const byId = new Map(sessions.map((s) => [s.Id, s]));
    const now = Date.now();
    for (const follower of followers) {
      // A play request during this poll may have re-tuned the session.
      if (getFollower(follower.sessionId) !== follower) continue;
      const session = byId.get(follower.sessionId);
      const action = assessFollower(follower, session, now);
      if (action.kind === 'missing') follower.missedPolls += 1;
      else if (action.kind === 'wait') follower.missedPolls = 0;
      else if (action.kind === 'track') applyTrack(follower, session!);
      else if (action.kind === 'advance') await advanceFollower(follower, now);
      else drop(follower, action.reason);
    }
  } finally {
    polling = false;
  }
}

let loopStarted = false;

export function startFollowerLoop(): void {
  if (loopStarted) return;
  loopStarted = true;
  setInterval(() => void tick(), POLL_MS).unref();
}
