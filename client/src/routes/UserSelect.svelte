<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { auth, loadUsers, login } from '../lib/stores/auth.svelte.js';
  import { gsap, motionOK } from '../lib/motion/gsap.js';
  import { ApiError } from '../lib/api/client.js';
  import { shapeClip } from '../lib/shapes.js';
  import { installLoginHandoff } from '../lib/motion/transitions.js';
  import type { User } from '../lib/api/types.js';

  let root: HTMLElement;
  let portal: HTMLElement | null = null;
  let portalCover: HTMLElement | null = null;
  let passwordStage = $state<HTMLFormElement | null>(null);
  let selectedEl: HTMLElement | null = null;
  let selectedOrigin = $state<DOMRect | null>(null);
  let selectedId = $state<string | null>(null);
  let selectedIndex = $state(-1);
  let selectedTop = $state(100);
  let busy = $state<string | null>(null);
  let askPassword = $state<User | null>(null);
  let password = $state('');
  let error = $state('');
  let dealt = $state(false);
  let columns = $state(5);

  const fills = [
    { bg: 'var(--c-movies)', dark: false },
    { bg: 'var(--c-anime)', dark: false },
    { bg: 'var(--c-theatre)', dark: true },
    { bg: 'var(--c-tv)', dark: false },
    { bg: 'var(--primary)', dark: true },
    { bg: 'var(--c-standup)', dark: false },
  ];

  const rows = $derived.by(() => {
    const result: { user: User; index: number }[][] = [];
    let index = 0;
    while (index < auth.users.length) {
      const size = result.length % 2 === 0 ? columns : Math.max(2, columns - 1);
      result.push(auth.users.slice(index, index + size).map((user, offset) => ({ user, index: index + offset })));
      index += size;
    }
    return result;
  });

  onMount(() => {
    void loadUsers();
    const updateColumns = () => {
      columns = window.innerWidth <= 640 ? 3 : window.innerWidth <= 1050 ? 4 : 5;
    };
    updateColumns();
    window.addEventListener('resize', updateColumns);
    return () => {
      window.removeEventListener('resize', updateColumns);
      document.documentElement.style.overflow = '';
    };
  });

  $effect(() => {
    if (!auth.users.length || dealt) return;
    dealt = true;
    if (!motionOK()) return;
    const ctx = gsap.context(() => {
      gsap.from('.user', {
        opacity: 0,
        scale: 0.35,
        rotation: (i) => (i % 2 ? 24 : -24),
        stagger: { each: 0.035, from: 'random' },
        duration: 0.9,
        ease: 'back.out(1.65)',
        clearProps: 'opacity,transform',
      });
    }, root);
    return () => ctx.revert();
  });

  function animationDone(timeline: gsap.core.Timeline): Promise<void> {
    return new Promise((resolve) => timeline.eventCallback('onComplete', resolve));
  }

  async function beginSelection(user: User, source: HTMLElement): Promise<void> {
    selectedOrigin = source.closest<HTMLElement>('.user')?.getBoundingClientRect() ?? source.getBoundingClientRect();
    selectedIndex = Math.max(auth.users.findIndex((candidate) => candidate.id === user.id), 0);
    selectedId = user.id;
    selectedTop = Math.max(54, Math.min(window.innerHeight * 0.14, 126));
    password = '';
    error = '';
    if (user.hasPassword) askPassword = user;
    document.documentElement.style.overflow = 'hidden';
    await tick();

    selectedEl = root.querySelector<HTMLElement>(`[data-user-id="${CSS.escape(user.id)}"]`);
    if (!selectedEl || !selectedOrigin) return;

    const targetX = window.innerWidth / 2 - (selectedOrigin.left + selectedOrigin.width / 2);
    const targetY = selectedTop - selectedOrigin.top;
    if (!motionOK()) {
      gsap.set(selectedEl, { x: targetX, y: targetY, scale: 1.08 });
      gsap.set(passwordStage, { opacity: 1 });
      return;
    }

    const timeline = gsap.timeline();
    timeline.to(selectedEl, {
      x: targetX,
      y: targetY,
      scale: 1.08,
      duration: 0.58,
      ease: 'power3.inOut',
      force3D: true,
    });
    if (passwordStage) {
      timeline.fromTo(
        passwordStage,
        { opacity: 0, y: 22, scale: 0.96 },
        { opacity: 1, y: 0, scale: 1, duration: 0.38, ease: 'power3.out' },
        0.22,
      );
    }
    await animationDone(timeline);
  }

  async function resetSelection(clearError = true): Promise<void> {
    if (!selectedId || !selectedOrigin) return;
    const timeline = gsap.timeline();
    if (passwordStage) {
      timeline.to(passwordStage, { opacity: 0, y: 24, scale: 0.95, duration: 0.24, ease: 'power2.in' });
    }
    if (selectedEl && motionOK()) {
      timeline.to(
        selectedEl,
        {
          x: 0,
          y: 0,
          scale: 1,
          duration: 0.46,
          ease: 'power3.inOut',
          force3D: true,
        },
        passwordStage ? 0.08 : 0,
      );
      await animationDone(timeline);
      gsap.set(selectedEl, { clearProps: 'transform,opacity' });
    }
    askPassword = null;
    selectedId = null;
    selectedIndex = -1;
    selectedOrigin = null;
    selectedEl = null;
    password = '';
    busy = null;
    if (clearError) error = '';
    document.documentElement.style.overflow = '';
  }

  async function transitionToGuide(): Promise<void> {
    if (!portal || !portalCover || !selectedEl) return;
    const mask = selectedEl.querySelector<HTMLElement>('.mask-spinner');
    if (!mask) return;
    const rect = mask.getBoundingClientRect();
    const coverScale = (Math.hypot(window.innerWidth, window.innerHeight) / Math.min(rect.width, rect.height)) * 1.45;
    gsap.set(portal, {
      display: 'block',
      left: rect.left + rect.width / 2,
      top: rect.top + rect.height / 2,
      width: rect.width,
      height: rect.height,
      xPercent: -50,
      yPercent: -50,
      scale: 0.78,
      rotation: 0,
      opacity: 1,
    });
    gsap.set(portalCover, { display: 'block', opacity: 0 });

    const timeline = gsap.timeline();
    if (passwordStage) {
      timeline.to(passwordStage, { opacity: 0, y: 28, duration: 0.28, ease: 'power2.in' }, 0);
    }
    timeline
      .to(selectedEl, { scale: 0.82, opacity: 0, duration: 0.36, ease: 'power2.in' }, 0.12)
      .to(portal, {
        scale: coverScale,
        rotation: selectedIndex % 2 ? -155 : 155,
        duration: 0.82,
        ease: 'power4.inOut',
      }, 0.06)
      .to(portalCover, { opacity: 1, duration: 0.24, ease: 'power2.out' }, 0.58);
    await animationDone(timeline);
    installLoginHandoff(getComputedStyle(portalCover).backgroundColor);
  }

  async function pick(user: User, source: HTMLElement) {
    if (selectedId || busy) return;
    const move = beginSelection(user, source);
    if (user.hasPassword) {
      await move;
      return;
    }

    busy = user.id;
    try {
      await login(user.name, undefined, async () => {
        await move;
        await transitionToGuide();
      });
    } catch {
      error = `Couldn't sign in — is the server awake?`;
      await resetSelection(false);
    }
  }

  async function submitPassword() {
    if (!askPassword || busy) return;
    busy = askPassword.id;
    error = '';
    try {
      await login(askPassword.name, password, transitionToGuide);
    } catch (err) {
      busy = null;
      error =
        err instanceof ApiError && err.code === 'INVALID_PASSWORD'
          ? `That password isn't right.`
          : `Couldn't sign in — is the server awake?`;
      if (motionOK() && passwordStage) {
        gsap.fromTo(
          passwordStage.querySelector('.password-control'),
          { x: -9 },
          { x: 9, repeat: 5, yoyo: true, duration: 0.055, ease: 'none', clearProps: 'transform' },
        );
      }
    }
  }

  function onWindowKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && askPassword && !busy) void resetSelection();
  }
