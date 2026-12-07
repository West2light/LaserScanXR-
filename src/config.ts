// Point-cloud tiers (v4: dense extraction from the labelled scan + normals + class labels, meshopt + quantized GLB).
// Default build (Claude Artifact): assets served at /_blob/<id> (uploaded with upload_asset).
// `vite build --mode vercel` (.env.vercel: VITE_DATA_BASE=./data/) serves the same GLBs as static files.
// pointSize = world-space point diameter (m), about the voxel size of the tier.
const DATA_BASE: string | undefined = import.meta.env.VITE_DATA_BASE;
export const ASSETS = {
  sp: { url: DATA_BASE ? DATA_BASE + 'pointcloud_sp_v4.glb' : '/_blob/bb3bc7e1ccb4a2b0720315d3ca256058', bytes: 6798116, points: 895153, pointSize: 0.042 },
  pc: { url: DATA_BASE ? DATA_BASE + 'pointcloud_pc_v4.glb' : '/_blob/4a851912d52fb085c2674153630c3bc8', bytes: 23014584, points: 3227091, pointSize: 0.022 },
} as const;
export type Tier = keyof typeof ASSETS;
export const MOBILE_MAX_WIDTH = 768;
export const ATTRIBUTION_DOI = 'https://doi.org/10.5281/zenodo.7948116';
