<script lang="ts">
  import { guideView, xForTime } from '../../lib/stores/guideView.svelte.js';
  import { clock } from '../../lib/stores/clock.svelte.js';
  import { HOUR, fmtTime, fmtDay } from '../../lib/time.js';

  let { visStart, visEnd, nowX }: { visStart: number; visEnd: number; nowX: number } = $props();

  const HALF_HOUR = HOUR / 2;

  interface Tick {
    t: number;
    x: number;
    label: string;
    strong: boolean;
    day: string | null;
  }

  const ticks = $derived.by<Tick[]>(() => {
    const out: Tick[] = [];
    const pad = guideView.viewportW;
    const from = Math.floor((visStart - pad) / HALF_HOUR) * HALF_HOUR;
    const to = visEnd + pad;
    for (let t = from; t <= to; t += HALF_HOUR) {
      const isHour = t % HOUR === 0;
      const local = new Date(t);
      const isDayStart = isHour && local.getHours() === 0;
      out.push({
        t,
        x: xForTime(t),
        label: fmtTime(t),
        strong: isHour,
        day: isDayStart ? fmtDay(t) : null,
      });
    }
    return out;
  });
</script>

<div class="ruler" aria-hidden="true">
  <div class="corner"></div>
  {#each ticks as tick (tick.t)}
    <span class="tick" class:strong={tick.strong} style:transform="translateX({tick.x}px)">
      {#if tick.day}<span class="day">{tick.day}</span>{/if}
      {tick.label}
    </span>
  {/each}
  <span class="now-marker" style:transform="translateX({nowX}px)">
    <span class="now-badge">
      <span class="live-dot"></span>
      <strong>Now</strong>
      <span class="now-time">{fmtTime(clock.now)}</span>
    </span>
  </span>
</div>

<style>
  .ruler {
    position: sticky;
    top: 0;
    height: var(--ruler-h);
    background: var(--paper);
    border-bottom: 1px solid var(--hairline);
    z-index: 8;
  }

  .corner {
    position: sticky;
    left: 0;
    width: var(--rail-w);
    height: 100%;
    background: var(--paper);
    z-index: 10;
    float: left;
    border-right: 1px solid var(--hairline);
  }

  .tick {
    position: absolute;
    bottom: 6px;
    left: 0;
    font-family: var(--font-mono);
    font-size: 0.72rem;
    color: var(--ink-faint);
    padding-left: 6px;
    border-left: 1px solid var(--hairline);
    line-height: 1.2;
    white-space: nowrap;
  }

  .tick.strong {
    color: var(--ink-soft);
    font-weight: 600;
  }

  .day {
    display: block;
    font-family: var(--font-display);
    font-weight: 700;
    font-size: 0.72rem;
    color: var(--ink);
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }

  .now-marker {
    position: absolute;
    bottom: 5px;
    left: 0;
    z-index: 12;
    width: 0;
    height: 1.75rem;
    pointer-events: none;
  }

  /* The inner wrapper owns centring and motion so the marker's exact x-position
     remains independent from the inline translate. */
  .now-badge {
    position: absolute;
    left: 0;
    bottom: 0;
    display: flex;
    align-items: center;
    gap: 0.32rem;
    height: 1.75rem;
    padding: 0 0.65rem 0 0.52rem;
    border-radius: var(--r-full);
    background: var(--ink);
    color: var(--surface-bright);
    box-shadow: 0 0.35rem 1rem rgba(52, 32, 45, 0.18);
    transform: translateX(-50%);
    white-space: nowrap;
  }

  .now-badge::after {
    content: '';
    position: absolute;
    bottom: -0.25rem;
    left: 50%;
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 0 0 2px;
    background: var(--ink);
    transform: translateX(-50%) rotate(45deg);
  }

  .live-dot {
    width: 0.42rem;
    height: 0.42rem;
    flex: 0 0 auto;
    border-radius: 50%;
    background: var(--on-air);
    box-shadow: 0 0 0 0 rgba(232, 50, 26, 0.5);
    animation: live-pulse 2.4s ease-out infinite;
  }

  .now-badge strong {
    font-family: var(--font-display);
    font-size: 0.7rem;
    font-weight: 780;
    line-height: 1;
  }

  .now-time {
    padding-left: 0.32rem;
    border-left: 1px solid rgba(255, 255, 255, 0.25);
    font-family: var(--font-mono);
    font-size: 0.62rem;
    line-height: 1;
    opacity: 0.82;
  }

  @keyframes live-pulse {
    55%,
    100% {
      box-shadow: 0 0 0 0.32rem rgba(232, 50, 26, 0);
    }
  }

  @media (max-width: 767px) {
    .tick:not(.strong) {
      visibility: hidden;
    }

    .now-badge {
      height: 1.65rem;
      padding-inline: 0.48rem 0.55rem;
    }

    .now-badge strong {
      font-size: 0.66rem;
    }

    .now-time {
      font-size: 0.58rem;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .live-dot {
      animation: none;
    }
  }
</style>
