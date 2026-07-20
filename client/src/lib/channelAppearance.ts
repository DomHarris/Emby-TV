export const channelPalette = [
  { name: 'Violet', value: '#6d3fc7' },
  { name: 'Pink', value: '#f0679f' },
  { name: 'Coral', value: '#fa6b3b' },
  { name: 'Amber', value: '#ffaa05' },
  { name: 'Green', value: '#84bc34' },
  { name: 'Teal', value: '#0d8a69' },
  { name: 'Blue', value: '#2185d0' },
  { name: 'Brown', value: '#8b5a3c' },
  { name: 'Slate', value: '#5f6b7a' },
  { name: 'Red', value: '#c74440' },
] as const;

export const defaultChannelColor = channelPalette[0].value;

export function channelMaskMotion(id: string): {
  start: number;
  end: number;
  duration: number;
} {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index++) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const unsigned = hash >>> 0;
  const start = unsigned % 360;
  const direction = unsigned & 1 ? 1 : -1;
  return {
    start,
    end: start + direction * 360,
    duration: 55 + ((unsigned >>> 9) % 41),
  };
}

export function channelIconInk(color: string): string {
  const hex = color.replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(hex)) return '#ffffff';
  const [red, green, blue] = [0, 2, 4].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));
  const luminance = (red * 299 + green * 587 + blue * 114) / 255_000;
  return luminance > 0.62 ? '#34202d' : '#ffffff';
}
