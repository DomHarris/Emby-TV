let loginHandoff: HTMLElement | null = null;

/** A full-viewport colour cover that survives the auth route swap. The guide
 * consumes it only after its rows are rendered, preventing a blank frame. */
export function installLoginHandoff(color: string): void {
  loginHandoff?.remove();
  const cover = document.createElement('div');
  cover.setAttribute('aria-hidden', 'true');
  cover.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:2147483000',
    `background:${color}`,
    'pointer-events:none',
    'will-change:opacity,transform',
  ].join(';');
  document.body.appendChild(cover);
  loginHandoff = cover;
}

export function takeLoginHandoff(): HTMLElement | null {
  const cover = loginHandoff;
  loginHandoff = null;
  return cover;
}
