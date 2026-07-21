<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from '../../lib/api/client.js';
  import type { Category, Channel, ItemSummary } from '../../lib/api/types.js';
  import { categoryLabel } from '../../lib/categories.js';
  import { gsap, motionOK } from '../../lib/motion/gsap.js';
  import {
    channelPalette,
    defaultChannelColor,
    channelIconInk,
  } from '../../lib/channelAppearance.js';
  import { materialIconNames } from '../../lib/materialIconNames.js';
  import { resizeChannelIcon } from '../../lib/channelIcon.js';
  import { shapeClip, shapeIndexFor } from '../../lib/shapes.js';

  let { channel = null, duplicateFrom = null, onclose, onsaved }: {
    channel?: Channel | null;
    duplicateFrom?: Channel | null;
    onclose: () => void;
    onsaved: () => void;
  } = $props();

  let items = $state<ItemSummary[]>([]);
  let selected = $state(new Set<string>());
  let name = $state('');
  let color = $state<string>(defaultChannelColor);
  let iconData = $state<string | null | undefined>(undefined);
  let materialIcon = $state<string | null>(null);
  let randomEpisodes = $state(false);
  let processingIcon = $state(false);
  let iconPickerOpen = $state(false);
  let iconSearch = $state('');
  let visibleIconCount = $state(120);
  let search = $state('');
  let category = $state<'all' | Category>('all');
  let genre = $state('all');
  let year = $state('all');
  let loading = $state(true);
  let saving = $state(false);
  let error = $state('');
  let searchFocused = $state(false);
  let filtersOpen = $state(false);
  let root = $state<HTMLElement | null>(null);
  let chromeCollapsed = $state(false);
  let lastScrollTop = 0;

  const sourceChannel = $derived(channel ?? duplicateFrom);

  const genres = $derived([...new Set(items.flatMap((item) => item.genres))].sort());
  const iconPreview = $derived(iconData === undefined ? (sourceChannel?.iconUrl ?? null) : iconData);
  const previewClip = $derived(shapeClip(shapeIndexFor((sourceChannel?.id ?? name) || 'new-channel')));
  const matchingMaterialIcons = $derived.by(() => {
    const needle = iconSearch.trim().toLowerCase().replace(/\s+/g, '_');
    return needle ? materialIconNames.filter((icon) => icon.includes(needle)) : materialIconNames;
  });
  const visibleMaterialIcons = $derived(matchingMaterialIcons.slice(0, visibleIconCount));
  const years = $derived([...new Set(items.map((item) => item.year).filter((value): value is number => value !== null))].sort((a, b) => b - a));
  const filtered = $derived(items.filter((item) => {
    const needle = search.trim().toLowerCase();
    return (!needle || `${item.name} ${item.genres.join(' ')}`.toLowerCase().includes(needle))
      && (category === 'all' || item.category === category)
      && (genre === 'all' || item.genres.includes(genre))
      && (year === 'all' || item.year === Number(year));
  }));

  onMount(async () => {
    name = sourceChannel?.name ?? '';
    color = sourceChannel?.color ?? defaultChannelColor;
    materialIcon = sourceChannel?.symbol ?? null;
    if (root && motionOK()) {
      gsap.from(root, { yPercent: 4, opacity: 0, duration: 0.55, ease: 'power4.out' });
    }
    try {
      const requests: [
        Promise<ItemSummary[]>,
        Promise<{ itemIds: string[]; randomEpisodes: boolean }> | null,
      ] = [
        api<ItemSummary[]>('/api/admin/library'),
        sourceChannel
          ? api<{ itemIds: string[]; randomEpisodes: boolean }>(`/api/admin/channels/${sourceChannel.id}`)
          : null,
      ];
      items = await requests[0];
      if (requests[1]) {
        const existing = await requests[1];
        selected = new Set(existing.itemIds);
        randomEpisodes = existing.randomEpisodes;
      }
      if (duplicateFrom?.iconUrl) {
        const response = await fetch(duplicateFrom.iconUrl);
        if (!response.ok) throw new Error('Channel icon could not be loaded');
        const blob = await response.blob();
        iconData = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
      }
    } catch {
      error = 'The media library could not be loaded.';
    } finally {
      loading = false;
    }
  });

  function close() {
    if (!root || !motionOK()) return onclose();
    gsap.to(root, { yPercent: 3, opacity: 0, duration: 0.3, ease: 'power2.in', onComplete: onclose });
  }

  function onListScroll(event: Event) {
    const scrollTop = (event.currentTarget as HTMLElement).scrollTop;
    const delta = scrollTop - lastScrollTop;
    if (delta > 3 && scrollTop > 24) chromeCollapsed = true;
    if (delta < -2 || scrollTop <= 4) chromeCollapsed = false;
    lastScrollTop = scrollTop;
  }

  function toggle(id: string) {
    const next = new Set(selected);
    next.has(id) ? next.delete(id) : next.add(id);
    selected = next;
  }

  async function chooseIcon(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    processingIcon = true;
    error = '';
    try {
      iconData = await resizeChannelIcon(file);
      materialIcon = null;
    } catch (err) {
      error = err instanceof Error ? err.message : 'The channel icon could not be processed.';
    } finally {
      processingIcon = false;
    }
  }

  function chooseMaterialIcon(icon: string) {
    materialIcon = icon;
    iconData = null;
    iconPickerOpen = false;
  }

  function materialIconLabel(icon: string) {
    return icon.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
  }

  function searchMaterialIcons(event: Event) {
    iconSearch = (event.currentTarget as HTMLInputElement).value;
    visibleIconCount = 120;
  }

  function clearIcon() {
    materialIcon = null;
    iconData = null;
  }

  async function save() {
    if (!name.trim() || !selected.size) return;
    saving = true;
    error = '';
    try {
      await api(channel ? `/api/admin/channels/${channel.id}` : '/api/admin/channels', {
        method: channel ? 'PUT' : 'POST',
        body: { name: name.trim(), itemIds: [...selected], color, iconData, materialIcon, randomEpisodes },
      });
      onsaved();
    } catch {
      error = 'The channel could not be saved.';
      saving = false;
    }
  }

  async function remove() {
    if (!channel || !confirm(`Delete “${channel.name}”?`)) return;
    saving = true;
    try {
      await api(`/api/admin/channels/${channel.id}`, { method: 'DELETE' });
      onsaved();
    } catch {
      error = 'The channel could not be deleted.';
      saving = false;
    }
  }
