import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
let reduced = reducedQuery.matches;
reducedQuery.addEventListener('change', (e) => (reduced = e.matches));

/** Central reduced-motion gate: check at timeline-creation time. */
export function motionOK(): boolean {
  return !reduced;
}

export { gsap, ScrollTrigger };
