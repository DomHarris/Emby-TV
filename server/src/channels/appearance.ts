import { materialIconNames } from './materialIconNames.js';

export const CHANNEL_COLOR_PALETTE = [
  '#6d3fc7',
  '#f0679f',
  '#fa6b3b',
  '#ffaa05',
  '#84bc34',
  '#0d8a69',
  '#2185d0',
  '#8b5a3c',
  '#5f6b7a',
  '#c74440',
] as const;

export const DEFAULT_CHANNEL_COLOR = CHANNEL_COLOR_PALETTE[0];

const materialChannelIconNames = new Set(materialIconNames);

export function isChannelColor(value: unknown): value is (typeof CHANNEL_COLOR_PALETTE)[number] {
  return typeof value === 'string' && (CHANNEL_COLOR_PALETTE as readonly string[]).includes(value.toLowerCase());
}

export function isMaterialChannelIcon(
  value: unknown,
): value is string {
  return typeof value === 'string' && materialChannelIconNames.has(value);
}
