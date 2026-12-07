// Pure functions of scroll progress p (0..1). No time dependence: scrolling backwards is exact.
// The offline stills are captured from the live renderer at the end of each step (scripts/capture_stills.py).
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

export interface StoryUniforms {
  reveal: number;      // 0..1: points appear from the scanner positions, in scan order (step 2)
  ceilingFade: number; // 0..1: ceiling shrinks away (step 3)
  ceilingLift: number; // metres the ceiling rises while it fades (step 3)
  grey: number;        // kept for compatibility (0 = real colours)
  stations: number;    // 0..1 opacity of the scanner-position markers (steps 2-3)
  route: number;       // 0..1 how much of the delivery-route line is drawn (step 4)
  marker: number;      // 0..1 opacity of the R2 entrance label (step 4+)
  counter: number;     // 0..1 opacity of the scan counter overlay (step 2)
}
export function storyUniforms(p: number): StoryUniforms {
  return {
    reveal: clamp01((p - 0.2) / 0.19),
    ceilingFade: smooth(0.42, 0.56, p),
    ceilingLift: 1.6 * smooth(0.4, 0.56, p),
    grey: 0,
    stations: smooth(0.17, 0.22, p) * (1 - smooth(0.44, 0.52, p)),
    route: smooth(0.62, 0.79, p),
    marker: smooth(0.7, 0.78, p),
    counter: smooth(0.17, 0.21, p) * (1 - smooth(0.42, 0.5, p)),
  };
}
export const stepOf = (p: number) => Math.min(5, Math.floor(p / 0.2 + 1e-9) + 1);
export const scanCount = (reveal: number, n: number) => Math.min(n, Math.ceil(reveal * n - 1e-9));
