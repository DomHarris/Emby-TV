/**
 * Procedural M3-expressive shape set. Each shape is a wavy polar profile
 * sampled into a CSS `polygon()` string. Every shape uses the same sample
 * count, so `transition: clip-path` morphs smoothly between any two of
 * them (the M3 "shape morph" trick — hover morphs a cookie into a circle).
 */

const SAMPLES = 120;

interface ShapeDef {
  name: string;
  lobes: number;
  amp: number;
  phase?: number;
}

/** The house shape set, in dealing order around the hex grid. Gentle waves —
 *  these hold faces and monograms, so most of the box must survive the clip. */
export const SHAPES: ShapeDef[] = [
  { name: 'sunny', lobes: 8, amp: 0.04 },
  { name: 'clover', lobes: 4, amp: 0.075, phase: Math.PI / 4 },
  { name: 'scallop', lobes: 10, amp: 0.028 },
  { name: 'flower', lobes: 6, amp: 0.06 },
  { name: 'burst', lobes: 12, amp: 0.038 },
  { name: 'cookie', lobes: 7, amp: 0.05 },
  { name: 'puffy', lobes: 5, amp: 0.065, phase: Math.PI / 2 },
  { name: 'gem', lobes: 9, amp: 0.034 },
];

/** Deep-petalled variants for decoration only — nothing lives inside them. */
export const DECO_SHAPES: ShapeDef[] = [
  { name: 'bloom', lobes: 6, amp: 0.16 },
  { name: 'pinwheel', lobes: 4, amp: 0.2, phase: Math.PI / 4 },
  { name: 'spark', lobes: 12, amp: 0.09 },
  { name: 'daisy', lobes: 8, amp: 0.13 },
  { name: 'star', lobes: 5, amp: 0.17, phase: Math.PI / 2 },
  { name: 'cog', lobes: 9, amp: 0.11 },
];

function polygonFor(lobes: number, amp: number, phase = 0): string {
  const pts: string[] = [];
  for (let i = 0; i < SAMPLES; i++) {
    const t = (i / SAMPLES) * Math.PI * 2;
    // Radius stays inside the 0..1 box: base + wave never exceeds 0.5.
    const r = (0.5 - amp) + amp * Math.cos(lobes * (t + phase));
    const x = 0.5 + r * Math.cos(t);
    const y = 0.5 + r * Math.sin(t);
    pts.push(`${(x * 100).toFixed(2)}% ${(y * 100).toFixed(2)}%`);
  }
  return `polygon(${pts.join(', ')})`;
}

const cache = new Map<string, string>();

function clipFor(def: ShapeDef): string {
  let clip = cache.get(def.name);
  if (!clip) {
    clip = polygonFor(def.lobes, def.amp, def.phase);
    cache.set(def.name, clip);
  }
  return clip;
}

export function shapeClip(index: number): string {
  return clipFor(SHAPES[index % SHAPES.length]);
}

export function decoClip(index: number): string {
  return clipFor(DECO_SHAPES[index % DECO_SHAPES.length]);
}

export function shapeName(index: number): string {
  return SHAPES[index % SHAPES.length].name;
}

/** A same-sample-count circle, the morph target for hover/press. */
export const CIRCLE_CLIP = polygonFor(1, 0);

/** Deterministic shape index for a user so it's stable across screens. */
export function shapeIndexFor(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return Math.abs(h) % SHAPES.length;
}
