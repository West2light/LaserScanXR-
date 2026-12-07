/** Scroll progress of the story section: 0 when its top reaches the viewport top, 1 when its bottom reaches the bottom. */
export function readProgress(section: HTMLElement, stage: HTMLElement): number {
  const r = section.getBoundingClientRect();
  const total = r.height - stage.getBoundingClientRect().height;
  if (total <= 0) return 0;
  return Math.min(1, Math.max(0, -r.top / total));
}

/** Calls cb once when `el` comes within `vh` viewport heights of the viewport (IntersectionObserver). */
export function onNear(el: Element, vh: number, cb: () => void): () => void {
  if (!('IntersectionObserver' in window)) { cb(); return () => {}; }
  const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { cb(); io.disconnect(); } },
    { rootMargin: `${Math.round(vh * 100)}% 0px ${Math.round(vh * 100)}% 0px` });
  io.observe(el);
  return () => io.disconnect();
}
