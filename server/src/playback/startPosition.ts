import type { ScheduleEntry } from '../schedule/schedule.js';

const TICKS_PER_MILLISECOND = 10_000;

/**
 * Convert the elapsed time in a live guide slot to Emby's 100 ns playback ticks.
 * The server derives this from its schedule so clients cannot choose an
 * arbitrary playback offset.
 */
export function guideStartPositionTicks(
  entry: ScheduleEntry | null,
  now: number,
  playFromBeginning: boolean,
): number | undefined {
  if (playFromBeginning || !entry) return undefined;

  const durationMs = Math.max(0, entry.endMs - entry.startMs);
  const elapsedMs = Math.max(0, Math.min(now - entry.startMs, durationMs));
  return Math.floor(elapsedMs * TICKS_PER_MILLISECOND);
}
