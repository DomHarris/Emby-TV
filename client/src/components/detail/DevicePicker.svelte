<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from '../../lib/api/client.js';
  import type { CastTarget } from '../../lib/api/types.js';
  import { announce } from '../shared/Announcer.svelte';
  import { gsap, motionOK } from '../../lib/motion/gsap.js';

  let {
    itemId,
    channelId,
    savedId,
    startMs,
  }: {
    itemId: string;
    channelId: string | null;
    savedId: number | null;
    startMs: number;
  } = $props();

  let targets = $state<CastTarget[] | null>(null);
  let error = $state('');
  let playing = $state('');
  let busy = $state('');
  let playFromBeginning = $state(true);
  let keepChannelPlaying = $state(true);
  let now = $state(Date.now());
  let root = $state<HTMLElement | null>(null);

  const startLabel = $derived(
    playFromBeginning ? 'Play from beginning' : `Play from ${formatElapsed(now - startMs)}`,
  );

  onMount(() => {
    const timer = window.setInterval(() => (now = Date.now()), 1_000);
    return () => window.clearInterval(timer);
  });

  function formatElapsed(milliseconds: number): string {
    const totalSeconds = Math.max(0, Math.floor(milliseconds / 1_000));
    const hours = Math.floor(totalSeconds / 3_600);
    const minutes = Math.floor((totalSeconds % 3_600) / 60);
    const seconds = totalSeconds % 60;
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  $effect(() => {
    const q = savedId !== null ? `savedId=${savedId}` : `channelId=${channelId}`;
    api<{ targets: CastTarget[] }>(`/api/items/${itemId}/play-targets?${q}`)
      .then((res) => (targets = res.targets))
      .catch(() => {
        targets = [];
        error = `Couldn't look for devices. You can still play in the browser.`;
      });
  });

  $effect(() => {
    if (targets !== null && motionOK() && root) {
      gsap.from(root.querySelectorAll('button'), {
        y: 8,
        opacity: 0,
        stagger: 0.05,
        duration: 0.3,
        ease: 'power2.out',
      });
    }
  });

  async function play(target: { type: 'session'; sessionId: string } | { type: 'web' }, name: string) {
    error = '';
    playing = '';
    busy = target.type === 'web' ? 'web' : target.sessionId;
    // Reserve a tab while this click still has user activation. Opening it after
    // the API request makes popup blockers discard the Emby web player.
    const webPlayer = target.type === 'web' ? window.open('about:blank', '_blank') : null;
    try {
      const res = await api<{ ok: boolean; webUrl?: string }>('/api/play', {
        method: 'POST',
        body: {
          itemId,
          channelId: channelId ?? undefined,
          savedId: savedId ?? undefined,
          playFromBeginning,
          follow: channelId !== null && target.type === 'session' ? keepChannelPlaying : undefined,
          target,
        },
      });
      if (target.type === 'web') {
        if (!res.webUrl) throw new Error('Web player URL missing');
        if (webPlayer) {
          webPlayer.location.href = res.webUrl;
          playing = 'Opened in a new tab';
        } else {
          // A browser that blocks new tabs can still start playback here.
          window.location.assign(res.webUrl);
          playing = 'Opening Emby web player';
        }
      } else {
        playing =
          channelId !== null && keepChannelPlaying
            ? `Playing on ${name} — staying tuned to this channel`
            : `Playing on ${name}`;
      }
      announce(playing);
    } catch {
      webPlayer?.close();
      error = `Couldn't start playback on ${name}. Is it still awake?`;
    } finally {
      busy = '';
    }
  }
</script>

<section class="play-section" bind:this={root} aria-labelledby="play-heading">
  <h2 id="play-heading">PLAY</h2>

  {#if channelId !== null}
    <label class="start-option">
      <input type="checkbox" bind:checked={playFromBeginning} />
      <span>{startLabel}</span>
    </label>
    <label class="start-option">
      <input type="checkbox" bind:checked={keepChannelPlaying} />
      <span>Keep the channel playing after this programme</span>
    </label>
  {/if}

  <div class="play-targets" aria-label="Playback devices">
    {#if targets === null}
      <span class="loading" role="status">Finding devices…</span>
    {:else}
      {#each targets as t (t.sessionId)}
        <button
          class="target-button"
          disabled={busy !== ''}
          aria-busy={busy === t.sessionId}
          aria-label={`${t.deviceName}${t.client ? `, ${t.client}` : ''}`}
          title={`${t.client}${t.userName ? ` · ${t.userName}` : ''}`}
          onclick={() => play({ type: 'session', sessionId: t.sessionId }, t.deviceName)}
        >
          <span class="device">{t.deviceName}</span>
          <span class="client">{t.client}</span>
        </button>
      {/each}
      <button
        class="target-button browser"
        disabled={busy !== ''}
        aria-busy={busy === 'web'}
        aria-label="This browser, Emby web player"
        onclick={() => play({ type: 'web' }, 'browser')}
      >
        <span class="device">This browser</span>
        <span class="client">Emby web player</span>
      </button>
    {/if}
  </div>
</section>

{#if targets?.length === 0 && !error}
  <p class="quiet">No other Emby devices are awake; browser playback is still available.</p>
{/if}
{#if playing}<p class="confirm" role="status">{playing}</p>{/if}
{#if error}<p class="error" role="alert">{error}</p>{/if}

<style>
  .play-section {
    width: min(100%, 32rem);
  }

  h2 {
    margin: 0 0 0.8rem;
    color: var(--ink-soft);
    font-family: var(--font-mono);
    font-size: 0.8rem;
    font-weight: 750;
    letter-spacing: 0.14em;
  }

  .start-option {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    width: fit-content;
    margin: 0 0 1rem;
    color: var(--ink);
    font-family: var(--font-display);
    font-size: 0.95rem;
    font-weight: 700;
    cursor: pointer;
  }

  .start-option input {
    width: 1.1rem;
    height: 1.1rem;
    margin: 0;
    accent-color: var(--ch-color);
  }

  .play-targets {
    display: grid;
    gap: 0.65rem;
    width: 100%;
  }

  .loading {
    color: var(--ink-soft);
    font-family: var(--font-display);
    font-weight: 700;
  }

  .target-button {
    display: grid;
    grid-template-rows: auto auto;
    align-items: baseline;
    row-gap: 0.18rem;
    width: 100%;
    padding: 0.9rem 1.1rem;
    border: 2px solid color-mix(in oklab, var(--ch-color) 48%, var(--outline));
    border-radius: var(--r-md) var(--r-md) var(--r-md) var(--r-sm);
    background: color-mix(in oklab, var(--ch-color) 13%, var(--surface-bright));
    color: var(--ink);
    text-align: left;
    font-family: var(--font-display);
    box-shadow: 0 4px 12px rgba(52, 32, 45, 0.08);
    transition: transform 0.35s var(--spring), background 0.2s ease, box-shadow 0.2s ease;
  }

  .target-button.browser {
    background: var(--surface-bright);
  }

  .target-button:hover:not(:disabled) {
    transform: translateX(4px);
    background: color-mix(in oklab, var(--ch-color) 23%, var(--surface-bright));
    box-shadow: -4px 5px 0 color-mix(in oklab, var(--ch-color) 25%, transparent);
  }

  .target-button:active:not(:disabled) {
    transform: scale(0.96);
  }

  .target-button:disabled {
    cursor: wait;
    opacity: 0.55;
  }

  .device {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 1.04rem;
    font-weight: 800;
  }

  .client {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ink-soft);
    font-family: var(--font-mono);
    font-size: 0.68rem;
  }

  .confirm {
    margin: 0.7rem 0 0;
    font-family: var(--font-display);
    font-weight: 700;
    font-size: 0.92rem;
    color: var(--c-theatre);
  }

  .quiet,
  .error {
    margin: 0.65rem 0 0;
    font-size: 0.82rem;
  }

  .quiet {
    color: var(--ink-soft);
  }

  .error {
    color: var(--on-air);
  }

  @media (max-width: 640px) {
    .target-button {
      padding-inline: 0.9rem;
    }
  }
</style>
