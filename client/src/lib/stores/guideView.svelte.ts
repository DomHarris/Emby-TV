import { HOUR, startOfHour } from '../time.js';

const mobileQuery = window.matchMedia('(max-width: 767px)');

const PX_PER_MIN_DESKTOP = 8;
const PX_PER_MIN_MOBILE = 5.5;

/**
 * The timeline's origin is fixed at session start (12h back, snapped to the
 * hour) so x-positions never shift; the range only ever grows forward.
 */
export const guideView = $state({
  pxPerMin: mobileQuery.matches ? PX_PER_MIN_MOBILE : PX_PER_MIN_DESKTOP,
  rangeStart: startOfHour(Date.now()) - 12 * HOUR,
  rangeEnd: startOfHour(Date.now()) + 24 * HOUR,
  scrollLeft: 0,
  viewportW: window.innerWidth,
  loadedOnce: false,
});

export function xForTime(t: number): number {
  return ((t - guideView.rangeStart) / 60_000) * guideView.pxPerMin;
}

export function timeForX(x: number): number {
  return guideView.rangeStart + (x / guideView.pxPerMin) * 60_000;
}

export function growRangeIfNeeded(): void {
  const edge = xForTime(guideView.rangeEnd) - 2 * guideView.viewportW;
  if (guideView.scrollLeft > edge) guideView.rangeEnd += 12 * HOUR;
}

mobileQuery.addEventListener('change', (e) => {
  guideView.pxPerMin = e.matches ? PX_PER_MIN_MOBILE : PX_PER_MIN_DESKTOP;
});
