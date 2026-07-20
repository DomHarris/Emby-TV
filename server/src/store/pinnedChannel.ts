import { getAppSetting, setAppSetting } from './db.js';

const PINNED_CHANNEL_KEY = 'pinned_channel_id';

export function getPinnedChannelId(): string | null {
  return getAppSetting(PINNED_CHANNEL_KEY) || null;
}

/** A single shared setting means every new pin atomically replaces the old one. */
export function setPinnedChannelId(channelId: string | null): void {
  setAppSetting(PINNED_CHANNEL_KEY, channelId ?? '');
}
