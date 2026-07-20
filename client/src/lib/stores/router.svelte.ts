export type Route =
  | { name: 'guide' }
  | { name: 'detail'; itemId: string; channelId: string; startMs: number; savedId: number | null };

function parse(path: string, search: string): Route {
  const m = /^\/item\/([^/]+)\/(\d+)\/([^/]+)$/.exec(path);
  if (m) {
    const savedParam = new URLSearchParams(search).get('saved');
    return {
      name: 'detail',
      channelId: decodeURIComponent(m[1]),
      startMs: Number(m[2]),
      itemId: decodeURIComponent(m[3]),
      savedId: savedParam ? Number(savedParam) : null,
    };
  }
  return { name: 'guide' };
}

export const NAVIGATION_EVENT = 'emby-guide:navigation';

export function routeFromLocation(): Route {
  return parse(location.pathname, location.search);
}

export function navigate(path: string, opts: { replace?: boolean } = {}): void {
  if (opts.replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  // pushState does not emit popstate, so notify App's local route state.
  // A browser event remains reliable across Vite hot-module boundaries.
  window.dispatchEvent(new Event(NAVIGATION_EVENT));
}

export function openDetail(channelId: string, startMs: number, itemId: string, savedId?: number): void {
  const q = savedId !== undefined ? `?saved=${savedId}` : '';
  const path = `/item/${encodeURIComponent(channelId)}/${startMs}/${encodeURIComponent(itemId)}${q}`;
  navigate(path);
  // The URL is the source of truth. If an SPA route instance ever fails to
  // mount the detail shell, recover automatically using the deep-link path
  // rather than leaving the user on an inert guide.
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (`${location.pathname}${location.search}` === path && !document.querySelector('[data-detail-view]')) {
        location.assign(path);
      }
    });
  });
}

export function closeDetail(): void {
  if (routeFromLocation().name === 'detail') history.back();
}
