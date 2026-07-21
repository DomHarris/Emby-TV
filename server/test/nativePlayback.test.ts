import { describe, expect, it } from 'vitest';
import { playGate } from '../src/playback/gate.js';
import { pickMediaSource, buildStreamUrl } from '../src/playback/streamUrl.js';
import type { Snapshot } from '../src/cache/libraryCache.js';
import type { ScheduleEntry } from '../src/schedule/schedule.js';
import type { EmbyMediaSource } from '../src/emby/types.js';

const NOW = 1_000_000;

function snapshotWith(entries: Record<string, ScheduleEntry | null>): Snapshot {
  const schedules = new Map(
    Object.entries(entries).map(([channelId, entry]) => [
      channelId,
      { entryAt: () => entry },
    ]),
  );
  const channels = Object.keys(entries).map((id) => ({
    id,
    itemIds: entries[id] ? [entries[id].itemId] : [],
  }));
  return { schedules, channels } as unknown as Snapshot;
}

describe('playGate (shared by /api/play and /api/playback/native)', () => {
  const airing: ScheduleEntry = { itemId: 'movie-1', startMs: NOW - 60_000, endMs: NOW + 60_000 };

  it('allows the item airing right now on the requested channel, with slot context', () => {
    const gate = playGate(snapshotWith({ ch1: airing }), 'user', 'movie-1', 'ch1', undefined, NOW);
    expect(gate.ok).toBe(true);
    expect(gate.liveEntry).toEqual(airing);
  });

  it('denies an item that is not in the requested channel slot', () => {
    const gate = playGate(snapshotWith({ ch1: airing }), 'user', 'movie-2', 'ch1', undefined, NOW);
    expect(gate.ok).toBe(false);
  });

  it('without channel context, allows an item airing on any channel but with no resume offset', () => {
    const gate = playGate(snapshotWith({ ch1: airing }), 'user', 'movie-1', undefined, undefined, NOW);
    expect(gate.ok).toBe(true);
    expect(gate.liveEntry).toBeNull();
  });

  it('surfaces the scheduled episode pick for random-episode channels', () => {
    const entry: ScheduleEntry = { ...airing, itemId: 'series-1', episodeId: 'ep-9' };
    const gate = playGate(snapshotWith({ ch1: entry }), 'user', 'series-1', 'ch1', undefined, NOW);
    expect(gate.scheduledEpisodeId).toBe('ep-9');
  });
});

describe('media source selection', () => {
  const direct: EmbyMediaSource = { Id: 'a', Container: 'mp4', SupportsDirectPlay: true };
  const remux: EmbyMediaSource = { Id: 'b', Container: 'mkv,mp4', SupportsDirectStream: true };
  const transcode: EmbyMediaSource = {
    Id: 'c',
    SupportsTranscoding: true,
    TranscodingUrl: '/videos/42/master.m3u8?api_key=tok',
  };

  it('prefers direct play, then direct stream, then transcode', () => {
    expect(pickMediaSource([transcode, remux, direct])?.Id).toBe('a');
    expect(pickMediaSource([transcode, remux])?.Id).toBe('b');
    expect(pickMediaSource([transcode])?.Id).toBe('c');
    expect(pickMediaSource([])).toBeNull();
  });

  it('builds a static stream URL for direct sources with the user token', () => {
    const url = buildStreamUrl('http://emby:8096', 'item-1', remux, 'ps-1', 'dev-1', 'tok');
    expect(url).toBe(
      'http://emby:8096/emby/Videos/item-1/stream.mkv?MediaSourceId=b&Static=true&PlaySessionId=ps-1&DeviceId=dev-1&api_key=tok',
    );
  });

  it('resolves relative transcoding URLs against the public Emby base', () => {
    expect(buildStreamUrl('http://emby:8096', 'item-1', transcode, 'ps', 'dev', 'tok')).toBe(
      'http://emby:8096/emby/videos/42/master.m3u8?api_key=tok',
    );
    const prefixed: EmbyMediaSource = {
      Id: 'd',
      SupportsTranscoding: true,
      TranscodingUrl: '/emby/videos/42/master.m3u8?x=1',
    };
    expect(buildStreamUrl('http://emby:8096', 'item-1', prefixed, 'ps', 'dev', 'tok')).toBe(
      'http://emby:8096/emby/videos/42/master.m3u8?x=1',
    );
  });

  it('returns null when a source offers no playable URL', () => {
    expect(buildStreamUrl('http://emby:8096', 'i', { Id: 'x' }, 'ps', 'dev', 'tok')).toBeNull();
  });
});
