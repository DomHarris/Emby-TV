<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { api } from '../lib/api/client.js';
  import type { ItemDetail } from '../lib/api/types.js';
  import { clock } from '../lib/stores/clock.svelte.js';
  import { closeDetail } from '../lib/stores/router.svelte.js';
  import {
    savedStore,
    saveOccurrence,
    removeSaved,
    findSaved,
    savedStatus,
  } from '../lib/stores/saved.svelte.js';
  import { categoryColor } from '../lib/categories.js';
  import { fmtTime, fmtDuration } from '../lib/time.js';
  import DevicePicker from '../components/detail/DevicePicker.svelte';
  import { announce } from '../components/shared/Announcer.svelte';
  import { shapeClip } from '../lib/shapes.js';
  import { gsap, motionOK } from '../lib/motion/gsap.js';

  let {
    itemId,
    channelId,
    startMs,
    savedId,
    active = false,
    onsettled,
  }: {
    itemId: string;
    channelId: string;
    startMs: number;
    savedId: number | null;
    active?: boolean;
    onsettled?: () => void;
  } = $props();

  let detail = $state<ItemDetail | null>(null);
  let loadError = $state(false);
  let saveMessage = $state('');
  let root = $state<HTMLElement | null>(null);
  let backBtn = $state<HTMLElement | null>(null);

  // The slot the user came from. On random-episode channels its duration is
  // the episode's real runtime, not the series' median — so derive the end
  // from the airing itself whenever we can find it.
  const airing = $derived(
    detail?.airings.find((a) => a.channelId === channelId && Date.parse(a.start) === startMs),
  );
  const endMs = $derived(
    airing ? Date.parse(airing.end) : detail ? startMs + detail.runtimeSeconds * 1000 : startMs,
  );
  const savedRow = $derived(
    savedId !== null ? savedStore.items.find((s) => s.id === savedId) : undefined,
  );
  const mySaved = $derived(savedRow ?? (detail ? findSaved(itemId, new Date(startMs).toISOString()) : undefined));

  type Status = 'airing' | 'future' | 'past' | 'catchup';
  const status = $derived.by<Status>(() => {
    if (mySaved && savedStatus(mySaved, clock.now) === 'available') return 'catchup';
    if (clock.now < startMs) return 'future';
    if (clock.now < endMs) return 'airing';
    return 'past';
  });

  const color = $derived(detail ? categoryColor[detail.category] : 'var(--ink)');
  const canSave = $derived(savedStore.items.length < savedStore.max);

  onMount(() => {
    let cancelled = false;
    void (async () => {
      try {
        const value = await api<ItemDetail>(`/api/items/${itemId}`);
        if (!cancelled) detail = value;
      } catch {
        if (!cancelled) loadError = true;
      } finally {
        await tick();
        if (!cancelled) onsettled?.();
      }
    })();

    document.title = 'Emby Guide';

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeDetail();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      cancelled = true;
      window.removeEventListener('keydown', onKey);
      // Return focus to the originating guide block if it's still rendered.
      (
        document.querySelector<HTMLElement>(`[data-ch="${channelId}"][data-start="${startMs}"]`) ??
        undefined
      )?.focus();
    };
  });

  $effect(() => {
    const show = active;
    const element = root;
    if (!element) return;
    if (!show) {
      gsap.set(element, { autoAlpha: 0 });
      return;
    }
    if (!motionOK()) {
      gsap.set(element, { autoAlpha: 1 });
      backBtn?.focus();
      return;
    }
    const ctx = gsap.context(() => {
      const timeline = gsap.timeline({ defaults: { ease: 'power3.out' } });
      gsap.set(element, { autoAlpha: 1 });
      timeline
        .from('.back', { x: -18, opacity: 0, duration: .38 }, 0)
        .from('.backdrop, .color-wash', { opacity: 0, duration: .4 }, 0)
        .from(
          '.poster, .info, .skeleton, .load-error',
          { y: 28, opacity: 0, stagger: .07, duration: .52 },
          .08,
        );
    }, element);
    backBtn?.focus();
    return () => ctx.revert();
  });

  async function toggleSave() {
    saveMessage = '';
    if (mySaved) {
      await removeSaved(mySaved.id);
      announce('Removed from saved');
      return;
    }
    const res = await saveOccurrence(itemId, channelId, new Date(startMs).toISOString());
    if (res.ok) {
      announce(`Saved — ${savedStore.items.length} of ${savedStore.max}`);
    } else if (res.code === 'LIMIT_REACHED') {
      saveMessage = 'Your saved list is full — remove something first.';
    } else if (res.code === 'SLOT_IN_PAST') {
      saveMessage = 'Too late — this one has already started.';
    } else {
      saveMessage = `Couldn't save that just now. Try again?`;
    }
  }
