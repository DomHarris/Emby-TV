<script lang="ts">
  import type { Channel } from '../../lib/api/types.js';
  import type { Occurrence } from '../../lib/stores/schedule.svelte.js';
  import { clock } from '../../lib/stores/clock.svelte.js';
  import { xForTime } from '../../lib/stores/guideView.svelte.js';
  import { channelIconInk } from '../../lib/channelAppearance.js';
  import { fmtTime } from '../../lib/time.js';
  import { openDetail } from '../../lib/stores/router.svelte.js';

  let { occ, channel }: { occ: Occurrence; channel: Channel } = $props();

  const left = $derived(xForTime(occ.startMs));
  const width = $derived(xForTime(occ.endMs) - left);
  const state = $derived(
    occ.endMs <= clock.now ? 'past' : occ.startMs <= clock.now ? 'airing' : 'future',
  );
  const episodeLine = $derived(
    occ.episode
      ? [
          occ.episode.season != null && occ.episode.number != null
            ? `S${occ.episode.season} E${occ.episode.number}`
            : null,
          occ.episode.name,
        ]
          .filter(Boolean)
          .join(' · ')
      : null,
  );
  const label = $derived(
    `${occ.item.name}, ` +
      (episodeLine ? `${episodeLine}, ` : '') +
      `${fmtTime(occ.startMs)} to ${fmtTime(occ.endMs)}, ${channel.name}` +
      (state === 'past' ? ', already aired' : state === 'airing' ? ', on now' : ''),
  );

  function open() {
    if (state === 'past') return;
    openDetail(channel.id, occ.startMs, occ.item.id);
  }
</script>

<button
  class="block {state}"
  class:dark={channelIconInk(channel.color) === '#ffffff' && state === 'airing'}
  style:left="{left}px"
  style:width="{width - 2}px"
  style:--ch-color={channel.color}
  data-ch={channel.id}
  data-start={occ.startMs}
  data-end={occ.endMs}
  aria-label={label}
  aria-disabled={state === 'past'}
  tabindex={state === 'past' ? -1 : 0}
  onclick={open}
>
  <span class="content">
    <span class="title">{occ.item.name}</span>
    {#if episodeLine && width > 110}
      <span class="episode">{episodeLine}</span>
    {/if}
    {#if width > 110}
      <span class="time">{fmtTime(occ.startMs)}–{fmtTime(occ.endMs)}</span>
    {/if}
  </span>
</button>

<style>
  .block {
    position: absolute;
    top: 6px;
    bottom: 6px;
    display: flex;
    align-items: center;
    /* No overflow:hidden — it would become the sticky container and stop
       .content pinning to the scrollport edge. Children self-truncate. */
    text-align: left;
    border-radius: var(--r-md);
    transition: transform 0.45s var(--spring);
  }

  /* Pins the label to the visible edge while the block scrolls, like a real EPG. */
  .content {
    position: sticky;
    left: calc(var(--rail-w) + 0.85rem);
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.1rem;
    padding: 0 0.85rem;
    max-width: 100%;
    min-width: 0;
  }

  .block:not(.past):hover {
    transform: translateY(-3px) scale(1.012);
    z-index: 2;
  }

  .block:not(.past):active {
    transform: translateY(0) scale(0.985);
  }

  .title {
    font-family: var(--font-display);
    font-weight: 650;
    font-size: 0.95rem;
    line-height: 1.15;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 100%;
  }

  .episode {
    font-size: 0.72rem;
    line-height: 1.1;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 100%;
    opacity: 0.85;
  }

  .time {
    font-family: var(--font-mono);
    font-size: 0.68rem;
    letter-spacing: 0.02em;
    opacity: 0.75;
  }

  .future {
    background: color-mix(in oklab, var(--ch-color) 17%, var(--surface-bright));
  }

  .future:hover {
    background: color-mix(in oklab, var(--ch-color) 26%, var(--surface-bright));
  }

  .airing {
    background: var(--ch-color);
    color: var(--ink);
    box-shadow: 0 4px 18px color-mix(in srgb, var(--ch-color) 40%, transparent);
  }

  .airing.dark {
    color: #fff;
  }

  .airing .time {
    opacity: 0.85;
  }

  .past {
    background: color-mix(in oklab, var(--ch-color) 6%, var(--surface));
    color: color-mix(in oklab, var(--ink) 38%, var(--surface));
    cursor: default;
  }

  @media (max-width: 767px) {
    .block {
      top: 5px;
      bottom: 5px;
    }

    .content {
      left: calc(var(--rail-w) + 0.6rem);
      padding: 0 0.6rem;
    }

    .title {
      font-size: 0.82rem;
    }
  }
</style>
