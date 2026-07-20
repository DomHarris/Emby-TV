<script lang="ts">
  import { onMount } from 'svelte';
  import { ApiError } from '../lib/api/client.js';
  import { completeSetup, loadSetup, setup } from '../lib/stores/setup.svelte.js';

  let serverUrl = $state('');
  let apiKey = $state('');
  let showKey = $state(false);
  let busy = $state(false);
  let error = $state('');

  onMount(() => {
    serverUrl = setup.serverUrl;
  });

  async function submit(): Promise<void> {
    if (busy) return;
    busy = true;
    error = '';
    try {
      await completeSetup(serverUrl, setup.needsApiKey ? apiKey : undefined);
    } catch (err) {
      busy = false;
      if (!(err instanceof ApiError)) {
        error = 'Something went wrong while saving the connection.';
        return;
      }
      error = {
        INVALID_SERVER_URL: 'Enter the full Emby address, including http:// or https://.',
        API_KEY_REQUIRED: 'Enter an admin API key from Emby.',
        INVALID_API_KEY: 'Emby rejected that key. Generate a new API key from an administrator account.',
        EMBY_UNREACHABLE: 'The guide could not reach that address. Check the address and that Emby is running.',
        EMBY_REJECTED: 'Emby responded, but the connection could not be verified.',
      }[err.code] ?? 'The connection could not be saved.';
    }
  }
</script>

<svelte:head>
  <title>Connect Emby · Emby Guide</title>
  <meta name="theme-color" content="#FFF4E9" />
</svelte:head>

