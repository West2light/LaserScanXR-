#!/usr/bin/env python3
"""Extract the demo crop from a CRASLAB LAZ at high density, in resumable parts (keeps the class label).

part:  python3 extract_dense.py part <laz> <start> <count> <out.npz>
merge: python3 extract_dense.py merge <out.npz> <part1.npz> [<part2.npz> ...]

Keeps the first point in each VOX-sized voxel inside BBOX (source frame, metres).
The LAS classification (label id from asc_to_laz.py) is stored as `l`.
"""
import sys, numpy as np

import os
# Env overrides: BBOX="xmin,ymin,zmin,xmax,ymax,zmax" (or "full" = whole building), VOX=voxel size in metres
_b = os.environ.get('BBOX', '')
BBOX = (7.72, -4.18, -1.26, 18.185, 13.96, 1.565)   # same as CRASLAB_H_R2_R1_4M_crop.laz
if _b == 'full':
    BBOX = (-0.5, -4.7, -2.6, 18.9, 20.8, 3.8)       # CRASLAB annotated, whole building
elif _b:
    BBOX = tuple(float(v) for v in _b.split(','))
VOX = float(os.environ.get('VOX', '0.01'))
NX = int((BBOX[3] - BBOX[0]) / VOX) + 2
NY = int((BBOX[4] - BBOX[1]) / VOX) + 2
NZ = int((BBOX[5] - BBOX[2]) / VOX) + 2

def dedupe(keys, *cols):
    _, idx = np.unique(keys, return_index=True)
    idx.sort()
    return (keys[idx],) + tuple(c[idx] for c in cols)

def part(fn, start, count, out):
    import laspy
    K, X, Y, Z, R, G, B, Lb = [], [], [], [], [], [], [], []
    with laspy.open(fn) as r:
        r.seek(start)
        left = count
        while left > 0:
            p = r.read_points(min(10_000_000, left))
            if len(p) == 0:
                break
            left -= len(p)
            x, y, z = np.asarray(p.x), np.asarray(p.y), np.asarray(p.z)
            m = (x >= BBOX[0]) & (x <= BBOX[3]) & (y >= BBOX[1]) & (y <= BBOX[4]) & (z >= BBOX[2]) & (z <= BBOX[5])
            if not m.any():
                continue
            x, y, z = x[m], y[m], z[m]
            ix = ((x - BBOX[0]) / VOX).astype(np.int64)
            iy = ((y - BBOX[1]) / VOX).astype(np.int64)
            iz = ((z - BBOX[2]) / VOX).astype(np.int64)
            k = (ix * NY + iy) * NZ + iz
            raw = [np.asarray(p[c])[m] for c in ('red', 'green', 'blue')]
            div = 257 if max(int(v.max()) for v in raw) > 255 else 1   # 16-bit (x257) or plain 8-bit colour
            rgb = [(v // div).astype(np.uint8) for v in raw]
            lab = np.asarray(p.classification)[m].astype(np.uint8)
            k, x, y, z, r_, g_, b_, l_ = dedupe(k, x.astype(np.float32), y.astype(np.float32), z.astype(np.float32), *rgb, lab)
            for L, v in zip((K, X, Y, Z, R, G, B, Lb), (k, x, y, z, r_, g_, b_, l_)):
                L.append(v)
    cat = [np.concatenate(L) if L else np.zeros(0) for L in (K, X, Y, Z, R, G, B, Lb)]
    k, x, y, z, r_, g_, b_, l_ = dedupe(*cat)
    np.savez(out, k=k, x=x, y=y, z=z, r=r_, g=g_, b=b_, l=l_)
    print(f'part start={start:,} count={count:,} -> {len(k):,} voxels')

def merge(out, parts):
    data = [np.load(p) for p in parts]
    cols = [np.concatenate([d[c] for d in data]) for c in ('k', 'x', 'y', 'z', 'r', 'g', 'b', 'l')]
    k, x, y, z, r_, g_, b_, l_ = dedupe(*cols)
    np.savez(out, x=x, y=y, z=z, r=r_, g=g_, b=b_, l=l_)
    print(f'merged {len(k):,} points at {VOX*100:.1f} cm')

if __name__ == '__main__':
    if sys.argv[1] == 'part':
        part(sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), sys.argv[5])
    else:
        merge(sys.argv[2], sys.argv[3:])
