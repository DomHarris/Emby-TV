<script lang="ts">
  import { api, ApiError } from '../../lib/api/client.js';
  import { auth } from '../../lib/stores/auth.svelte.js';

  let { code, ondone }: { code: string; ondone: () => void } = $props();

  let phase = $state<'confirm' | 'working' | 'linked' | 'failed'>('confirm');
  let deviceName = $state('your TV');
  let errorText = $state('');

  async function approve() {
    phase = 'working';
    try {
      const res = await api<{ ok: boolean; deviceName: string | null }>(
        '/api/link/approve',
        { method: 'POST', body: { code } },
      );
      deviceName = res.deviceName ?? 'your TV';
      phase = 'linked';
    } catch (err) {
      errorText =
        err instanceof ApiError && err.code === 'LINK_CODE_INVALID'
          ? 'That code has expired — start again on the TV.'
          : 'Linking failed. Give it another go from the TV.';
      phase = 'failed';
    }
  }

  function dismiss() {
    const url = new URL(window.location.href);
    url.searchParams.delete('link');
    window.history.replaceState(null, '', url.toString());
    ondone();
  }
</script>

<div class="link-scrim" role="dialog" aria-modal="true" aria-label="Link a TV">
  <div class="link-card">
    {#if phase === 'confirm' || phase === 'working'}
      <p class="eyebrow">Link a TV</p>
      <h2>Sign the TV in as <strong>{auth.session?.user.name}</strong>?</h2>
      <p class="hint">Code <span class="code">{code}</span> — only approve if this matches your screen.</p>
      <div class="actions">
        <button class="primary" onclick={approve} disabled={phase === 'working'}>
          {phase === 'working' ? 'Linking…' : 'Yes, link it'}
        </button>
        <button class="ghost" onclick={dismiss} disabled={phase === 'working'}>Cancel</button>
      </div>
    {:else if phase === 'linked'}
      <p class="eyebrow">Linked</p>
      <h2>{deviceName} is signed in</h2>
      <p class="hint">You can put the phone down — the TV is ready.</p>
      <div class="actions">
        <button class="primary" onclick={dismiss}>Done</button>
      </div>
    {:else}
      <p class="eyebrow">Link a TV</p>
      <h2>That didn't work</h2>
      <p class="hint">{errorText}</p>
      <div class="actions">
        <button class="primary" onclick={dismiss}>Close</button>
      </div>
    {/if}
  </div>
</div>

<style>
  .link-scrim{position:fixed;inset:0;z-index:60;display:grid;place-items:center;padding:1.2rem;background:color-mix(in srgb, var(--ink) 42%, transparent);animation:link-in .18s ease-out both}
  .link-card{max-width:26rem;width:100%;background:var(--surface);color:var(--ink);border-radius:var(--r-lg, 1.6rem);padding:1.6rem 1.7rem 1.4rem;box-shadow:0 1.2rem 3rem color-mix(in srgb, var(--ink) 28%, transparent)}
  .eyebrow{margin:0 0 .3rem;color:var(--primary);font:700 .68rem var(--font-mono);letter-spacing:.11em;text-transform:uppercase}
  h2{margin:0 0 .55rem;font-size:1.35rem;line-height:1.2}
  .hint{margin:0 0 1.1rem;color:var(--ink-soft)}
  .code{font:700 .95rem var(--font-mono);letter-spacing:.14em;background:var(--primary-container);color:var(--ink);border-radius:.5rem;padding:.1rem .45rem}
  .actions{display:flex;gap:.6rem;flex-wrap:wrap}
  button{border:0;border-radius:999px;padding:.65rem 1.25rem;font:700 .9rem inherit;cursor:pointer}
  button.primary{background:var(--primary);color:var(--on-primary, #fff)}
  button.ghost{background:transparent;color:var(--ink-soft)}
  button:disabled{opacity:.6;cursor:default}
  @keyframes link-in{from{opacity:0;transform:translateY(.4rem)}}
  @media(prefers-reduced-motion:reduce){.link-scrim{animation:none}}
</style>
