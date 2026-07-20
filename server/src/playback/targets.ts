import type { EmbySession } from '../emby/types.js';

/**
 * A cast target must belong to the signed-in Emby profile, not merely be a
 * session that Emby allows that profile to remote-control.
 */
export function isUserPlayTarget(
  session: EmbySession,
  userId: string,
  guideDeviceId: string,
  guideClientName: string,
): boolean {
  return (
    session.UserId === userId &&
    session.SupportsRemoteControl !== false &&
    session.DeviceId !== guideDeviceId &&
    session.Client !== guideClientName
  );
}
