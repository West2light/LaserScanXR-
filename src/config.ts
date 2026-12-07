// Point-cloud tiers (v3: dense extraction from the full scan, meshopt + quantized GLB).
// Default build (Claude Artifact): assets served at /_blob/<id> (uploaded with upload_asset).
// `vite build --mode vercel` (.env.vercel: VITE_DATA_BASE=./data/) serves the same GLBs as static files.
// pointSize = world-space point diameter (m), about the voxel size of the tier.
const DATA_BASE: string | undefined = import.meta.env.VITE_DATA_BASE;
export const ASSETS = {
  sp: { url: DATA_BASE ? DATA_BASE + 'pointcloud_sp_v3.glb' : '/_blob/cbd1d5c1a15ded8d2e3724516671025c', bytes: 5046820, points: 893702, pointSize: 0.042 },
  pc: { url: DATA_BASE ? DATA_BASE + 'pointcloud_pc_v3.glb' : '/_blob/573b36d1aeb4b65bf14ee6f580c81fb6', bytes: 17126236, points: 3221052, pointSize: 0.022 },
} as const;
export type Tier = keyof typeof ASSETS;
export const MOBILE_MAX_WIDTH = 768;
export const ATTRIBUTION_DOI = 'https://doi.org/10.5281/zenodo.7948116';
