// Point-cloud tiers (v4: dense extraction from the labelled scan + normals + class labels, meshopt + quantized GLB).
// Default build (Claude Artifact): assets served at /_blob/<id> (uploaded with upload_asset).
// `vite build --mode vercel` (.env.vercel: VITE_DATA_BASE=./data/) serves the same GLBs as static files.
// pointSize = world-space point diameter (m), about the voxel size of the tier.
const DATA_BASE: string | undefined = import.meta.env.VITE_DATA_BASE;
export const ASSETS = {
  sp: { url: DATA_BASE ? DATA_BASE + 'pointcloud_sp_v4.glb' : '/_blob/bb3bc7e1ccb4a2b0720315d3ca256058', bytes: 6798116, points: 895153, pointSize: 0.042 },
  pc: { url: DATA_BASE ? DATA_BASE + 'pointcloud_pc_v4.glb' : '/_blob/4a851912d52fb085c2674153630c3bc8', bytes: 23014584, points: 3227091, pointSize: 0.022 },
  // whole building (all rooms of the public dataset), coarser grid so the files stay web-sized
  bsp: { url: DATA_BASE ? DATA_BASE + 'pointcloud_building_sp_v4.glb' : '/_blob/5c43402406a9e479e39c6657343f6645', bytes: 8288064, points: 1057712, pointSize: 0.056 },
  bpc: { url: DATA_BASE ? DATA_BASE + 'pointcloud_building_pc_v4.glb' : '/_blob/63398bd250d37ec62d225f2a9d5663aa', bytes: 27527804, points: 3749306, pointSize: 0.028 },
} as const;
export type Scope = 'rooms' | 'building';
export const tierFor = (scope: Scope, light: boolean): Tier => (scope === 'building' ? (light ? 'bsp' : 'bpc') : light ? 'sp' : 'pc');
export const isLight = (t: Tier) => t === 'sp' || t === 'bsp';
export const scopeOf = (t: Tier): Scope => (t === 'bsp' || t === 'bpc' ? 'building' : 'rooms');
export type Tier = keyof typeof ASSETS;
export const MOBILE_MAX_WIDTH = 768;
/** Phone or small tablet, in either orientation (a landscape phone is wider than MOBILE_MAX_WIDTH). */
export const isHandheld = () => {
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const short = Math.min(window.screen?.width || 1e4, window.screen?.height || 1e4);
  return window.innerWidth < MOBILE_MAX_WIDTH || (coarse && short <= 820);
};
export const ATTRIBUTION_DOI = 'https://doi.org/10.5281/zenodo.7948116';
