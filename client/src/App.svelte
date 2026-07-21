<script lang="ts">
  import { onMount } from 'svelte';
  import { auth } from './lib/stores/auth.svelte.js';
  import { NAVIGATION_EVENT, navigate, routeFromLocation } from './lib/stores/router.svelte.js';
  import UserSelect from './routes/UserSelect.svelte';
  import Guide from './routes/Guide.svelte';
  import Detail from './routes/Detail.svelte';
  import Announcer from './components/shared/Announcer.svelte';
  import Setup from './routes/Setup.svelte';
  import { loadSetup, setup } from './lib/stores/setup.svelte.js';
  import LinkApprove from './components/shared/LinkApprove.svelte';

  // ?link=CODE arrives from a TV's QR — offer to approve once signed in.
  let linkCode = $state(new URLSearchParams(window.location.search).get('link'));

  const initialRoute = routeFromLocation();
  let activeRoute = $state(initialRoute);
  const detailRoute = $derived(activeRoute.name === 'detail' ? activeRoute : null);
  let guideExited = $state(initialRoute.name === 'detail');
  let detailSettled = $state(false);
  let detailKey = $state(initialRoute.name === 'detail' ? `${initialRoute.channelId}:${initialRoute.startMs}` : '');

  onMount(() => {
    void loadSetup();
    const syncRoute = () => (activeRoute = routeFromLocation());
    window.addEventListener('popstate', syncRoute);
    window.addEventListener(NAVIGATION_EVENT, syncRoute);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener(NAVIGATION_EVENT, syncRoute);
    };
  });

  // A deep link to /item/... with no session falls back to the sign-in screen;
  // after login the guide shows and the URL is normalised.
  $effect(() => {
    if (!auth.session && activeRoute.name === 'detail') navigate('/', { replace: true });
    if (!detailRoute) {
      detailKey = '';
      detailSettled = false;
      guideExited = false;
      return;
    }
    const nextKey = `${detailRoute.channelId}:${detailRoute.startMs}`;
    if (nextKey !== detailKey) {
      detailKey = nextKey;
      detailSettled = false;
      guideExited = false;
    }
  });
</script>

{#if setup.status === 'loading'}
  <div class="boot-loading" role="status" aria-label="Starting Emby Guide"><span></span></div>
{:else if setup.status === 'unconfigured' || setup.status === 'error'}
  <Setup />
{:else if !auth.session}
  <UserSelect />
{:else}
  <Guide
    exiting={detailRoute !== null}
    onexit={() => (guideExited = true)}
  />
  {#if detailRoute}
    <Detail
      itemId={detailRoute.itemId}
      channelId={detailRoute.channelId}
      startMs={detailRoute.startMs}
      savedId={detailRoute.savedId}
      active={guideExited && detailSettled}
      onsettled={() => (detailSettled = true)}
    />
  {/if}
  {#if detailRoute && guideExited && !detailSettled}
    <div class="detail-loading" role="status" aria-label="Loading details">
      <span aria-hidden="true"></span>
      <p>Loading details</p>
    </div>
  {/if}
{/if}
{#if auth.session && linkCode}
  <LinkApprove code={linkCode} ondone={() => (linkCode = null)} />
{/if}
<Announcer />

<style>
  .detail-loading{position:fixed;inset:0;z-index:35;display:grid;place-content:center;justify-items:center;gap:.9rem;background:var(--surface);color:var(--ink);animation:loading-in .2s ease-out both}
  .detail-loading span{width:2.65rem;height:2.65rem;border:.3rem solid var(--primary-container);border-top-color:var(--primary);border-radius:50%;animation:loading-spin .75s linear infinite}
  .detail-loading p{margin:0;color:var(--ink-soft);font:700 .7rem var(--font-mono);letter-spacing:.09em;text-transform:uppercase}
  @keyframes loading-spin{to{transform:rotate(360deg)}}
  @keyframes loading-in{from{opacity:0}}
  .boot-loading{position:fixed;inset:0;display:grid;place-items:center;background:var(--surface)}
  .boot-loading span{width:2.4rem;height:2.4rem;border:.28rem solid var(--primary-container);border-top-color:var(--primary);border-radius:50%;animation:loading-spin .75s linear infinite}
  @media(prefers-reduced-motion:reduce){.detail-loading,.detail-loading span{animation:none}}
</style>