<main>
  <div class="orb orb-one" aria-hidden="true"></div>
  <div class="orb orb-two" aria-hidden="true"></div>

  {#if setup.status === 'error'}
    <section class="setup-card connection-error" aria-labelledby="setup-title">
      <span class="eyebrow">Emby Guide</span>
      <h1 id="setup-title">The guide server isn’t answering.</h1>
      <p>Make sure the backend is running, then try once more.</p>
      <button class="primary" type="button" onclick={() => void loadSetup()}>Try again</button>
    </section>
  {:else}
    <section class="setup-card" aria-labelledby="setup-title">
      <div class="mark" aria-hidden="true">
        <span></span><span></span><span></span>
      </div>
      <span class="eyebrow">One quick setup</span>
      <h1 id="setup-title">Where does your Emby live?</h1>
      <p class="intro">Connect this guide to your server. These details stay on the machine running the guide.</p>

      <form onsubmit={(event) => { event.preventDefault(); void submit(); }}>
        <label for="server-url">
          <span>Server address</span>
          <small>The address this machine uses to reach Emby</small>
        </label>
        <div class="control url-control">
          <span aria-hidden="true">◎</span>
          <!-- svelte-ignore a11y_autofocus -->
          <input
            id="server-url"
            type="url"
            bind:value={serverUrl}
            placeholder="http://192.168.1.20:8096"
            autocomplete="url"
            spellcheck="false"
            disabled={busy}
            required
            autofocus
          />
        </div>

        {#if setup.needsApiKey}
          <label for="api-key">
            <span>Admin API key</span>
            <small>In Emby: Settings → Advanced → API Keys → New API Key</small>
          </label>
          <div class="control">
            <span aria-hidden="true">✦</span>
            <input
              id="api-key"
              type={showKey ? 'text' : 'password'}
              bind:value={apiKey}
              placeholder="Paste the generated key"
              autocomplete="off"
              spellcheck="false"
              disabled={busy}
              required
            />
            <button
              class="reveal"
              type="button"
              aria-label={showKey ? 'Hide API key' : 'Show API key'}
              aria-pressed={showKey}
              disabled={busy}
              onclick={() => (showKey = !showKey)}
            >{showKey ? 'Hide' : 'Show'}</button>
          </div>
          <p class="key-help">
            The guide backend uses this key to read the shared library, list profiles and playback devices,
            proxy protected artwork, and keep the schedule current. Everyone still signs in with their own
            Emby profile; they never receive or enter this key.
          </p>
        {/if}

        {#if error}<p class="form-error" role="alert">{error}</p>{/if}

        <button class="primary" type="submit" disabled={busy || !serverUrl.trim() || (setup.needsApiKey && !apiKey.trim())}>
          {busy ? 'Checking connection…' : 'Connect Emby'}
          {#if !busy}<span aria-hidden="true">→</span>{/if}
        </button>
      </form>

      <p class="privacy"><span aria-hidden="true">●</span> The API key is encrypted by the guide server and is never sent to browsers again.</p>
    </section>
  {/if}
</main>

<style>
  main{position:relative;min-height:100dvh;display:grid;place-items:center;padding:clamp(1.25rem,4vw,3rem);overflow:hidden;background:var(--surface)}
  main::before{content:"";position:absolute;inset:0;background-image:radial-gradient(color-mix(in oklab,var(--ink) 11%,transparent) 1px,transparent 1px);background-size:23px 23px;mask-image:linear-gradient(to bottom,black,transparent 72%);opacity:.34}
  .orb{position:absolute;border-radius:44% 56% 61% 39%/47% 38% 62% 53%;filter:saturate(1.05);animation:drift 11s ease-in-out infinite alternate}
  .orb-one{width:clamp(14rem,32vw,29rem);aspect-ratio:1;left:-8rem;top:-7rem;background:color-mix(in oklab,var(--c-anime) 70%,var(--surface))}
  .orb-two{width:clamp(11rem,25vw,23rem);aspect-ratio:1;right:-6rem;bottom:-7rem;background:color-mix(in oklab,var(--c-movies) 75%,var(--surface));animation-direction:alternate-reverse}
  .setup-card{position:relative;z-index:1;width:min(35rem,100%);padding:clamp(1.7rem,5vw,3.2rem);border:1px solid color-mix(in oklab,var(--primary) 13%,var(--outline));border-radius:2.5rem 2.5rem 2.5rem .9rem;background:color-mix(in oklab,var(--surface-bright) 91%,transparent);box-shadow:0 2rem 6rem rgba(52,32,45,.14);backdrop-filter:blur(20px)}
  .mark{display:flex;align-items:center;gap:.28rem;width:max-content;margin-bottom:1.4rem;transform:rotate(-8deg)}
  .mark span{display:block;width:1.15rem;height:1.15rem;border-radius:50% 45% 54% 42%;background:var(--c-tv)}
  .mark span:nth-child(2){width:1.65rem;height:1.65rem;background:var(--primary)}
  .mark span:nth-child(3){background:var(--c-standup)}
  .eyebrow{display:block;margin-bottom:.5rem;color:var(--primary);font:750 .7rem var(--font-mono);letter-spacing:.14em;text-transform:uppercase}
  h1{max-width:25rem;margin:0;font:750 clamp(2.2rem,7vw,4rem)/.96 var(--font-display);letter-spacing:-.06em}
  .intro{max-width:29rem;margin:1rem 0 2rem;color:var(--ink-soft);font-size:1.02rem}
  form{display:grid;gap:.75rem}
  label{display:flex;align-items:baseline;justify-content:space-between;gap:1rem;margin-top:.55rem;font:750 .88rem var(--font-display)}
  label small{color:var(--ink-soft);font:500 .64rem var(--font-mono);text-align:right}
  .control{display:flex;align-items:center;gap:.7rem;min-width:0;padding:.15rem .85rem;border:2px solid var(--outline);border-radius:1rem 1rem 1rem .35rem;background:var(--surface-bright);transition:border-color .2s ease,box-shadow .2s ease,border-radius .35s var(--spring)}
  .control:focus-within{border-color:var(--primary);border-radius:1.35rem;box-shadow:0 .7rem 2.2rem color-mix(in srgb,var(--primary) 13%,transparent)}
  .control>span{flex:0 0 auto;color:var(--primary);font-weight:800}
  input{width:100%;min-width:0;padding:.9rem 0;border:0;outline:0;background:transparent;font:650 .96rem var(--font-display)}
  input::placeholder{color:var(--ink-faint)}
  .reveal{flex:0 0 auto;padding:.4rem;color:var(--primary);font:750 .66rem var(--font-mono);text-transform:uppercase}
  .primary{display:flex;align-items:center;justify-content:center;gap:.8rem;width:100%;margin-top:.85rem;padding:1rem 1.25rem;border-radius:1.1rem 1.1rem 1.1rem .38rem;background:var(--primary);color:var(--on-primary);font:750 1rem var(--font-display);box-shadow:0 .75rem 0 var(--primary-container);transition:transform .25s var(--spring),box-shadow .25s ease}
  .primary:not(:disabled):hover{transform:translateY(-2px);box-shadow:0 .9rem 0 var(--primary-container)}
  .primary:not(:disabled):active{transform:translateY(5px);box-shadow:0 .3rem 0 var(--primary-container)}
  .primary:disabled{cursor:wait;opacity:.58}
  .form-error{margin:.2rem 0 0;padding:.7rem .85rem;border-radius:.75rem;background:color-mix(in oklab,var(--on-air) 11%,transparent);color:var(--on-air);font-size:.84rem;font-weight:700}
  .key-help{margin:.1rem .2rem .25rem;color:var(--ink-soft);font-size:.78rem;line-height:1.45}
  .privacy{margin:1.8rem 0 0;color:var(--ink-soft);font-size:.76rem;text-align:center}
  .privacy span{color:var(--c-standup);font-size:.6rem}
  .connection-error p{color:var(--ink-soft)}
  @keyframes drift{to{transform:translate(1.3rem,1.8rem) rotate(8deg)}}
  @media(max-width:600px){.setup-card{border-radius:2rem 2rem 2rem .7rem}label{display:block}label small{display:block;margin-top:.2rem;text-align:left}.privacy{text-align:left}}
  @media(prefers-reduced-motion:reduce){.orb{animation:none}}
</style>
