<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from '../lib/api/client.js';
  import type { Channel } from '../lib/api/types.js';
  import { clock } from '../lib/stores/clock.svelte.js';
  import { auth, logout } from '../lib/stores/auth.svelte.js';
  import {
    guideView,
    xForTime,
    timeForX,
    growRangeIfNeeded,
  } from '../lib/stores/guideView.svelte.js';
  import { ensureRange, resetSchedule, BUCKET_MS } from '../lib/stores/schedule.svelte.js';
  import { loadSaved } from '../lib/stores/saved.svelte.js';
  import TimeRuler from '../components/guide/TimeRuler.svelte';
  import ChannelRow from '../components/guide/ChannelRow.svelte';
  import SavedShelf from '../components/guide/SavedShelf.svelte';
  import ChannelEditor from '../components/guide/ChannelEditor.svelte';
  import { gsap, motionOK } from '../lib/motion/gsap.js';
  import { shapeClip, shapeIndexFor } from '../lib/shapes.js';
  import { takeLoginHandoff } from '../lib/motion/transitions.js';
  import { announce } from '../components/shared/Announcer.svelte';

  let { exiting = false, onexit }: { exiting?: boolean; onexit?: () => void } = $props();

  let channels = $state<Channel[]>([]);
  let channelsError = $state(false);
  let scroller = $state<HTMLElement | null>(null);
  let root = $state<HTMLElement | null>(null);
  let profileOpen = $state(false);
  let savedOpen = $state(false);
  let editingChannel = $state<Channel | null | undefined>(undefined);
  let duplicateSource = $state<Channel | null>(null);
  let reordering = $state(false);
  let orderBefore = $state<Channel[]>([]);
  let orderSaving = $state(false);
  let orderError = $state(false);
  let pinSaving = $state('');
  let pinError = $state('');
  let draggingIndex = $state<number | null>(null);
  let dragTargetIndex = $state<number | null>(null);
  let dragPointerX = $state(0);
  let dragPointerY = $state(0);
  let latestPointerX = 0;
  let latestPointerY = 0;
  let dragStartScrollTop = 0;
  let dragRowCenters: number[] = [];
  let dragScrollerTop = 0;
  let dragScrollerBottom = 0;
  let dragFrame = 0;
  let introCtx: gsap.Context | undefined;
  let introTimer: ReturnType<typeof setTimeout> | undefined;
  let navigationTimeline: gsap.core.Timeline | undefined;
  let navigationState: 'idle' | 'exiting' | 'exited' = 'idle';
  let exitFrame = 0;

  const draggedChannel = $derived(draggingIndex === null ? null : channels[draggingIndex]);

  const trackW = $derived(xForTime(guideView.rangeEnd));
  const nowX = $derived(xForTime(clock.now));
  const visStart = $derived(timeForX(guideView.scrollLeft));
  const visEnd = $derived(timeForX(guideView.scrollLeft + guideView.viewportW));
  const nowOffscreen = $derived(
    nowX < guideView.scrollLeft + 80 || nowX > guideView.scrollLeft + guideView.viewportW - 40,
  );

  $effect(() => {
    ensureRange(visStart - BUCKET_MS, visEnd + BUCKET_MS);
  });

  let scrollScheduled = false;
  function onScroll() {
    if (scrollScheduled || !scroller) return;
    scrollScheduled = true;
    requestAnimationFrame(() => {
      scrollScheduled = false;
      if (!scroller) return;
      guideView.scrollLeft = scroller.scrollLeft;
      growRangeIfNeeded();
    });
  }

  function jumpToNow(smooth = true) {
    scroller?.scrollTo({
      left: xForTime(clock.now) - Math.min(guideView.viewportW * 0.25, 260),
      behavior: smooth && motionOK() ? 'smooth' : 'auto',
    });
  }

  async function loadChannels() {
    channelsError = false;
    try {
      channels = await api<Channel[]>('/api/channels');
    } catch {
      channelsError = true;
      takeLoginHandoff()?.remove();
      setTimeout(loadChannels, 5000);
    }
  }

  onMount(() => {
    void loadChannels();
    void loadSaved();
    const onResize = () => (guideView.viewportW = window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  });

  function onProfileClick() {
    profileOpen = !profileOpen;
  }

  function onWindowPointerDown(event: PointerEvent) {
    if (profileOpen && !(event.target as HTMLElement).closest('.profile')) profileOpen = false;
  }

  function onWindowKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      profileOpen = false;
      editingChannel = undefined;
      duplicateSource = null;
      if (draggingIndex !== null) endChannelDrag(false);
      else if (reordering) cancelReordering();
    }
  }

  function startReordering() {
    orderBefore = channels;
    orderError = false;
    reordering = true;
    profileOpen = false;
    savedOpen = false;
  }

  function moveChannel(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (channels[index]?.pinned || target < 0 || target >= channels.length || channels[target]?.pinned) return;
    const next = [...channels];
    [next[index], next[target]] = [next[target], next[index]];
    channels = next.map((channel, position) => ({ ...channel, number: position + 1 }));
  }

  function targetIndexForPointer(clientY: number): number {
    if (draggingIndex === null || !scroller) return 0;
    const scrollDelta = scroller.scrollTop - dragStartScrollTop;
    const remainingCenters = dragRowCenters.filter((_, index) => index !== draggingIndex);
    let target = 0;
    for (const center of remainingCenters) {
      if (clientY > center - scrollDelta) target++;
    }
    const firstMovableIndex = channels[0]?.pinned ? 1 : 0;
    return Math.max(firstMovableIndex, Math.min(target, channels.length - 1));
  }

  function dragTick() {
    if (draggingIndex === null || !scroller) return;
    const edge = 56;
    let speed = 0;
    if (latestPointerY < dragScrollerTop + edge) {
      speed = -Math.ceil((dragScrollerTop + edge - latestPointerY) / 7);
    } else if (latestPointerY > dragScrollerBottom - edge) {
      speed = Math.ceil((latestPointerY - (dragScrollerBottom - edge)) / 7);
    }
    if (speed) scroller.scrollTop += Math.max(-12, Math.min(12, speed));
    dragPointerX = latestPointerX;
    dragPointerY = latestPointerY;
    dragTargetIndex = targetIndexForPointer(latestPointerY);
    dragFrame = requestAnimationFrame(dragTick);
  }

  function startChannelDrag(index: number, event: PointerEvent) {
    if (orderSaving) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    const rows = [...(root?.querySelectorAll<HTMLElement>('[data-channel-row]') ?? [])];
    dragRowCenters = rows.map((row) => {
      const rect = row.getBoundingClientRect();
      return rect.top + rect.height / 2;
    });
    if (scroller) {
      const rect = scroller.getBoundingClientRect();
      dragStartScrollTop = scroller.scrollTop;
      dragScrollerTop = rect.top;
      dragScrollerBottom = rect.bottom;
    }
    draggingIndex = index;
    dragTargetIndex = index;
    latestPointerX = dragPointerX = event.clientX;
    latestPointerY = dragPointerY = event.clientY;
    cancelAnimationFrame(dragFrame);
    dragFrame = requestAnimationFrame(dragTick);
  }

  function onWindowPointerMove(event: PointerEvent) {
    if (draggingIndex === null) return;
    event.preventDefault();
    latestPointerX = event.clientX;
    latestPointerY = event.clientY;
  }

  function endChannelDrag(commit: boolean) {
    cancelAnimationFrame(dragFrame);
    if (commit && draggingIndex !== null && dragTargetIndex !== null && draggingIndex !== dragTargetIndex) {
      const next = [...channels];
      const [moved] = next.splice(draggingIndex, 1);
      next.splice(dragTargetIndex, 0, moved);
      channels = next.map((channel, position) => ({ ...channel, number: position + 1 }));
    }
    draggingIndex = null;
    dragTargetIndex = null;
    dragRowCenters = [];
  }

  function onWindowPointerUp() {
    if (draggingIndex !== null) endChannelDrag(true);
  }

  function onWindowPointerCancel() {
    if (draggingIndex !== null) endChannelDrag(false);
  }

  function cancelReordering() {
    if (draggingIndex !== null) endChannelDrag(false);
    channels = orderBefore;
    orderBefore = [];
    orderError = false;
    reordering = false;
  }

  async function saveChannelOrder() {
    orderSaving = true;
    orderError = false;
    try {
      await api('/api/channels/order', {
        method: 'PUT',
        body: { channelIds: channels.map((channel) => channel.id) },
      });
      orderBefore = [];
      reordering = false;
    } catch {
      orderError = true;
    } finally {
      orderSaving = false;
    }
  }

  async function channelSaved() {
    editingChannel = undefined;
    duplicateSource = null;
    resetSchedule();
    await loadChannels();
  }

  async function toggleChannelPin(channel: Channel) {
    if (pinSaving || reordering) return;
    pinSaving = channel.id;
    pinError = '';
    try {
      const channelId = channel.pinned ? null : channel.id;
      await api('/api/admin/pinned-channel', { method: 'PUT', body: { channelId } });
      await loadChannels();
      const message = channelId ? `${channel.name} pinned for everyone` : `${channel.name} unpinned`;
      announce(message);
    } catch {
      pinError = `Couldn't change the pinned channel.`;
    } finally {
      pinSaving = '';
    }
  }

  // Breakpoint change (rotation): keep "now" anchored rather than drifting.
  let lastPPM = guideView.pxPerMin;
  $effect(() => {
    const ppm = guideView.pxPerMin;
    if (ppm !== lastPPM) {
      lastPPM = ppm;
      jumpToNow(false);
    }
  });

  // Every fresh guide screen gets a full scene-settling overture.
  let started = $state(false);
  $effect(() => {
    if (exiting || !channels.length || !scroller || started) return;
    started = true;
    jumpToNow(false);
    guideView.scrollLeft = scroller.scrollLeft;
    guideView.loadedOnce = true;
    const handoff = takeLoginHandoff();
    if (!motionOK() || !root) {
      handoff?.remove();
      return;
    }
    introCtx = gsap.context(() => {
      const tl = gsap.timeline({ defaults: { ease: 'power4.out' } });
      tl.from(root, { scale: 1.025, opacity: 0.45, duration: 0.62 })
        .from('.topbar > *', { y: -18, opacity: 0, duration: 0.46 }, '-=0.46')
        .from('.shelf-slot', { y: 24, scale: 0.97, opacity: 0, duration: 0.52 }, '-=0.38')
        .from(
          '.track > .row',
          {
            x: (index) => (index % 2 ? 54 : -54),
            opacity: 0,
            stagger: 0.028,
            duration: 0.58,
          },
          '-=0.4',
        )
        .from(
          '.now-badge',
          { y: -10, scale: 0.8, opacity: 0, duration: 0.48, ease: 'back.out(1.8)' },
          '-=0.34',
        );
      if (handoff) {
        tl.to(handoff, { opacity: 0, scale: 1.015, duration: 0.52, ease: 'power2.inOut' }, 0.14)
          .call(() => handoff.remove(), [], 0.67);
      }
    }, root);
    introTimer = setTimeout(() => {
      introCtx?.revert();
      introCtx = undefined;
    }, 3000);
  });

  $effect(() => {
    const shouldExit = exiting;
    if (!root) return;

    if (shouldExit && navigationState === 'idle') {
      navigationState = 'exiting';
      cancelAnimationFrame(exitFrame);
      navigationTimeline?.kill();
      navigationTimeline = undefined;
      if (introTimer) clearTimeout(introTimer);
      introCtx?.revert();
      introCtx = undefined;
      gsap.set(root, { clearProps: 'transform,opacity,visibility,willChange' });
      gsap.set('.topbar > *, .shelf-slot, .track > .row, .now-badge', {
        clearProps: 'transform,opacity,visibility,willChange',
      });
      if (draggingIndex !== null) endChannelDrag(false);
      if (reordering) cancelReordering();

      if (!motionOK()) {
        gsap.set(root, { autoAlpha: 0 });
        navigationState = 'exited';
        onexit?.();
        return;
      }

      // Promote only the viewport-sized guide shell, then give the browser one
      // frame to allocate it before animating. Channel rows span the full EPG
      // width and are deliberately not promoted individually on exit.
      gsap.set(root, { willChange: 'transform,opacity', force3D: true });
      gsap.set('.topbar > *, .now-badge', { willChange: 'transform,opacity' });
      exitFrame = requestAnimationFrame(() => {
        if (!exiting || navigationState !== 'exiting') return;
        navigationTimeline = gsap.timeline({
          defaults: { ease: 'power2.inOut' },
          onComplete: () => {
            navigationState = 'exited';
            onexit?.();
          },
        });
        navigationTimeline
          .to('.now-badge', { y: -8, scale: .85, opacity: 0, duration: .22 }, 0)
          .to('.topbar > *', { y: -12, opacity: 0, duration: .28 }, .04)
          .to(root, { y: -8, scale: 1.018, opacity: 0, duration: .46, force3D: true }, 0);
      });
      return;
    }

    if (!shouldExit && navigationState !== 'idle') {
      cancelAnimationFrame(exitFrame);
      navigationTimeline?.kill();
      navigationTimeline = undefined;
      navigationState = 'idle';
      gsap.set(root, {
        clearProps: 'transform,opacity,visibility,willChange',
      });
      gsap.set('.topbar > *, .shelf-slot, .track > .row, .now-badge', {
        clearProps: 'transform,opacity,visibility,willChange',
      });
      if (!started || !motionOK()) return;
      navigationTimeline = gsap.timeline({ defaults: { ease: 'power4.out' } });
      navigationTimeline
        .from('.topbar > *', { y: -18, opacity: 0, duration: 0.38 }, 0)
        .from('.shelf-slot', { y: 24, scale: .97, opacity: 0, duration: .4 }, .06)
        .from(
          '.track > .row',
          { x: (index) => (index % 2 ? 54 : -54), opacity: 0, stagger: .022, duration: .45 },
          .08,
        )
        .from('.now-badge', { y: -10, scale: .8, opacity: 0, duration: .34 }, .24);
    }
  });

  // Arrow-key navigation across the grid (blocks carry data-ch / data-start).
  function onKeydown(e: KeyboardEvent) {
    const el = e.target as HTMLElement;
    if (!el.dataset?.ch) return;
    const ch = el.dataset.ch;
    const start = Number(el.dataset.start);
    const rows = channels.map((c) => c.id);
    const blocksIn = (chId: string) =>
      [...(root?.querySelectorAll<HTMLElement>(`[data-ch="${chId}"]`) ?? [])].sort(
        (a, b) => Number(a.dataset.start) - Number(b.dataset.start),
      );
    let target: HTMLElement | undefined;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const list = blocksIn(ch);
      const i = list.findIndex((b) => Number(b.dataset.start) === start);
      target = list[e.key === 'ArrowRight' ? i + 1 : i - 1];
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const rowIdx = rows.indexOf(ch);
      const nextRow = rows[e.key === 'ArrowDown' ? rowIdx + 1 : rowIdx - 1];
      if (nextRow) {
        const list = blocksIn(nextRow);
        target =
          list.find((b) => Number(b.dataset.start) <= start && Number(b.dataset.end) > start) ??
          list.reduce<HTMLElement | undefined>(
            (best, b) =>
              !best ||
              Math.abs(Number(b.dataset.start) - start) < Math.abs(Number(best.dataset.start) - start)
                ? b
                : best,
            undefined,
          );
      }
    } else if (e.key === 'Home') {
      target = blocksIn(ch).find(
        (b) => Number(b.dataset.start) <= clock.now && Number(b.dataset.end) > clock.now,
      );
    } else {
      return;
    }
    if (target) {
      e.preventDefault();
      target.focus();
      target.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'auto' });
    }
  }