</script>

<section class="editor" bind:this={root} aria-label={channel ? 'Edit channel' : duplicateFrom ? 'Duplicate channel' : 'Add new channel'}>
  <div class="shell">
    <div class="collapsible" class:collapsed={chromeCollapsed}>
      <div>
        <header>
          <button class="back" onclick={close} aria-label="Back to guide"><span aria-hidden="true">←</span> Back</button>
          <span class="selection-count">{selected.size} selected</span>
        </header>
        <input class="channel-name" bind:value={name} maxlength="80" placeholder="Channel name" aria-label="Channel name" />
      </div>
    </div>

    <section class="appearance" aria-labelledby="appearance-title">
      <div class="icon-editor">
        <span
          class="icon-preview"
          style:background={color}
          style:color={channelIconInk(color)}
          style:clip-path={previewClip}
          aria-hidden="true"
        >
          {#if iconPreview}
            <img src={iconPreview} alt="" />
          {:else if materialIcon}
            <span class="material-symbols-rounded">{materialIcon}</span>
          {/if}
        </span>
        <span class="icon-actions">
          <strong id="appearance-title">Channel appearance</strong>
          <span>
            <label class="upload">
              {processingIcon ? 'Processing…' : iconPreview ? 'Replace upload' : 'Upload image'}
              <input type="file" accept="image/*" disabled={processingIcon} onchange={chooseIcon} />
            </label>
            <button
              class="material-toggle"
              class:active={iconPickerOpen}
              aria-expanded={iconPickerOpen}
              onclick={() => iconPickerOpen = !iconPickerOpen}
            >Choose Material icon</button>
            {#if iconPreview || materialIcon}<button class="remove-icon" onclick={clearIcon}>Empty</button>{/if}
          </span>
          <small>Leave empty for a colour-only shape. Uploads become 256×256 WebP.</small>
        </span>
      </div>
      <fieldset class="palette">
        <legend>Colour</legend>
        <div>
          {#each channelPalette as option (option.value)}
            <button
              class:selected={color === option.value}
              style:background={option.value}
              aria-label={option.name}
              aria-pressed={color === option.value}
              title={option.name}
              onclick={() => color = option.value}
            ></button>
          {/each}
        </div>
      </fieldset>
      <label class="random-toggle">
        <input type="checkbox" bind:checked={randomEpisodes} />
        <span>
          <strong>Random episodes</strong>
          <small>Series air a randomly chosen episode each rotation (multipart stories stay together). Movies air once per day, starting between 4pm and 9pm.</small>
        </span>
      </label>
      {#if iconPickerOpen}
        <div class="material-picker" aria-label="Google Material icons">
          <label class="material-search">
            <span>Search icons</span>
            <input
              type="search"
              value={iconSearch}
              placeholder="Try movie, music, pet…"
              oninput={searchMaterialIcons}
            />
            <small>
              {matchingMaterialIcons.length.toLocaleString()}
              {matchingMaterialIcons.length === 1 ? 'icon' : 'icons'}
            </small>
          </label>
          {#if matchingMaterialIcons.length}
            <div class="material-grid">
              {#each visibleMaterialIcons as icon (icon)}
                <button
                  class:selected={materialIcon === icon && !iconPreview}
                  aria-label={materialIconLabel(icon)}
                  title={`${materialIconLabel(icon)} (${icon})`}
                  onclick={() => chooseMaterialIcon(icon)}
                >
                  <span class="material-symbols-rounded" aria-hidden="true">{icon}</span>
                </button>
              {/each}
            </div>
            {#if visibleIconCount < matchingMaterialIcons.length}
              <button
                class="more-icons"
                onclick={() => visibleIconCount += 120}
              >Show more ({matchingMaterialIcons.length - visibleIconCount} remaining)</button>
            {/if}
          {:else}
            <p class="no-icons">No Material icons match “{iconSearch}”.</p>
          {/if}
        </div>
      {/if}
    </section>

    <div class="search-row" class:searching={searchFocused}>
      <label class="search">
        <span aria-hidden="true">⌕</span>
        <input
          bind:value={search}
          type="search"
          placeholder="Search all media"
          onfocus={() => searchFocused = true}
          onblur={() => searchFocused = false}
        />
      </label>
      <button class="filter-toggle" class:active={filtersOpen} onclick={() => filtersOpen = !filtersOpen} aria-expanded={filtersOpen}>
        <span aria-hidden="true">☷</span> Filters
      </button>
    </div>

    <div class="filter-drawer" class:open={filtersOpen} aria-hidden={!filtersOpen}>
      <div>
        <label>Library<select bind:value={category}><option value="all">All libraries</option>{#each Object.entries(categoryLabel) as [value, label]}<option value={value}>{label}</option>{/each}</select></label>
        <label>Genre<select bind:value={genre}><option value="all">All genres</option>{#each genres as value}<option>{value}</option>{/each}</select></label>
        <label>Year<select bind:value={year}><option value="all">Any year</option>{#each years as value}<option>{value}</option>{/each}</select></label>
      </div>
    </div>

    <div class="list-heading"><strong>Media</strong><span>{filtered.length} of {items.length}</span></div>
    <div class="results" aria-live="polite" onscroll={onListScroll}>
      {#if loading}<p>Loading the server library…</p>{:else if error && !items.length}<p>{error}</p>{:else if !filtered.length}<p>No media matches these filters.</p>{/if}
      {#each filtered as item (item.id)}
        <label class="media" class:chosen={selected.has(item.id)}>
          {#if item.imageUrl}<img src="{item.imageUrl}&maxWidth=100" alt="" loading="lazy" />{:else}<span class="poster">{item.name[0]}</span>{/if}
          <span class="media-copy"><strong>{item.name}</strong><small>{categoryLabel[item.category]}{item.year ? ` · ${item.year}` : ''}{item.genres[0] ? ` · ${item.genres[0]}` : ''}</small></span>
          <input type="checkbox" checked={selected.has(item.id)} onchange={() => toggle(item.id)} aria-label={`Add ${item.name}`} />
        </label>
      {/each}
    </div>
    {#if error && items.length}<p class="error">{error}</p>{/if}
    <footer>
      {#if channel}<button class="delete" onclick={remove} disabled={saving}>Delete channel</button>{/if}
      <span></span>
      <button class="save" onclick={save} disabled={saving || !name.trim() || !selected.size}>{saving ? 'Saving…' : channel ? 'Save changes' : 'Create channel'}</button>
    </footer>
  </div>
</section>

<style>
  .editor{position:fixed;inset:0;z-index:80;background:var(--surface);overflow:hidden}
  .shell{display:flex;flex-direction:column;width:min(760px,100%);height:100%;margin:0 auto;padding:clamp(1rem,3vw,2rem) clamp(1rem,4vw,2.5rem) 0}
  header,footer,.list-heading{display:flex;align-items:center}header{justify-content:space-between;flex:0 0 auto}
  .collapsible{display:grid;grid-template-rows:1fr;opacity:1;transform:translateY(0);transition:grid-template-rows .46s var(--spring-soft),opacity .24s ease,transform .46s var(--spring-soft)}.collapsible>div{min-height:0;overflow:hidden}.collapsible.collapsed{grid-template-rows:0fr;opacity:0;transform:translateY(-1rem)}
  .back{display:flex;align-items:center;gap:.55rem;padding:.55rem .8rem .55rem .55rem;border-radius:var(--r-full);font:750 .9rem var(--font-display);transition:background .25s ease,transform .35s var(--spring)}.back span{display:grid;place-items:center;width:2rem;height:2rem;border-radius:50%;background:var(--surface-container);font-size:1.15rem}.back:hover{background:var(--surface-container);transform:translateX(-3px)}
  .selection-count{color:var(--primary);font:700 .7rem var(--font-mono);letter-spacing:.05em;text-transform:uppercase}
  .channel-name{width:100%;margin:clamp(1.4rem,4vh,2.8rem) 0 1.15rem;padding:0 0 .55rem;border:0;border-bottom:2px solid var(--outline);border-radius:0;background:transparent;font:800 clamp(2rem,6vw,4rem)/1.05 var(--font-display);letter-spacing:-.05em;transition:border-color .25s ease}.channel-name::placeholder{color:var(--ink-faint)}.channel-name:focus{outline:0;border-color:var(--primary)}
  .appearance{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:.8rem 1.2rem;margin:0 0 1rem;padding:.85rem 1rem;border:1px solid var(--outline);border-radius:var(--r-md);background:var(--surface-bright)}
  .icon-editor{display:flex;align-items:center;gap:.8rem;min-width:0;flex:1}.icon-preview{display:grid;place-items:center;width:4rem;height:4rem;flex:0 0 auto;overflow:hidden}.icon-preview img{width:100%;height:100%;object-fit:cover}.icon-preview>.material-symbols-rounded{font-size:2.15rem}.icon-actions{display:flex;flex-direction:column;gap:.2rem;min-width:0}.icon-actions strong,.palette legend{font:800 .78rem var(--font-display)}.icon-actions>span{display:flex;flex-wrap:wrap;align-items:center;gap:.3rem .55rem}.icon-actions small{color:var(--ink-soft);font-size:.65rem;line-height:1.25}.upload,.remove-icon{color:var(--primary);font:750 .72rem var(--font-display);cursor:pointer}.upload input{position:absolute;width:1px;height:1px;clip:rect(0,0,0,0);overflow:hidden}.remove-icon{color:#a22}.palette{flex:0 0 auto;margin:0;padding:0;border:0}.palette legend{margin-bottom:.45rem}.palette>div{display:grid;grid-template-columns:repeat(5,1.55rem);gap:.35rem}.palette button{width:1.55rem;height:1.55rem;border:2px solid var(--surface-bright);border-radius:50%;box-shadow:0 0 0 1px var(--outline)}.palette button.selected{box-shadow:0 0 0 3px var(--ink);transform:scale(.86)}
  .random-toggle{grid-column:1/-1;display:flex;align-items:flex-start;gap:.6rem;padding-top:.7rem;border-top:1px solid var(--outline);cursor:pointer}.random-toggle input{margin-top:.15rem;width:1rem;height:1rem;accent-color:var(--primary)}.random-toggle span{display:flex;flex-direction:column;gap:.15rem;min-width:0}.random-toggle strong{font:800 .78rem var(--font-display)}.random-toggle small{color:var(--ink-soft);font-size:.65rem;line-height:1.25}
  .material-toggle{color:var(--primary);font:750 .72rem var(--font-display)}.material-toggle.active{text-decoration:underline}.material-picker{grid-column:1/-1;display:grid;gap:.65rem;padding-top:.7rem;border-top:1px solid var(--outline)}.material-search{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:.65rem;color:var(--ink-soft);font:700 .68rem var(--font-display)}.material-search input{min-width:0;padding:.55rem .7rem;border:1px solid var(--outline);border-radius:var(--r-full);background:var(--surface);color:var(--ink);font:.78rem var(--font-body)}.material-search input:focus{outline:2px solid var(--primary);outline-offset:1px}.material-search small{font:.62rem var(--font-mono)}.material-grid{display:grid;grid-template-columns:repeat(15,1fr);gap:.3rem;max-height:11rem;overflow-y:auto;padding:.1rem .15rem .15rem}.material-grid button{display:grid;place-items:center;aspect-ratio:1;border-radius:.55rem;color:var(--ink-soft);background:var(--surface-container)}.material-grid button:hover,.material-grid button.selected{color:var(--on-primary);background:var(--primary)}.material-grid .material-symbols-rounded{font-size:1.2rem}.more-icons{justify-self:center;padding:.45rem .75rem;border-radius:var(--r-full);color:var(--primary);background:var(--primary-container);font:750 .68rem var(--font-display)}.no-icons{margin:0;padding:.8rem;color:var(--ink-soft);text-align:center;font:.75rem var(--font-body)}
  .search-row{display:flex;gap:.65rem;flex:0 0 auto}.search{display:flex;align-items:center;gap:.65rem;min-width:0;flex:1;height:3.25rem;padding:0 1rem;border:1px solid var(--outline);border-radius:var(--r-full);background:var(--surface-bright);box-shadow:0 .35rem 1rem rgba(52,32,45,.04);transition:border-color .25s ease,box-shadow .25s ease}.search:focus-within{border-color:var(--primary);box-shadow:0 .45rem 1.4rem rgba(109,63,199,.1)}.search>span{color:var(--primary);font-size:1.4rem}.search input{width:100%;border:0;outline:0;background:transparent;font:600 1rem var(--font-body)}
  .filter-toggle{display:flex;align-items:center;justify-content:center;gap:.45rem;max-width:8rem;min-width:7.2rem;height:3.25rem;padding:0 1rem;overflow:hidden;border-radius:var(--r-full);background:var(--surface-container);white-space:nowrap;font:750 .85rem var(--font-display);opacity:1;transform:scale(1);transition:max-width .38s var(--spring-soft),min-width .38s var(--spring-soft),padding .38s var(--spring-soft),opacity .2s ease,transform .38s var(--spring-soft),background .25s ease}.filter-toggle.active{background:var(--primary-container);color:var(--primary)}.search-row.searching .filter-toggle{max-width:0;min-width:0;padding-inline:0;opacity:0;transform:scale(.78);pointer-events:none}
  .filter-drawer{display:grid;grid-template-rows:0fr;opacity:0;transition:grid-template-rows .42s var(--spring-soft),opacity .25s ease}.filter-drawer.open{grid-template-rows:1fr;opacity:1}.filter-drawer>div{display:grid;grid-template-columns:repeat(3,1fr);gap:.65rem;min-height:0;overflow:hidden}.filter-drawer label{padding-top:.8rem;color:var(--ink-soft);font:650 .62rem var(--font-mono);letter-spacing:.07em;text-transform:uppercase}.filter-drawer select{display:block;width:100%;margin-top:.3rem;padding:.6rem;border:1px solid var(--outline);border-radius:var(--r-sm);background:var(--surface-bright);color:var(--ink);font:.8rem var(--font-body);text-transform:none}
  .list-heading{justify-content:space-between;padding:1.25rem .25rem .55rem;border-bottom:1px solid var(--outline)}.list-heading strong{font:800 .82rem var(--font-display)}.list-heading span{color:var(--ink-soft);font:.65rem var(--font-mono)}
  .results{min-height:0;flex:1;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--surface-container-high) transparent}
  .results>p{padding:2rem .25rem;color:var(--ink-soft)}
  .media{display:flex;align-items:center;gap:.85rem;min-width:0;padding:.65rem .25rem;border-bottom:1px solid var(--outline);cursor:pointer;transition:padding .28s var(--spring-soft),background .22s ease}.media:hover{padding-inline:.7rem;background:var(--surface-bright)}.media.chosen{background:color-mix(in srgb,var(--primary-container) 48%,transparent)}.media img,.poster{width:2.75rem;height:3.7rem;flex:0 0 auto;border-radius:10px;object-fit:cover}.poster{display:grid;place-items:center;background:var(--surface-container);font:800 1rem var(--font-display)}.media-copy{display:flex;flex:1;flex-direction:column;min-width:0}.media strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:720 .95rem var(--font-display)}.media small{margin-top:.2rem;color:var(--ink-soft);font:.7rem var(--font-body)}.media input{width:1.25rem;height:1.25rem;flex:0 0 auto;accent-color:var(--primary)}
  footer{gap:.65rem;flex:0 0 auto;padding:.85rem 0 max(.85rem,env(safe-area-inset-bottom));background:var(--surface)}footer>span{flex:1}.save,.delete{padding:.8rem 1.2rem;border-radius:var(--r-full);font-weight:780}.save{background:var(--primary);color:white;box-shadow:0 .5rem 1.2rem rgba(109,63,199,.2)}.save:disabled{opacity:.4;box-shadow:none}.delete{color:#a22;background:#ffe1df}.error{margin:.4rem 0;color:#a22}
  @media(max-width:560px){.shell{padding-inline:.85rem}.channel-name{margin-top:1.2rem}.appearance{grid-template-columns:1fr;align-items:flex-start;gap:.7rem}.palette>div{grid-template-columns:repeat(10,1.35rem);gap:.28rem}.palette button{width:1.35rem;height:1.35rem}.material-picker{grid-column:1}.material-search{grid-template-columns:1fr auto}.material-search>span{display:none}.material-grid{grid-template-columns:repeat(10,1fr)}.filter-drawer>div{grid-template-columns:1fr}.media:hover{padding-inline:.25rem}.selection-count{font-size:.6rem}}
</style>
