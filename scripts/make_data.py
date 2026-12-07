#!/usr/bin/env python3
"""LAZ -> sp/pc glb. _CLASS byte = bit7 ceiling flag | bits0-6 reveal time t (0..127) from scene.json stations.
Usage: python3 scripts/make_data.py input.laz outdir scene.json [suffix]"""
import sys, json, os
import numpy as np, laspy
sys.path.insert(0, os.path.dirname(__file__))
from glb import write_glb

src, out, scene_path = sys.argv[1], sys.argv[2], sys.argv[3]
scene = json.load(open(scene_path))
os.makedirs(out, exist_ok=True)
las = laspy.read(src)
x, y, z = (np.asarray(las.x), np.asarray(las.y), np.asarray(las.z))
rgb = np.stack([las.red, las.green, las.blue], 1).astype(np.float64) / 257.0
rgb = np.clip(np.round(rgb), 0, 255).astype(np.uint8)
n = len(x)
# ceiling flag
cell = 0.25
ix = np.floor((x - x.min()) / cell).astype(np.int64); iy = np.floor((y - y.min()) / cell).astype(np.int64)
key = ix * 100000 + iy
uk, inv = np.unique(key, return_inverse=True)
cmax = np.full(len(uk), -1e9); np.maximum.at(cmax, inv, z)
cm = cmax[inv]
ceil = (cm > 0.6) & (z > cm - 0.08)
print('ceiling frac', ceil.mean())
cx, cy = (x.min() + x.max()) / 2, (y.min() + y.max()) / 2
floorZ = float(np.percentile(z, 1))
pos = np.stack([x - cx, z - floorZ, -(y - cy)], 1).astype(np.float32)
# reveal time per point: t = (order + min(dist/R,1)) / N, nearest station by XY distance
st = np.array([[q['x'], q['z']] for q in scene['stations']]); order = np.array([q['order'] for q in scene['stations']])
N = len(st); R = scene['story']['revealRadius']
d2 = (pos[:, None, 0] - st[None, :, 0]) ** 2 + (pos[:, None, 2] - st[None, :, 1]) ** 2
near = d2.argmin(1); dist = np.sqrt(d2[np.arange(n), near])
t = (order[near] + np.minimum(dist / R, 1.0)) / N
tq = np.minimum((t * 127.999).astype(np.int32), 127).astype(np.uint8)
cls = (ceil.astype(np.uint8) << 7) | tq
rgba = np.concatenate([rgb, np.full((n, 1), 255, np.uint8)], 1)

SUF = sys.argv[4] if len(sys.argv) > 4 else ''
def tier(voxel, cap, name, seed=1):
    k = np.floor((pos.astype(np.float64) - pos.min(0)) / voxel).astype(np.int64)
    k = (k[:, 0] * 4096 + k[:, 1]) * 4096 + k[:, 2]
    _, first = np.unique(k, return_index=True); first.sort()
    m = len(first)
    if m > cap:
        first = np.sort(np.random.default_rng(seed).choice(first, cap, replace=False))
    p = out + '/' + name
    write_glb(p, pos[first], rgba[first], cls[first])
    print(name, 'voxel pts', m, 'out', len(first), 'bytes', os.path.getsize(p))
    return dict(points=int(len(first)), bytes=os.path.getsize(p), voxel=voxel, cap=cap)

info = {'sp': tier(0.03, 145000, 'sp.glb'), 'pc': tier(0.015, 600000, 'pc.glb')}
info['offset'] = dict(cx=float(cx), cy=float(cy), floorZ=floorZ)
info['boundsThree'] = dict(min=pos.min(0).tolist(), max=pos.max(0).tolist())
info['ceilingFraction'] = float(ceil.mean())
np.savez_compressed(out + '/full.npz', pos=pos, rgb=rgb, cls=ceil.astype(np.uint8), tq=tq)
json.dump(info, open(out + '/stats.json', 'w'), indent=1)
