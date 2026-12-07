// Pure functions of scroll progress p (0..1). No time dependence: scrolling backwards is exact.
// Mirrored in scripts/render_preview.py (story_state) for the offline stills.
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

export interface StoryUniforms { reveal: number; ceilingFade: number; grey: number; marker: number; counter: number }
export function storyUniforms(p: number): StoryUniforms {
  return {
    reveal: clamp01((p - 0.2) / 0.2),
    ceilingFade: smooth(0.4, 0.55, p),
    grey: 1 - smooth(0.2, 0.5, p),
    marker: smooth(0.58, 0.68, p),
    counter: smooth(0.17, 0.21, p) * (1 - smooth(0.42, 0.5, p)),
  };
}
export const stepOf = (p: number) => Math.min(5, Math.floor(p / 0.2 + 1e-9) + 1);
export const scanCount = (reveal: number, n: number) => Math.min(n, Math.ceil(reveal * n - 1e-9));
