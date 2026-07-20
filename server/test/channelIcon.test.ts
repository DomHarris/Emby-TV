import { describe, expect, it } from 'vitest';
import { decodeChannelIcon, webpDimensions } from '../src/channels/icon.js';

function vp8x(width: number, height: number): Buffer {
  const data = Buffer.alloc(30);
  data.write('RIFF', 0, 'ascii');
  data.writeUInt32LE(22, 4);
  data.write('WEBP', 8, 'ascii');
  data.write('VP8X', 12, 'ascii');
  data.writeUInt32LE(10, 16);
  data.writeUIntLE(width - 1, 24, 3);
  data.writeUIntLE(height - 1, 27, 3);
  return data;
}

describe('curated channel icons', () => {
  it('accepts a 256x256 WebP data URL', () => {
    const image = vp8x(256, 256);
    expect(webpDimensions(image)).toEqual({ width: 256, height: 256 });
    expect(decodeChannelIcon(`data:image/webp;base64,${image.toString('base64')}`)).toEqual(image);
  });

  it('rejects incorrect dimensions and non-WebP data', () => {
    const wrongSize = vp8x(128, 256);
    expect(() => decodeChannelIcon(`data:image/webp;base64,${wrongSize.toString('base64')}`)).toThrow(
      '256x256',
    );
    expect(() => decodeChannelIcon('data:image/png;base64,AAAA')).toThrow('WebP');
  });

  it('distinguishes preserving and removing an icon', () => {
    expect(decodeChannelIcon(undefined)).toBeUndefined();
    expect(decodeChannelIcon(null)).toBeNull();
  });
});
