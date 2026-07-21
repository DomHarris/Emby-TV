<script lang="ts">
  import { tick } from 'svelte';
  import type { Channel } from '../../lib/api/types.js';
  import { channelIconInk, channelMaskMotion } from '../../lib/channelAppearance.js';
  import { gsap, motionOK } from '../../lib/motion/gsap.js';
  import { shapeClip, shapeIndexFor } from '../../lib/shapes.js';
  import { guideView, timeForX } from '../../lib/stores/guideView.svelte.js';
  import { entriesFor, rangeLoading } from '../../lib/stores/schedule.svelte.js';
  import ProgramBlock from './ProgramBlock.svelte';

  let {
    channel,
    rowIndex,
    reordering = false,
    dragging = false,
    dropBefore = false,
    dropAfter = false,
    ondragstart,
    onkeymove,
    onedit,
    onduplicate,
    onpin,
    pinDisabled = false,
  }: {
    channel: Channel;
    rowIndex: number;
    reordering?: boolean;
    dragging?: boolean;
    dropBefore?: boolean;
    dropAfter?: boolean;
    ondragstart?: (event: PointerEvent) => void;
    onkeymove?: (direction: -1 | 1) => void;
    onedit?: (channel: Channel) => void;
    onduplicate?: (channel: Channel) => void;
    onpin?: (channel: Channel) => void;
    pinDisabled?: boolean;
  } = $props();

  let menuOpen = $state(false);
  let actionRoot = $state<HTMLElement | null>(null);
  let actionMenu = $state<HTMLElement | null>(null);

  // Render one viewport of buffer each side; absolute positioning by time
  // makes this filter the entire virtualization strategy.
  const bufFrom = $derived(timeForX(guideView.scrollLeft - guideView.viewportW));
  const bufTo = $derived(timeForX(guideView.scrollLeft + 2 * guideView.viewportW));
  const entries = $derived(entriesFor(channel.id, bufFrom, bufTo));
  const loading = $derived(entries.length === 0 && rangeLoading(bufFrom, bufTo));
  const maskMotion = $derived(channelMaskMotion(channel.id));
  const maskClip = $derived(shapeClip(shapeIndexFor(channel.id)));

  function onHandleKeydown(event: KeyboardEvent) {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    onkeymove?.(event.key === 'ArrowUp' ? -1 : 1);
  }

  function onWindowPointerDown(event: PointerEvent) {
    if (menuOpen && !actionRoot?.contains(event.target as Node)) closeMenu();
  }

  function onWindowKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') closeMenu();
  }

  function pin() {
    closeMenu(() => onpin?.(channel));
  }

  function edit() {
    closeMenu(() => onedit?.(channel));
  }

  function duplicate() {
    closeMenu(() => onduplicate?.(channel));
  }

  async function openMenu() {
    menuOpen = true;
    await tick();
    if (!actionMenu || !motionOK()) return;
    gsap.killTweensOf([actionMenu, ...actionMenu.querySelectorAll('button')]);
    gsap.timeline()
      .fromTo(
        actionMenu,
        { autoAlpha: 0, x: -10, y: -5, scale: 0.9 },
        { autoAlpha: 1, x: 0, y: 0, scale: 1, duration: 0.34, ease: 'back.out(1.7)', clearProps: 'transform,opacity,visibility' },
      )
      .from(
        actionMenu.querySelectorAll('button'),
        { x: -7, opacity: 0, duration: 0.22, stagger: 0.045, ease: 'power2.out', clearProps: 'transform,opacity' },
        0.08,
      );
  }

  function closeMenu(after?: () => void) {
    if (!menuOpen) return after?.();
    if (!actionMenu || !motionOK()) {
      menuOpen = false;
      after?.();
      return;
    }
    gsap.killTweensOf([actionMenu, ...actionMenu.querySelectorAll('button')]);
    gsap.to(actionMenu, {
      autoAlpha: 0,
      x: -6,
      y: -3,
      scale: 0.94,
      duration: 0.16,
      ease: 'power2.in',
      onComplete: () => {
        menuOpen = false;
        after?.();
      },
    });
  }

  function toggleMenu() {
    menuOpen ? closeMenu() : void openMenu();
  }
</script>

<svelte:window onpointerdown={onWindowPointerDown} onkeydown={onWindowKeydown} />

<div
  class="row"
  class:dragging
  class:drop-before={dropBefore}
  class:drop-after={dropAfter}
  role="row"
  aria-rowindex={rowIndex + 1}
  data-channel-row={channel.id}
