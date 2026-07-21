import type { EmbyMediaSource } from '../emby/types.js';

/**
 * Prefer sources AVPlayer can consume without server work: direct play, then
 * container remux (direct stream), then an HLS transcode.
 */
export function pickMediaSource(sources: EmbyMediaSource[]): EmbyMediaSource | null {
  return (
    sources.find((s) => s.SupportsDirectPlay) ??
    sources.find((s) => s.SupportsDirectStream) ??
    sources.find((s) => s.SupportsTranscoding && s.TranscodingUrl) ??
    null
  );
}

/**
 * Absolute stream URL for the chosen source. Direct play/stream hits the
 * static video endpoint; transcodes use the URL Emby minted in PlaybackInfo.
 */
export function buildStreamUrl(
  baseUrl: string,
  itemId: string,
  source: EmbyMediaSource,
  playSessionId: string,
  deviceId: string,
  token: string,
): string | null {
  if (source.SupportsDirectPlay || source.SupportsDirectStream) {
    const container = source.Container?.split(',')[0] ?? 'mp4';
    const params = new URLSearchParams({
      MediaSourceId: source.Id,
      Static: 'true',
      PlaySessionId: playSessionId,
      DeviceId: deviceId,
      api_key: token,
    });
    return `${baseUrl}/emby/Videos/${itemId}/stream.${container}?${params.toString()}`;
  }
  if (source.TranscodingUrl) {
    // Emby returns a server-relative transcoding URL; older builds omit the
    // /emby prefix.
    const path = source.TranscodingUrl.startsWith('/emby/')
      ? source.TranscodingUrl
      : `/emby${source.TranscodingUrl.startsWith('/') ? '' : '/'}${source.TranscodingUrl}`;
    return `${baseUrl}${path}`;
  }
  return null;
}
