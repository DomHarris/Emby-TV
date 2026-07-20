const WEBP_DATA_URL_PREFIX = 'data:image/webp;base64,';
const MAX_CHANNEL_ICON_BYTES = 300 * 1024;

function uint24le(data: Buffer, offset: number): number {
  return data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16);
}

export function webpDimensions(data: Buffer): { width: number; height: number } | null {
  if (
    data.length < 30 ||
    data.toString('ascii', 0, 4) !== 'RIFF' ||
    data.toString('ascii', 8, 12) !== 'WEBP'
  ) {
    return null;
  }

  const format = data.toString('ascii', 12, 16);
  if (format === 'VP8X') {
    return { width: uint24le(data, 24) + 1, height: uint24le(data, 27) + 1 };
  }
  if (format === 'VP8L' && data[20] === 0x2f) {
    return {
      width: 1 + data[21] + ((data[22] & 0x3f) << 8),
      height: 1 + (data[22] >> 6) + (data[23] << 2) + ((data[24] & 0x0f) << 10),
    };
  }
  if (
    format === 'VP8 ' &&
    data[23] === 0x9d &&
    data[24] === 0x01 &&
    data[25] === 0x2a
  ) {
    return {
      width: data.readUInt16LE(26) & 0x3fff,
      height: data.readUInt16LE(28) & 0x3fff,
    };
  }
  return null;
}

/** Undefined preserves the current icon; null removes it. */
export function decodeChannelIcon(value: unknown): Buffer | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string' || !value.startsWith(WEBP_DATA_URL_PREFIX)) {
    throw new Error('Channel icon must be a WebP data URL');
  }
  const encoded = value.slice(WEBP_DATA_URL_PREFIX.length);
  if (!encoded || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error('Channel icon has invalid base64 data');
  }
  const data = Buffer.from(encoded, 'base64');
  if (data.length > MAX_CHANNEL_ICON_BYTES) throw new Error('Channel icon is too large');
  const dimensions = webpDimensions(data);
  if (!dimensions || dimensions.width !== 256 || dimensions.height !== 256) {
    throw new Error('Channel icon must be a 256x256 WebP');
  }
  return data;
}