>
  <div class="rail" class:menu-open={menuOpen} style:--ch-color={channel.color}>
    <span
      class="channel-mark"
      style:--mask-start={`${maskMotion.start}deg`}
      style:--mask-end={`${maskMotion.end}deg`}
      style:--content-start={`${-maskMotion.start}deg`}
      style:--content-end={`${-maskMotion.end}deg`}
      style:--mask-duration={`${maskMotion.duration}s`}
      aria-hidden="true"
    >
      <span class="channel-mask" style:clip-path={maskClip} style:background={channel.color}>
        <span class="channel-content" style:color={channelIconInk(channel.color)}>
          {#if channel.iconUrl}
            <img src={channel.iconUrl} alt="" />
          {:else if channel.symbol}
            <span class="material-symbols-rounded">{channel.symbol}</span>
          {/if}
        </span>
      </span>
    </span>
    <span class="name">{channel.name}</span>

    {#if reordering && ondragstart}
      <button
        class="drag-handle"
        onpointerdown={(event) => ondragstart?.(event)}
        onkeydown={onHandleKeydown}
        aria-label={`Drag ${channel.name} to reorder. Use arrow keys for keyboard reordering.`}
        title="Drag to reorder"
      >
        <span aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></span>
      </button>
    {/if}

    {#if onpin || onedit || onduplicate}
      <span class="channel-actions" bind:this={actionRoot}>
        <button
          class="more"
          class:active={channel.pinned}
          aria-label={`Channel actions for ${channel.name}`}
          aria-expanded={menuOpen}
          title="Channel actions"
          onclick={toggleMenu}
        >
          <span class="material-symbols-rounded" aria-hidden="true">more_vert</span>
        </button>
        {#if menuOpen}
          <span class="action-menu" bind:this={actionMenu} role="menu">
            {#if onpin}
              <button role="menuitem" disabled={pinDisabled} onclick={pin}>
                <span class="material-symbols-rounded" aria-hidden="true">push_pin</span>
                {channel.pinned ? 'Unpin channel' : 'Pin for everyone'}
              </button>
            {/if}
            {#if onedit}
              <button role="menuitem" onclick={edit}>
                <span class="material-symbols-rounded" aria-hidden="true">edit</span>
                Edit channel
              </button>
            {/if}
            {#if onduplicate}
              <button role="menuitem" onclick={duplicate}>
                <span class="material-symbols-rounded" aria-hidden="true">content_copy</span>
                Duplicate channel
              </button>
            {/if}
          </span>
        {/if}
      </span>
    {/if}
  </div>
  {#if loading}
    <div
      class="shimmer"
      style:left="{Math.max(0, guideView.scrollLeft)}px"
      style:width="{guideView.viewportW}px"
    ></div>
  {/if}
  {#each entries as occ (occ.key)}
    <ProgramBlock {occ} {channel} />
  {/each}
</div>

<style>
  .row {
    position: relative;
    height: var(--row-h);
    border-bottom: 1px solid var(--hairline);
  }

  .rail {
    position: sticky;
    left: 0;
    float: left;
    width: var(--rail-w);
    height: 100%;
    background: var(--surface);
    border-right: 1px solid var(--outline);
    z-index: 7;
    display: flex;
    align-items: center;
    gap: 0.65rem;
    padding: 0 0.55rem 0 0.8rem;
  }

  .rail.menu-open {
    z-index: 20;
  }

  .channel-mark {
    position: relative;
    flex: 0 0 auto;
    width: 2.6rem;
    height: 2.6rem;
  }

  .channel-mask,
  .channel-content {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    transform-origin: center;
  }

  .channel-mask {
    transform: rotate(var(--mask-start));
    animation: channel-mask-turn var(--mask-duration) linear infinite;
  }

  .channel-content {
    inset: -12%;
    transform: rotate(var(--content-start));
    animation: channel-content-turn var(--mask-duration) linear infinite;
  }

  .channel-content img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .channel-content .material-symbols-rounded {
    font-size: 1.65rem;
    font-variation-settings: 'FILL' 1, 'wght' 600, 'GRAD' 0, 'opsz' 24;
  }

  @keyframes channel-mask-turn {
    from { transform: rotate(var(--mask-start)); }
    to { transform: rotate(var(--mask-end)); }
  }

  @keyframes channel-content-turn {
    from { transform: rotate(var(--content-start)); }
    to { transform: rotate(var(--content-end)); }
  }

  .name {
    min-width: 0;
    flex: 1;
    overflow: hidden;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    font-family: var(--font-display);
    font-size: 0.92rem;
    font-weight: 650;
    line-height: 1.12;
  }

  .channel-actions {
    position: relative;
    flex: 0 0 auto;
  }

  .more {
    display: grid;
    place-items: center;
    width: 1.35rem;
    height: 2.5rem;
    border-left: 1px solid var(--outline);
    color: var(--ink-soft);
    transition: color 0.2s ease, background 0.2s ease;
  }

  .more:hover,
  .more[aria-expanded='true'] {
    color: var(--primary);
    background: var(--primary-container);
  }

  .more.active {
    color: var(--primary);
  }

  .more .material-symbols-rounded {
    font-size: 1.25rem;
  }

  .action-menu {
    position: absolute;
    top: 0;
    left: calc(100% + 0.45rem);
    z-index: 30;
    display: grid;
    min-width: 11rem;
    padding: 0.35rem;
    border: 1px solid var(--outline);
    border-radius: var(--r-md);
    background: var(--surface-bright);
    box-shadow: 0 0.8rem 2rem rgba(52, 32, 45, 0.2);
  }

  .action-menu button {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    width: 100%;
    padding: 0.65rem 0.7rem;
    border-radius: var(--r-sm);
    color: var(--ink);
    text-align: left;
    font: 720 0.78rem var(--font-display);
  }

  .action-menu button:hover:not(:disabled) {
    background: var(--primary-container);
    color: var(--primary);
  }

  .action-menu button:disabled {
    opacity: 0.45;
  }

  .action-menu .material-symbols-rounded {
    font-size: 1.05rem;
  }

  .drag-handle{display:grid;place-items:center;width:2.15rem;height:2.15rem;flex:0 0 auto;margin-left:auto;border-radius:50%;background:var(--primary-container);color:var(--primary);cursor:grab;touch-action:none;user-select:none}
  .drag-handle:active{cursor:grabbing;background:color-mix(in srgb,var(--primary-container) 72%,var(--primary))}
  .drag-handle>span{display:grid;grid-template-columns:repeat(2,.22rem);gap:.2rem}
  .drag-handle i{width:.22rem;height:.22rem;border-radius:50%;background:currentColor}
  .dragging .rail{opacity:.48}
  .drop-before .rail::before,.drop-after .rail::after{content:"";position:absolute;left:.35rem;right:.35rem;height:3px;border-radius:var(--r-full);background:var(--primary);box-shadow:0 0 0 2px var(--surface-bright);z-index:2}
  .drop-before .rail::before{top:-2px}
  .drop-after .rail::after{bottom:-2px}

  @media (max-width: 767px) {
    .rail {
      flex-direction: column;
      justify-content: center;
      align-items: flex-start;
      gap: 0.08rem;
      padding: 0 0.35rem 0 0.45rem;
    }

    .channel-mark {
      width: 1.85rem;
      height: 1.85rem;
      border-radius: 0.45rem;
    }

    .channel-content .material-symbols-rounded {
      font-size: 1.2rem;
    }

    .name {
      max-width: calc(100% - 1rem);
      flex: 0 0 auto;
      font-size: 0.65rem;
      -webkit-line-clamp: 1;
      line-clamp: 1;
    }

    .channel-actions {
      position: absolute;
      top: 50%;
      right: 0.05rem;
      transform: translateY(-50%);
    }

    .more {
      width: 1rem;
      height: 2.25rem;
    }

    .more .material-symbols-rounded {
      font-size: 1rem;
    }

    .action-menu {
      left: calc(100% + 0.25rem);
    }

    .drag-handle{position:absolute;right:1.25rem;top:50%;width:1.7rem;height:1.7rem;transform:translateY(-50%)}
    .rail:has(.drag-handle) .name{display:none}
  }

  .shimmer {
    position: absolute;
    top: 8px;
    bottom: 8px;
    background: linear-gradient(100deg, var(--panel) 40%, var(--panel-deep) 50%, var(--panel) 60%);
    background-size: 200% 100%;
    animation: shimmer 1.4s infinite linear;
    opacity: 0.6;
  }

  @keyframes shimmer {
    to { background-position: -200% 0; }
  }

  @media (prefers-reduced-motion: reduce) {
    .channel-mask,
    .channel-content {
      animation: none;
    }
  }
</style>