</script>

<svelte:window onkeydown={onWindowKeydown} />

<svelte:head>
  <meta name="theme-color" content="#FFF4E9" />
</svelte:head>

<main
  bind:this={root}
  class:selecting={selectedId !== null}
  aria-busy={busy !== null}
>
  {#if auth.usersError}
    <div class="server-error">
      <span class="error-blob" style:clip-path={shapeClip(4)} aria-hidden="true">!</span>
      <p>
        <strong>The guide can’t reach Emby.</strong><br />
        Check the server, then <button class="retry" onclick={() => loadUsers()}>try again</button>.
      </p>
    </div>
  {:else if !auth.users.length}
    <div class="loading" role="status" aria-label="Loading profiles">
      <span style:clip-path={shapeClip(0)}></span>
      <span style:clip-path={shapeClip(3)}></span>
      <span style:clip-path={shapeClip(5)}></span>
    </div>
  {:else}
    <section class="profile-cloud" aria-label="Choose a profile">
      {#each rows as row, rowIndex (rowIndex)}
        <div class="hex-row">
          {#each row as { user, index } (user.id)}
            {@const fill = fills[index % fills.length]}
            <div class="user-slot">
              <div
                class="user"
                class:selected={selectedId === user.id}
                data-user-id={user.id}
                style:--float-speed={`${6.8 + ((index * 13) % 34) / 10}s`}
                style:--float-delay={`${-((index * 17) % 60) / 10}s`}
                style:--exit-x={`${index % 2 ? 18 : -18}px`}
                style:--mask-speed={`${42 + ((index * 11) % 43)}s`}
                style:--spin-direction={index % 2 ? 'reverse' : 'normal'}
                style:--counter-direction={index % 2 ? 'normal' : 'reverse'}
                style:--origin-left={`${selectedOrigin?.left ?? 0}px`}
                style:--origin-top={`${selectedOrigin?.top ?? 0}px`}
                style:--origin-width={`${selectedOrigin?.width ?? 0}px`}
                style:--origin-height={`${selectedOrigin?.height ?? 0}px`}
              >
                <button
                  class="face"
                  disabled={selectedId !== null}
                  onclick={(event) => void pick(user, event.currentTarget)}
                  aria-label={`Continue as ${user.name}`}
                >
                  <span
                    class="mask-spinner"
                    class:dark={fill.dark}
                    style:--mask={shapeClip(index)}
                    style:background={fill.bg}
                  >
                    <span class="portrait">
                      {#if user.imageUrl}
                        <img src={user.imageUrl} alt="" loading="lazy" />
                      {:else}
                        <span class="monogram">{user.name.slice(0, 1).toUpperCase()}</span>
                      {/if}
                    </span>
                  </span>
                  <span class="name">{user.name}</span>
                </button>
              </div>
            </div>
          {/each}
        </div>
      {/each}
    </section>
  {/if}

  {#if askPassword}
    <form
      class="password-stage"
      bind:this={passwordStage}
      style:--stage-top={`${selectedTop + (selectedOrigin?.height ?? 130) + 44}px`}
      onsubmit={(event) => {
        event.preventDefault();
        void submitPassword();
      }}
    >
      <p class="hello">Hi, {askPassword.name}.</p>
      <label for="password-input">Unlock your profile</label>
      <div class="password-control">
        <span class="spark" aria-hidden="true">✦</span>
        <!-- svelte-ignore a11y_autofocus -->
        <input
          id="password-input"
          type="password"
          bind:value={password}
          placeholder="Your Emby password"
          autocomplete="current-password"
          disabled={busy !== null}
          autofocus
        />
        <span class="trail" aria-hidden="true"></span>
      </div>
      {#if error}<p class="password-error" role="alert">{error}</p>{/if}
      <div class="password-actions">
        <button type="button" class="change" disabled={busy !== null} onclick={() => void resetSelection()}>
          Choose someone else
        </button>
        <button type="submit" class="enter" disabled={busy !== null}>
          {busy ? 'Opening…' : 'Let me in'} <span aria-hidden="true">→</span>
        </button>
      </div>
    </form>
  {/if}

  {#if error && !askPassword}<p class="toast" role="alert">{error}</p>{/if}

  <div
    class="portal"
    bind:this={portal}
    style:clip-path={shapeClip(Math.max(selectedIndex, 0))}
    style:background={fills[Math.max(selectedIndex, 0) % fills.length].bg}
    aria-hidden="true"
  ></div>
  <div
    class="portal-cover"
    bind:this={portalCover}
    style:background={fills[Math.max(selectedIndex, 0) % fills.length].bg}
    aria-hidden="true"
  ></div>
</main>

<style>
  main {
    position: relative;
    min-height: 100dvh;
    overflow-x: hidden;
    overflow-y: auto;
    background:
      radial-gradient(circle at 18% 14%, color-mix(in oklab, var(--c-anime) 13%, transparent), transparent 28rem),
      radial-gradient(circle at 84% 76%, color-mix(in oklab, var(--primary) 11%, transparent), transparent 30rem),
      var(--surface);
  }

  .profile-cloud {
    width: min(76rem, 100%);
    min-height: 100dvh;
    margin: 0 auto;
    padding: clamp(2rem, 4vh, 3rem) clamp(1.5rem, 4vw, 3rem);
    display: flex;
    flex-direction: column;
    align-items: center;
    align-content: center;
    justify-content: center;
    gap: clamp(1.15rem, 2.4vh, 1.75rem);
  }

  .hex-row {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: clamp(3.4rem, 6.2vw, 5.7rem);
  }

  .hex-row:nth-child(even) {
    margin-block: -0.25rem;
  }

  .user {
    position: relative;
    z-index: 1;
    width: 100%;
    transition:
      opacity 0.34s ease,
      transform 0.4s var(--spring-soft);
    will-change: transform, opacity;
  }

  .user-slot {
    width: clamp(6rem, 8vw, 7.6rem);
    height: clamp(8.1rem, 10.5vw, 9.5rem);
    flex: 0 0 auto;
  }

  main.selecting .user:not(.selected) {
    opacity: 0;
    transform: translateX(var(--exit-x)) scale(0.82);
    pointer-events: none;
  }

  .user.selected {
    position: fixed;
    z-index: 20;
    left: var(--origin-left);
    top: var(--origin-top);
    width: var(--origin-width);
    height: var(--origin-height);
    transform: none;
  }

  .face {
    display: flex;
    width: 100%;
    flex-direction: column;
    align-items: center;
    gap: 0.85rem;
    animation: profile-float var(--float-speed) ease-in-out var(--float-delay) infinite alternate;
    transition: filter 0.25s ease;
  }

  .face:hover:not(:disabled),
  .face:focus-visible {
    filter: drop-shadow(0 0.8rem 0.8rem rgba(52, 32, 45, 0.15));
  }

  .mask-spinner {
    display: grid;
    place-items: center;
    width: clamp(5.8rem, 8vw, 7.4rem);
    height: clamp(5.8rem, 8vw, 7.4rem);
    overflow: hidden;
    clip-path: var(--mask);
    color: var(--ink);
    animation: mask-spin var(--mask-speed) linear infinite;
    animation-direction: var(--spin-direction);
    transition: filter 0.35s ease;
    will-change: transform;
  }

  .mask-spinner.dark {
    color: #fff;
  }

  .portrait {
    display: grid;
    place-items: center;
    width: 114%;
    height: 114%;
    animation: mask-spin var(--mask-speed) linear infinite;
    animation-direction: var(--counter-direction);
    will-change: transform;
  }

  .portrait img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .monogram {
    font-family: var(--font-display);
    font-size: clamp(2rem, 3.4vw, 2.9rem);
    font-weight: 800;
  }

  .name {
    max-width: 150%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-display);
    font-size: clamp(0.86rem, 1.2vw, 1rem);
    font-weight: 750;
    letter-spacing: -0.02em;
  }

  .password-stage {
    position: fixed;
    z-index: 19;
    top: var(--stage-top);
    left: 50%;
    width: min(27rem, calc(100vw - 2rem));
    transform: translateX(-50%);
    text-align: center;
  }

  .hello {
    margin: 0;
    font-family: var(--font-display);
    font-size: clamp(2rem, 5vw, 3.4rem);
    font-weight: 300;
    line-height: 1;
    letter-spacing: -0.05em;
  }

  .password-stage label {
    display: block;
    margin: 0.55rem 0 1.35rem;
    font-family: var(--font-mono);
    font-size: 0.7rem;
    font-weight: 650;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--ink-soft);
  }

  .password-control {
    position: relative;
    display: flex;
    align-items: center;
    gap: 0.7rem;
    padding: 0.25rem 1.15rem;
    border: 2px solid color-mix(in oklab, var(--primary) 45%, var(--outline));
    border-radius: 1.4rem 1.4rem 1.4rem 0.45rem;
    background: color-mix(in oklab, var(--surface-bright) 80%, transparent);
    box-shadow: 0 1rem 3rem rgba(52, 32, 45, 0.12);
    backdrop-filter: blur(18px);
    overflow: hidden;
    transition:
      border-radius 0.45s var(--spring),
      border-color 0.25s ease,
      box-shadow 0.25s ease;
  }

  .password-control:focus-within {
    border-radius: 2rem;
    border-color: var(--primary);
    box-shadow: 0 1.2rem 3.4rem color-mix(in srgb, var(--primary) 18%, transparent);
  }

  .spark {
    color: var(--primary);
    font-size: 1.2rem;
    animation: spark-turn 5s linear infinite;
  }

  .password-control input {
    position: relative;
    z-index: 1;
    flex: 1;
    min-width: 0;
    padding: 1rem 0.2rem;
    border: 0;
    outline: 0;
    background: transparent;
    color: var(--ink);
    font-family: var(--font-display);
    font-size: 1.08rem;
    font-weight: 650;
  }

  .password-control input::placeholder {
    color: var(--ink-faint);
  }

  .trail {
    position: absolute;
    left: -35%;
    bottom: 0;
    width: 35%;
    height: 3px;
    border-radius: var(--r-full);
    background: linear-gradient(90deg, transparent, var(--primary));
    animation: input-trail 3.2s ease-in-out infinite;
  }

  .password-actions {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 1rem;
    margin-top: 1.2rem;
  }

  .change,
  .enter {
    font-family: var(--font-display);
    font-weight: 750;
    transition: transform 0.4s var(--spring);
  }

  .change {
    padding: 0.75rem 0.4rem;
    color: var(--ink-soft);
    border-bottom: 2px solid var(--outline);
  }

  .enter {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.9rem 1.25rem 0.9rem 1.5rem;
    border-radius: var(--r-full);
    background: var(--primary);
    color: var(--on-primary);
    box-shadow: 0 0.8rem 2rem color-mix(in srgb, var(--primary) 28%, transparent);
  }

  .enter span {
    font-size: 1.25rem;
  }

  .change:hover:not(:disabled),
  .enter:hover:not(:disabled) {
    transform: translateY(-3px) scale(1.04);
  }

  .change:disabled,
  .enter:disabled {
    opacity: 0.52;
  }

  .password-error {
    margin: 0.8rem 0 0;
    color: var(--on-air);
    font-weight: 700;
  }

  .portal {
    position: fixed;
    z-index: 50;
    display: none;
    pointer-events: none;
    will-change: transform;
  }

  .portal-cover {
    position: fixed;
    z-index: 49;
    inset: 0;
    display: none;
    pointer-events: none;
    will-change: opacity;
  }

  .loading,
  .server-error {
    min-height: 100dvh;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .loading {
    gap: 0.6rem;
  }

  .loading span {
    width: 2.5rem;
    height: 2.5rem;
    background: var(--primary);
    animation: mask-spin 2.4s linear infinite;
  }

  .loading span:nth-child(2) {
    background: var(--c-anime);
    animation-duration: 1.7s;
    animation-direction: reverse;
  }

  .loading span:nth-child(3) {
    background: var(--c-standup);
    animation-duration: 3.1s;
  }

  .server-error {
    gap: 1rem;
  }

  .error-blob {
    display: grid;
    place-items: center;
    width: 3.5rem;
    height: 3.5rem;
    background: var(--on-air);
    color: #fff;
    font-family: var(--font-display);
    font-size: 1.5rem;
    font-weight: 800;
  }

  .server-error p {
    margin: 0;
    line-height: 1.5;
  }

  .retry {
    color: var(--primary);
    font-weight: 800;
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }

  .toast {
    position: fixed;
    z-index: 60;
    bottom: 1.2rem;
    left: 50%;
    transform: translateX(-50%);
    margin: 0;
    padding: 0.8rem 1.4rem;
    border-radius: var(--r-full);
    background: var(--ink);
    color: var(--surface-bright);
    font-weight: 700;
  }

  @keyframes profile-float {
    from { transform: translate3d(-2px, -3px, 0) rotate(-0.6deg); }
    to { transform: translate3d(2px, 4px, 0) rotate(0.6deg); }
  }

  @keyframes mask-spin {
    to { transform: rotate(360deg); }
  }

  @keyframes spark-turn {
    to { transform: rotate(360deg); }
  }

  @keyframes input-trail {
    0% { left: -35%; }
    70%, 100% { left: 110%; }
  }

  @media (max-width: 1040px) {
    .hex-row {
      gap: clamp(2.6rem, 7vw, 4.5rem);
    }
  }

  @media (max-width: 720px) {
    main {
      overflow-y: auto;
    }

    .profile-cloud {
      gap: 1.8rem;
      padding: 3.5rem 1.6rem 5rem;
    }

    .hex-row {
      gap: clamp(2.5rem, 10vw, 3.6rem);
    }

    .user-slot {
      width: clamp(5.4rem, 20vw, 6.6rem);
      height: clamp(7.7rem, 28vw, 8.9rem);
    }

    .mask-spinner {
      width: clamp(5.3rem, 20vw, 6.5rem);
      height: clamp(5.3rem, 20vw, 6.5rem);
    }

    .password-stage {
      width: min(24rem, calc(100vw - 1.5rem));
    }

    .hello {
      font-size: 2.4rem;
    }
  }

  @media (max-width: 430px) {
    .profile-cloud {
      gap: 1.65rem;
      padding-inline: 2.3rem;
    }

    .hex-row {
      gap: 2.8rem;
    }

    .password-actions {
      flex-direction: column-reverse;
      gap: 0.35rem;
    }

    .enter {
      width: 100%;
      justify-content: center;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .face,
    .mask-spinner,
    .portrait,
    .spark,
    .trail,
    .loading span {
      animation: none;
    }

    .user {
      transition-duration: 0.01ms;
    }
  }
</style>
