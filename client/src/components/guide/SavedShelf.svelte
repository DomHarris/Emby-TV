<script lang="ts">
  import { savedStore, savedStatus } from '../../lib/stores/saved.svelte.js';
  import { clock } from '../../lib/stores/clock.svelte.js';
  import { openDetail } from '../../lib/stores/router.svelte.js';
  import { categoryColor } from '../../lib/categories.js';
  import { fmtRelative, fmtCountdown } from '../../lib/time.js';

  const visible = $derived(
    savedStore.items.filter((s) => savedStatus(s, clock.now) !== 'expired'),
  );

  function statusText(s: (typeof savedStore.items)[number]): string {
    if (savedStatus(s, clock.now) === 'upcoming') {
      return `airs ${fmtRelative(Date.parse(s.slotStart), clock.now)}`;
    }
    return `ready · gone in ${fmtCountdown(Date.parse(s.availableUntil) - clock.now)}`;
  }
</script>

<section class="shelf" aria-label="Saved programmes">
  <div class="shelf-label">
    <span class="bookmark" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none">
        <path d="M7 4.75c0-.97.78-1.75 1.75-1.75h6.5c.97 0 1.75.78 1.75 1.75v15.1l-5-3.08-5 3.08V4.75Z" />
      </svg>
    </span>
    <span class="label-copy">
      <strong>Saved</strong>
      <span>For later</span>
    </span>
    <em>{visible.length}/{savedStore.max}</em>
  </div>

  <div class="tray">
    {#if visible.length === 0}
      <div class="empty">
        <span class="empty-spark" aria-hidden="true">✦</span>
        <span>
          <strong>Your saved shows live here</strong>
          <small>Open an upcoming programme and save it for later.</small>
        </span>
      </div>
    {:else}
      <ul>
        {#each visible as s (s.id)}
          <li>
            <button
              class="saved"
              class:ready={savedStatus(s, clock.now) === 'available'}
              style:--ch-color={categoryColor[s.item.category]}
              onclick={() => openDetail(s.channelId, Date.parse(s.slotStart), s.item.id, s.id)}
            >
              {#if s.item.imageUrl}
                <img src="{s.item.imageUrl}&maxWidth=120" alt="" loading="lazy" />
              {:else}
                <span class="fallback" aria-hidden="true">{s.item.name.slice(0, 1)}</span>
              {/if}
              <span class="meta">
                <span class="title">{s.item.name}</span>
                <span class="status">{statusText(s)}</span>
              </span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</section>

<style>
  .shelf {
    display: grid;
    grid-template-columns: clamp(8.8rem, 13vw, 10.5rem) minmax(0, 1fr);
    gap: 0.55rem;
    height: 76px;
    margin: 0 clamp(0.6rem, 1.5vw, 1rem) 0.6rem;
  }

  .shelf-label {
    position: relative;
    display: flex;
    align-items: center;
    gap: 0.65rem;
    min-width: 0;
    padding: 0.75rem 0.85rem;
    border: 1px solid rgba(109, 63, 199, 0.14);
    border-radius: 20px;
    background: var(--primary-container);
    overflow: hidden;
  }

  .bookmark {
    display: grid;
    place-items: center;
    width: 2.25rem;
    height: 2.25rem;
    flex: 0 0 auto;
    border-radius: 13px;
    color: var(--on-primary);
    background: var(--primary);
    transform: rotate(-4deg);
    box-shadow: 0 0.35rem 0.8rem rgba(109, 63, 199, 0.2);
  }

  .bookmark svg {
    width: 1.15rem;
    height: 1.15rem;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linejoin: round;
  }

  .label-copy {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .label-copy strong {
    font-family: var(--font-display);
    font-weight: 800;
    font-size: 0.95rem;
    line-height: 1.05;
  }

  .label-copy span {
    margin-top: 0.18rem;
    font-family: var(--font-mono);
    font-size: 0.58rem;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink-soft);
  }

  .shelf-label em {
    position: absolute;
    top: 0.55rem;
    right: 0.55rem;
    display: grid;
    place-items: center;
    min-width: 1.75rem;
    height: 1.35rem;
    padding: 0 0.35rem;
    border-radius: var(--r-full);
    background: rgba(255, 255, 255, 0.66);
    color: var(--primary);
    font: 650 0.58rem/1 var(--font-mono);
    font-style: normal;
  }

  .tray {
    min-width: 0;
    height: 100%;
    border: 1px solid var(--outline);
    border-radius: 20px;
    background: color-mix(in srgb, var(--surface-bright) 88%, transparent);
    box-shadow: 0 0.45rem 1.5rem rgba(52, 32, 45, 0.035);
    overflow: hidden;
  }

  .empty {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    height: 100%;
    padding: 0 1.15rem;
    color: var(--ink);
  }

  .empty-spark {
    display: grid;
    place-items: center;
    width: 1.8rem;
    height: 1.8rem;
    flex: 0 0 auto;
    border-radius: 50%;
    background: var(--surface-container);
    color: var(--primary);
    font-size: 0.75rem;
  }

  .empty > span:last-child {
    display: flex;
    flex-direction: column;
    gap: 0.08rem;
    min-width: 0;
  }

  .empty strong {
    font-family: var(--font-display);
    font-size: 0.84rem;
    font-weight: 720;
  }

  .empty small {
    color: var(--ink-soft);
    font-size: 0.72rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  ul {
    list-style: none;
    display: flex;
    align-items: stretch;
    gap: 0.5rem;
    height: 100%;
    margin: 0;
    padding: 0.38rem;
    overflow-x: auto;
    scrollbar-width: none;
  }

  li {
    flex: 0 0 auto;
  }

  .saved {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    width: clamp(12rem, 20vw, 15.5rem);
    height: 100%;
    padding: 0.3rem 0.75rem 0.3rem 0.3rem;
    border: 1px solid color-mix(in srgb, var(--ch-color) 22%, transparent);
    border-radius: 15px;
    background: color-mix(in srgb, var(--ch-color) 10%, var(--surface-bright));
    box-shadow: inset 3px 0 0 var(--ch-color);
    text-align: left;
    overflow: hidden;
    transition:
      transform 0.35s var(--spring),
      background 0.25s ease;
  }

  .saved:hover {
    transform: translateY(-2px);
    background: color-mix(in srgb, var(--ch-color) 16%, var(--surface-bright));
  }

  .saved img,
  .fallback {
    width: 2.55rem;
    height: 100%;
    flex: 0 0 auto;
    border-radius: 11px;
  }

  .saved img {
    object-fit: cover;
  }

  .fallback {
    display: grid;
    place-items: center;
    background: var(--ch-color);
    color: var(--ink);
    font: 800 1.05rem/1 var(--font-display);
  }

  .meta {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.13rem;
    min-width: 0;
  }

  .title {
    max-width: 100%;
    font-family: var(--font-display);
    font-weight: 650;
    font-size: 0.8rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .status {
    font-family: var(--font-mono);
    font-size: 0.58rem;
    color: var(--ink-soft);
    white-space: nowrap;
  }

  .saved.ready .status {
    color: var(--c-theatre);
    font-weight: 600;
  }

  @media (max-width: 767px) {
    .shelf {
      grid-template-columns: 6.6rem minmax(0, 1fr);
      gap: 0.4rem;
      height: 66px;
    }

    .shelf-label {
      gap: 0.45rem;
      padding: 0.55rem;
      border-radius: 17px;
    }

    .bookmark {
      width: 1.9rem;
      height: 1.9rem;
      border-radius: 11px;
    }

    .label-copy span,
    .shelf-label em {
      display: none;
    }

    .tray {
      border-radius: 17px;
    }

    .empty {
      gap: 0.55rem;
      padding: 0 0.7rem;
    }

    .empty-spark {
      width: 1.55rem;
      height: 1.55rem;
    }

    .empty strong {
      font-size: 0.76rem;
    }

    .empty small {
      display: none;
    }

    .saved {
      width: 11rem;
    }
  }
</style>