</script>

<article
  class="detail"
  class:active
  bind:this={root}
  data-detail-view
  style:--ch-color={color}
>
  {#if detail?.backdropUrl}
    <div class="backdrop" aria-hidden="true">
      <img src="{detail.backdropUrl}&maxWidth=1800" alt="" />
    </div>
  {/if}
  <div class="color-wash" aria-hidden="true"></div>
  <div class="ambient" aria-hidden="true">
    <i class="orbit o1" style:clip-path={shapeClip(2)}></i>
    <i class="orbit o2" style:clip-path={shapeClip(5)}></i>
    <i class="orbit o3" style:clip-path={shapeClip(0)}></i>
  </div>

  <button class="back" bind:this={backBtn} onclick={() => closeDetail()}>
    <span aria-hidden="true">←</span> Back to guide
  </button>

  {#if loadError}
    <p class="load-error">Couldn't load this one. <button class="retry" onclick={() => location.reload()}>Reload</button></p>
  {:else if detail}
    <div class="layout">
      {#if detail.imageUrl}
        <figure class="poster cascade">
          <img src="{detail.imageUrl}&maxWidth=600" alt="" />
        </figure>
      {/if}

      <div class="info">
        <h1 class="title cascade">{detail.performer ?? detail.name}</h1>
        {#if detail.performer && detail.title}
          <p class="subtitle cascade">{detail.title}</p>
        {/if}

        <p class="meta cascade">
          {#if detail.year}<span>{detail.year}</span>{/if}
          <span>{fmtDuration(detail.runtimeSeconds)}</span>
          {#each detail.genres.slice(0, 3) as g (g)}<span>{g}</span>{/each}
        </p>

        {#if airing?.episode}
          <section class="nextup cascade" aria-label="On this channel">
            <p class="nextup-label">On this channel</p>
            <p class="nextup-title">
              {#if airing.episode.season !== null}
                <span class="nextup-num">S{airing.episode.season} · E{airing.episode.number}</span>
              {/if}
              <strong>{airing.episode.name}</strong>
            </p>
            {#if airing.episode.overview}
              <p class="nextup-overview">{airing.episode.overview}</p>
            {/if}
          </section>
        {:else if detail.nextUp}
          <section class="nextup cascade" aria-label="Your next episode">
            <p class="nextup-label">Your next episode</p>
            <p class="nextup-title">
              {#if detail.nextUp.season !== null}
                <span class="nextup-num">S{detail.nextUp.season} · E{detail.nextUp.episode}</span>
              {/if}
              <strong>{detail.nextUp.name}</strong>
            </p>
            {#if detail.nextUp.overview}
              <p class="nextup-overview">{detail.nextUp.overview}</p>
            {/if}
          </section>
        {/if}

        {#if detail.overview}
          <div class="story cascade">
            <p class="story-label">The story</p>
            <p class="overview">{detail.overview}</p>
          </div>
        {/if}

        <div class="actions cascade">
          {#if status === 'airing' || status === 'catchup'}
            <DevicePicker
              {itemId}
              {startMs}
              channelId={status === 'airing' ? channelId : null}
              savedId={status === 'catchup' ? (mySaved?.id ?? null) : null}
            />
          {:else if status === 'future'}
            <button
              class="save"
              class:saved={!!mySaved}
              disabled={!mySaved && !canSave}
              onclick={toggleSave}
            >
              {mySaved ? '✓ Saved for later' : 'Save for later'}
            </button>
            <span class="save-count">{savedStore.items.length} of {savedStore.max} saved</span>
            {#if !mySaved && !canSave}
              <p class="save-note">Your saved list is full — remove something first.</p>
            {/if}
            {#if saveMessage}<p class="save-note" role="alert">{saveMessage}</p>{/if}
          {:else}
            <p class="aired">This aired at {fmtTime(startMs)} — it's gone now.</p>
          {/if}
        </div>
      </div>
    </div>
  {:else}
    <div class="layout"><div class="skeleton"></div></div>
  {/if}
</article>

<style>
  .detail {
    position: fixed;
    inset: 0;
    background: linear-gradient(
      to bottom,
      color-mix(in oklab, var(--ch-color) 20%, var(--surface)),
      var(--surface) 55vh
    );
    overflow-y: auto;
    z-index: 30;
    visibility: hidden;
    opacity: 0;
  }

  .detail.active{visibility:visible;opacity:1}

  .back {
    position: sticky;
    top: clamp(0.8rem, 2vh, 1.4rem);
    margin: clamp(1rem, 3vh, 2rem) 0 0 clamp(1.4rem, 5vw, 3.4rem);
    font-family: var(--font-display);
    font-weight: 800;
    font-size: 1rem;
    padding: 0.6rem 1.2rem;
    border-radius: var(--r-full);
    background: var(--surface-bright);
    box-shadow: 0 4px 16px rgba(52, 32, 45, 0.14);
    z-index: 3;
    transition: transform 0.4s var(--spring);
  }

  .back:hover {
    transform: scale(1.06);
  }

  .layout {
    display: flex;
    gap: clamp(1.6rem, 4vw, 3.5rem);
    padding: clamp(1.2rem, 4vh, 3rem) clamp(2rem, 6vw, 5rem) 4rem clamp(2.4rem, 6vw, 5rem);
    max-width: 74rem;
  }

  .poster {
    margin: 0;
    flex-shrink: 0;
    width: clamp(9rem, 24vw, 19rem);
  }

  .poster img {
    width: 100%;
    aspect-ratio: 2 / 3;
    object-fit: cover;
    /* Asymmetric M3 corners: one big scooped corner, three soft ones */
    border-radius: var(--r-xl) var(--r-md) var(--r-md) var(--r-md);
    box-shadow: 0 18px 44px rgba(52, 32, 45, 0.3);
  }

  .info {
    min-width: 0;
    flex: 1;
  }

  .title {
    font-family: var(--font-display);
    font-size: clamp(2rem, 6vw, 4.2rem);
    font-weight: 800;
    line-height: 0.98;
    letter-spacing: -0.02em;
    margin: 0 0 0.4rem;
  }

  .subtitle {
    font-family: var(--font-display);
    font-size: clamp(1.2rem, 3vw, 1.8rem);
    font-weight: 600;
    color: var(--ink-soft);
    margin: 0 0 0.6rem;
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 1rem 0 0;
  }

  /* Assist-chip treatment for year / runtime / genres */
  .meta span {
    padding: 0.35rem 0.9rem;
    border-radius: var(--r-full);
    background: var(--surface-bright);
    box-shadow: 0 2px 8px rgba(52, 32, 45, 0.08);
    font-family: var(--font-mono);
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--ink);
  }

  .nextup {
    margin: 1.4rem 0 0;
    padding: 1.1rem 1.3rem 1.2rem;
    border-radius: var(--r-lg) var(--r-lg) var(--r-lg) var(--r-sm);
    background: var(--primary-container);
    color: var(--ink);
  }

  .nextup-label {
    margin: 0 0 0.45rem;
    font-family: var(--font-mono);
    font-size: 0.7rem;
    font-weight: 700;
    letter-spacing: 0.13em;
    text-transform: uppercase;
    color: var(--primary);
  }

  .nextup-title {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0.3rem 0.7rem;
    margin: 0;
  }

  .nextup-num {
    font-family: var(--font-mono);
    font-size: 0.82rem;
    font-weight: 700;
    color: var(--primary);
    white-space: nowrap;
  }

  .nextup-title strong {
    font-family: var(--font-display);
    font-size: 1.35rem;
    font-weight: 800;
    line-height: 1.15;
    color: var(--ink);
  }

  .nextup-overview {
    margin: 0.55rem 0 0;
    font-size: 0.95rem;
    line-height: 1.55;
    max-width: 58ch;
    color: color-mix(in oklab, var(--ink) 82%, var(--primary-container));
  }

  .overview {
    font-size: 1.05rem;
    line-height: 1.65;
    max-width: 62ch;
    margin: 1.2rem 0 0;
    color: color-mix(in oklab, var(--ink) 88%, var(--paper));
  }

  .actions {
    margin-top: clamp(1.6rem, 4vh, 2.6rem);
  }

  .save {
    font-family: var(--font-display);
    font-size: 1.2rem;
    font-weight: 800;
    color: var(--primary);
    background: var(--primary-container);
    padding: 0.85rem 1.8rem;
    border-radius: var(--r-full);
    transition:
      background 0.3s ease,
      color 0.3s ease,
      transform 0.45s var(--spring),
      border-radius 0.45s var(--spring);
  }

  .save:hover:not(:disabled) {
    transform: scale(1.05);
    border-radius: var(--r-md);
  }

  .save.saved {
    background: var(--primary);
    color: var(--on-primary);
  }

  .save:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .save-count {
    font-family: var(--font-mono);
    font-size: 0.78rem;
    color: var(--ink-soft);
    margin-left: 1rem;
  }

  .save-note {
    color: var(--on-air);
    margin: 0.8rem 0 0;
  }

  .aired {
    font-size: 1.1rem;
    color: var(--ink-soft);
  }

  .load-error {
    padding: 4rem;
    text-align: center;
  }

  .retry {
    text-decoration: underline;
    font-weight: 700;
  }

  .skeleton {
    height: 50vh;
    width: 100%;
    background: var(--panel);
    opacity: 0.5;
    border-radius: 4px;
  }

  @media (max-width: 767px) {
    .layout {
      padding-top: 1rem;
    }

    .poster {
      width: 8.4rem;
    }

    .title {
      font-size: clamp(1.7rem, 8vw, 2.4rem);
    }

    .layout {
      flex-direction: row;
      flex-wrap: wrap;
    }

    .info {
      flex-basis: 55%;
    }

    .overview {
      flex-basis: 100%;
    }
  }

  /* Backdrop-led detail composition. These rules intentionally sit last so
     the view reads as one cinematic surface at every breakpoint. */
  .detail {
    isolation: isolate;
    background: var(--surface);
  }

  .backdrop {
    position: fixed;
    z-index: -3;
    inset: 0 0 auto auto;
    width: min(76vw, 78rem);
    height: min(82vh, 54rem);
    opacity: 0.3;
    overflow: hidden;
    -webkit-mask-image: linear-gradient(to left, #000 58%, transparent 100%), linear-gradient(to bottom, #000 70%, transparent 100%);
    -webkit-mask-composite: source-in;
    mask-image: linear-gradient(to left, #000 58%, transparent 100%), linear-gradient(to bottom, #000 70%, transparent 100%);
    mask-composite: intersect;
  }

  .backdrop img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: center 24%;
    transform: scale(1.04);
    animation: backdrop-drift 18s ease-in-out infinite alternate;
  }

  .color-wash {
    position: fixed;
    z-index: -4;
    inset: 0;
    background:
      radial-gradient(circle at 12% 14%, color-mix(in oklab, var(--ch-color) 34%, transparent), transparent 34rem),
      linear-gradient(135deg, color-mix(in oklab, var(--ch-color) 12%, var(--surface)), var(--surface) 58%);
  }

  .ambient {
    position: fixed;
    z-index: -2;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
  }

  .orbit {
    position: absolute;
    display: block;
    background: var(--ch-color);
    opacity: 0.11;
  }

  .o1 {
    width: 11rem;
    height: 11rem;
    left: -3rem;
    bottom: 5%;
    animation: orbit-cw 31s linear infinite;
  }

  .o2 {
    width: 5rem;
    height: 5rem;
    right: 5%;
    bottom: 11%;
    animation: orbit-ccw 17s linear infinite;
  }

  .o3 {
    width: 3rem;
    height: 3rem;
    left: 42%;
    top: 6%;
    animation: orbit-cw 11s linear infinite;
  }

  .back {
    position: fixed;
    top: clamp(1rem, 2.5vh, 1.6rem);
    left: clamp(1rem, 3vw, 2.6rem);
    margin: 0;
    display: inline-flex;
    align-items: center;
    gap: 0.55rem;
    padding: 0.7rem 1.15rem 0.7rem 0.85rem;
    border: 1px solid color-mix(in oklab, var(--ch-color) 30%, var(--outline));
    background: color-mix(in oklab, var(--surface-bright) 88%, transparent);
    backdrop-filter: blur(16px);
  }

  .back span {
    display: grid;
    place-items: center;
    width: 1.8rem;
    height: 1.8rem;
    border-radius: 50%;
    background: var(--ch-color);
  }

  .layout {
    position: relative;
    z-index: 1;
    display: grid;
    grid-template-columns: clamp(15rem, 25vw, 21rem) minmax(0, 1fr);
    align-items: center;
    gap: clamp(2rem, 5vw, 5rem);
    min-height: 100dvh;
    max-width: 88rem;
    margin: 0 auto;
    padding: clamp(6.7rem, 12vh, 8.5rem) clamp(1.5rem, 6vw, 6rem) clamp(3rem, 8vh, 5rem);
  }

  .poster {
    width: 100%;
    transform: rotate(-1.8deg);
    transition: transform 0.7s var(--spring-soft);
  }

  .poster:hover {
    transform: rotate(0deg) translateY(-8px) scale(1.018);
  }

  .poster img {
    border-radius: 3.1rem 1.2rem 3.1rem 1.2rem;
    box-shadow:
      0 2rem 5rem rgba(52, 32, 45, 0.28),
      1rem 1rem 0 color-mix(in oklab, var(--ch-color) 28%, transparent);
  }

  .info {
    padding: clamp(1.7rem, 4vw, 3.25rem);
    border: 1px solid color-mix(in oklab, var(--ch-color) 22%, var(--outline));
    border-radius: 2.5rem 2.5rem 2.5rem 0.9rem;
    background: color-mix(in oklab, var(--surface-bright) 88%, transparent);
    box-shadow: 0 2rem 6rem rgba(52, 32, 45, 0.12);
    backdrop-filter: blur(22px) saturate(1.08);
  }

  .title {
    max-width: 15ch;
    font-size: clamp(2.5rem, 5.7vw, 5.2rem);
    line-height: 0.93;
    letter-spacing: -0.055em;
  }

  .meta span {
    border: 1px solid var(--outline);
    box-shadow: none;
  }

  .story {
    margin-top: 1.5rem;
    padding-top: 1.2rem;
    border-top: 1px solid var(--outline);
  }

  .story-label {
    margin: 0 0 0.55rem;
    font-family: var(--font-mono);
    font-size: 0.7rem;
    font-weight: 700;
    letter-spacing: 0.13em;
    text-transform: uppercase;
    color: var(--ch-color);
  }

  .overview {
    margin: 0;
    font-size: clamp(0.98rem, 1.35vw, 1.08rem);
    line-height: 1.62;
  }

  .actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.8rem;
  }

  @keyframes backdrop-drift {
    to { transform: scale(1.1) translate3d(-1.5%, 1%, 0); }
  }

  @keyframes orbit-cw {
    to { transform: rotate(360deg); }
  }

  @keyframes orbit-ccw {
    to { transform: rotate(-360deg); }
  }

  @media (max-width: 767px) {
    .backdrop {
      width: 100vw;
      height: 58vh;
      opacity: 0.24;
      -webkit-mask-image: linear-gradient(to bottom, #000 30%, transparent 100%);
      mask-image: linear-gradient(to bottom, #000 30%, transparent 100%);
    }

    .back {
      top: 0.8rem;
      left: 0.8rem;
      font-size: 0.86rem;
    }

    .layout {
      display: block;
      min-height: 100dvh;
      padding: 6.7rem 1rem 3rem;
    }

    .poster {
      width: min(58vw, 14rem);
      margin: 0 auto;
    }

    .poster img {
      box-shadow:
        0 1.6rem 3.5rem rgba(52, 32, 45, 0.25),
        0.7rem 0.7rem 0 color-mix(in oklab, var(--ch-color) 25%, transparent);
    }

    .info {
      position: relative;
      margin-top: 2.7rem;
      padding: 1.55rem 1.3rem 1.8rem;
      border-radius: 2rem 2rem 2rem 0.75rem;
      background: color-mix(in oklab, var(--surface-bright) 94%, transparent);
    }

    .title {
      max-width: none;
      font-size: clamp(2rem, 11vw, 3rem);
    }

    .subtitle {
      font-size: 1.12rem;
    }

    .meta span {
      padding: 0.32rem 0.72rem;
      font-size: 0.72rem;
    }

    .story {
      margin-top: 1.25rem;
    }

    .overview {
      font-size: 1rem;
      line-height: 1.58;
    }

    .actions {
      margin-top: 1.6rem;
    }

    .save {
      width: 100%;
    }

    .save-count {
      margin-left: 0;
    }

    .o1 {
      width: 8rem;
      height: 8rem;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .backdrop img,
    .orbit,
    .poster {
      transition: none;
    }
  }
</style>
