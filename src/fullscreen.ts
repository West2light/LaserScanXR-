/** Fullscreen API with the webkit-prefixed fallback (older Safari / iPadOS). iPhone Safari has no element fullscreen. */
type FsDoc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void; webkitFullscreenEnabled?: boolean };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

const doc = () => document as FsDoc;

export const canFullscreen = () => !!(doc().fullscreenEnabled || doc().webkitFullscreenEnabled);
export const isFullscreen = () => !!(doc().fullscreenElement || doc().webkitFullscreenElement);

/** Must run inside a user gesture (a tap or click handler). Failures are ignored: the page still works. */
export function enterFullscreen(el: HTMLElement = document.documentElement) {
  if (!canFullscreen() || isFullscreen()) return;
  const e = el as FsEl;
  try {
    const r = e.requestFullscreen ? e.requestFullscreen({ navigationUI: 'hide' }) : e.webkitRequestFullscreen?.();
    if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(() => {});
  } catch { /* not allowed here */ }
}

export function exitFullscreen() {
  if (!isFullscreen()) return;
  try {
    const r = document.exitFullscreen ? document.exitFullscreen() : doc().webkitExitFullscreen?.();
    if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(() => {});
  } catch { /* ignore */ }
}

export function onFullscreenChange(cb: () => void) {
  document.addEventListener('fullscreenchange', cb);
  document.addEventListener('webkitfullscreenchange', cb);
  return () => { document.removeEventListener('fullscreenchange', cb); document.removeEventListener('webkitfullscreenchange', cb); };
}