</script>

<svelte:window
  onpointerdown={onWindowPointerDown}
  onpointermove={onWindowPointerMove}
  onpointerup={onWindowPointerUp}
  onpointercancel={onWindowPointerCancel}
  onkeydown={onWindowKeydown}
/>

<div
  class="guide"
  bind:this={root}
  inert={exiting}
>
  <header class="topbar">
    {#if reordering}
      <div class="order-bar" role="status">
        <span>
          <strong>Arrange channels</strong>
          <small class:error={orderError}>{orderError ? 'Couldn’t save — try again' : 'Drag the handles to reorder'}</small>
        </span>
        <button class="order-cancel" onclick={cancelReordering} disabled={orderSaving}>Cancel</button>
        <button class="order-save" onclick={saveChannelOrder} disabled={orderSaving}>
          {orderSaving ? 'Saving…' : 'Save order'}
        </button>
      </div>
    {/if}
    <div class="profile" class:expanded={profileOpen}>
    <button class="who" onclick={onProfileClick} aria-expanded={profileOpen} aria-label={`Profile: ${auth.session?.user.name}`} title="Profile">
      <span
        class="chip-blob"
        style:clip-path={shapeClip(shapeIndexFor(auth.session?.user.id ?? ''))}
        aria-hidden="true"
      >
        {#if auth.session?.user.imageUrl}
          <img class="avatar" src={auth.session.user.imageUrl} alt="" />
        {:else}
          {auth.session?.user.name.slice(0, 1).toUpperCase()}
        {/if}
      </span>
      <span class="profile-name">{auth.session?.user.name}</span>
    </button>
    <div class="profile-actions" aria-hidden={!profileOpen}>
      <button onclick={() => { savedOpen = !savedOpen; profileOpen = false; }}>Saved</button>
      <button onclick={startReordering}>Arrange</button>
      <button onclick={() => logout()}>Switch user</button>
    </div>
    </div>
  </header>

  {#if savedOpen}<div class="shelf-slot"><SavedShelf /></div>{/if}

  {#if channelsError && !channels.length}
    <p class="channels-error">Can't reach the guide right now — retrying…</p>
  {/if}
  {#if pinError}<p class="pin-error" role="alert">{pinError}</p>{/if}

  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="scroller"
    bind:this={scroller}
    onscroll={onScroll}
    onkeydown={onKeydown}
    role="grid"
    aria-label="Programme guide"
    aria-rowcount={channels.length}
    tabindex="-1"
  >
    <div class="track" style:width="{trackW}px">
      <TimeRuler {visStart} {visEnd} {nowX} />
      {#each channels as channel, i (channel.id)}
        <ChannelRow
          {channel}
          rowIndex={i}
          {reordering}
          dragging={draggingIndex === i}
          dropBefore={draggingIndex !== null && dragTargetIndex !== null && dragTargetIndex < draggingIndex && dragTargetIndex === i}
          dropAfter={draggingIndex !== null && dragTargetIndex !== null && dragTargetIndex > draggingIndex && dragTargetIndex === i}
          ondragstart={channel.pinned ? undefined : (event) => startChannelDrag(i, event)}
          onkeymove={(direction) => moveChannel(i, direction)}
          onedit={!reordering && auth.session?.user.isAdmin ? (value) => editingChannel = value : undefined}
          onduplicate={!reordering && auth.session?.user.isAdmin ? (value) => { duplicateSource = value; editingChannel = null; } : undefined}
          onpin={auth.session?.user.isAdmin ? toggleChannelPin : undefined}
          pinDisabled={pinSaving !== '' || reordering}
        />
      {/each}
      {#if auth.session?.user.isAdmin}
        <button class="add-channel" onclick={() => editingChannel = null}>
          <span>Add new channel</span>
        </button>
      {/if}
    </div>
  </div>

  {#if nowOffscreen && started}
    <button class="to-now" class:back={nowX < guideView.scrollLeft} onclick={() => jumpToNow()}>
      {nowX < guideView.scrollLeft ? '← Now' : 'Now →'}
    </button>
  {/if}

  {#if draggedChannel}
    <div
      class="drag-ghost"
      style:left="{Math.min(dragPointerX + 14, Math.max(8, guideView.viewportW - 205))}px"
      style:top="{dragPointerY}px"
      aria-hidden="true"
    >
      <span>{String((dragTargetIndex ?? 0) + 1).padStart(2, '0')}</span>
      {draggedChannel.name}
    </div>
  {/if}
</div>

{#if editingChannel !== undefined}
  <ChannelEditor
    channel={editingChannel}
    duplicateFrom={duplicateSource}
    onclose={() => { editingChannel = undefined; duplicateSource = null; }}
    onsaved={channelSaved}
  />
{/if}

<style>
  .guide {
    height: 100dvh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    transform-origin: 50% 45%;
  }

  .topbar {
    height: clamp(3.8rem, 8vh, 4.8rem);
    display: flex;
    align-items: center;
    justify-content: flex-end;
    padding: 0 clamp(1rem, 3vw, 2rem);
    flex-shrink: 0;
  }

  .order-bar{display:flex;align-items:center;gap:.45rem;margin-right:auto;min-width:0}
  .order-bar>span{display:flex;flex-direction:column;min-width:0;margin-right:.25rem}
  .order-bar strong{font:800 .9rem var(--font-display);white-space:nowrap}
  .order-bar small{color:var(--ink-soft);font:650 .58rem var(--font-mono);white-space:nowrap}
  .order-bar small.error{color:#a22}
  .order-bar button{padding:.62rem .8rem;border-radius:var(--r-full);font:750 .72rem var(--font-display);white-space:nowrap}
  .order-cancel{color:var(--ink-soft);background:var(--surface-container)}
  .order-save{color:var(--on-primary);background:var(--primary)}
  .order-bar button:disabled{opacity:.5}

  .drag-ghost{position:fixed;z-index:80;display:flex;align-items:center;gap:.55rem;max-width:12rem;padding:.62rem .8rem;border:1px solid color-mix(in srgb,var(--primary) 28%,transparent);border-radius:var(--r-md);background:var(--surface-bright);box-shadow:0 .8rem 2rem rgba(52,32,45,.22);font:750 .78rem var(--font-display);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none;transform:translateY(-50%);will-change:top,left}
  .drag-ghost span{display:grid;place-items:center;width:1.75rem;height:1.75rem;flex:0 0 auto;border-radius:.45rem;background:var(--primary);color:var(--on-primary);font:750 .65rem var(--font-mono)}

  .who {
    display: flex;
    align-items: center;
    gap: 0;
    min-width: 2.9rem;
    min-height: 2.9rem;
    padding: 0.28rem;
    border-radius: var(--r-full);
    background: transparent;
    font-family: var(--font-display);
    font-weight: 750;
    font-size: 0.95rem;
    overflow: hidden;
    transition:
      gap 0.42s var(--spring-soft),
      padding 0.42s var(--spring-soft),
      background 0.28s ease,
      box-shadow 0.28s ease,
      transform 0.35s var(--spring);
  }

  .who:hover {
    transform: scale(1.04);
  }

  .profile{position:relative;display:flex;align-items:center;border-radius:var(--r-full);transition:background .28s ease,box-shadow .28s ease}.profile.expanded{background:var(--surface-container);box-shadow:0 .6rem 1.8rem rgba(52,32,45,.12)}

  .chip-blob {
    display: grid;
    place-items: center;
    flex: 0 0 auto;
    width: 2.35rem;
    height: 2.35rem;
    overflow: hidden;
    background: var(--primary);
    color: var(--on-primary);
    font-family: var(--font-display);
    font-size: 1rem;
    font-weight: 800;
  }

  .avatar {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .profile-name {
    max-width: 0;
    opacity: 0;
    overflow: hidden;
    white-space: nowrap;
    transform: translateX(-0.45rem);
    transition:
      max-width 0.42s var(--spring-soft),
      opacity 0.24s ease,
      transform 0.42s var(--spring-soft);
  }

  .profile.expanded .profile-name {
    max-width: 7.5rem;
    opacity: 1;
    transform: translateX(0);
  }

  .profile-actions{display:flex;gap:.25rem;max-width:0;opacity:0;overflow:hidden;transition:max-width .42s var(--spring-soft),opacity .25s ease,padding .42s var(--spring-soft)}
  .profile.expanded .profile-actions{max-width:18rem;opacity:1;padding-right:.35rem}
  .profile-actions button{white-space:nowrap;padding:.65rem .8rem;border-radius:var(--r-full);font:700 .78rem var(--font-display)}
  .profile-actions button:hover{background:rgba(255,255,255,.6)}

  .shelf-slot {
    flex-shrink: 0;
  }

  .channels-error {
    padding: 2rem;
    text-align: center;
    color: var(--ink-soft);
  }

  .pin-error {
    position: sticky;
    left: 0;
    width: min(100vw, 28rem);
    margin: 0;
    padding: 0.75rem 1rem;
    color: #a22;
    background: var(--surface-bright);
    font-weight: 700;
  }

  .scroller {
    /* The EPG is one big tonal container; sticky rails/labels inside pick up
       the brighter surface via the lazily-resolved --surface alias. */
    --surface: var(--surface-bright);
    flex: 1;
    overflow: auto;
    overscroll-behavior: contain;
    margin: 0 clamp(0.6rem, 1.5vw, 1rem) clamp(0.6rem, 1.5vh, 0.9rem);
    border-radius: var(--r-lg);
    background: var(--surface-bright);
    scrollbar-width: thin;
    scrollbar-color: var(--panel-deep) transparent;
  }

  .track {
    position: relative;
    min-height: 100%;
  }

  .add-channel{display:block;width:100%;height:var(--row-h);background:var(--primary);color:var(--on-primary);text-align:left}
  .add-channel span{position:sticky;left:0;display:grid;place-items:center;width:calc(100vw - clamp(1.2rem,3vw,2rem));height:100%;font:800 1rem var(--font-display);letter-spacing:-.01em}
  .add-channel:hover{background:color-mix(in srgb,var(--primary) 88%,black)}
  @media(max-width:560px){.topbar:has(.order-bar){padding-inline:.55rem}.order-bar{gap:.25rem}.order-bar strong{font-size:.75rem}.order-bar button{padding:.55rem .58rem;font-size:.64rem}.topbar:has(.order-bar) .profile{display:none}}

  .to-now {
    position: fixed;
    bottom: clamp(1rem, 4vh, 2rem);
    left: 50%;
    transform: translateX(-50%);
    background: var(--primary);
    color: var(--on-primary);
    border-radius: var(--r-lg);
    font-family: var(--font-display);
    font-weight: 800;
    font-size: 1rem;
    padding: 1rem 1.6rem;
    box-shadow: 0 8px 26px rgba(109, 63, 199, 0.4);
    z-index: 20;
    animation: fab-pop 0.5s var(--spring);
    transition: transform 0.4s var(--spring);
  }

  .to-now:hover {
    transform: translateX(-50%) scale(1.07);
  }

  @keyframes fab-pop {
    from {
      transform: translateX(-50%) scale(0);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .guide {
      transition: none;
    }

  }

</style>
