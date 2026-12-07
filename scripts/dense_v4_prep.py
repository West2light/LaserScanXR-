"""v4 step 2: labeled 1 cm cloud -> prep4.npz (demo frame) with ceiling flag, reveal time, normals and smoothed labels.

Usage: python3 scripts/dense_v4_prep.py <dense_labeled_1cm.npz> <out_prep4.npz>
- normals: PCA of the 16 nearest neighbours (smallest eigenvector), stored octahedral-encoded (2 bytes)
- labels: majority vote of the same 16 neighbours (removes speckle at object borders)
- ceiling flag: class 1 (ceiling), plus unlabelled points that the old height rule marks as ceiling
"""
import sys, json, time, numpy as np
from scipy.spatial import cKDTree

src, out = sys.argv[1], sys.argv[2]
scene = json.load(open('./src/scene.json'))
D = np.load(src)
x, y, z = D['x'].astype(np.float64), D['y'].astype(np.float64), D['z'].astype(np.float64)
rgb = np.stack([D['r'], D['g'], D['b']], 1).astype(np.uint8)
lab = D['l'].astype(np.uint8)
o = scene['offset']
pos = np.stack([x - o['sourceCx'], z - o['sourceFloorZ'], -(y - o['sourceCy'])], 1)
n = len(pos); print('points', n, flush=True)

# ceiling flag
cell = 0.25
ix = np.floor((x - x.min()) / cell).astype(np.int64); iy = np.floor((y - y.min()) / cell).astype(np.int64)
uk, inv = np.unique(ix * 100000 + iy, return_inverse=True); cmax = np.full(len(uk), -1e9); np.maximum.at(cmax, inv, z)
cm = cmax[inv]; height_ceil = (cm > 0.6) & (z > cm - 0.08)
ceil = (lab == 1) | (height_ceil & (lab == 0))
print('ceiling frac: label', round((lab == 1).mean(), 3), 'height rule', round(height_ceil.mean(), 3), 'used', round(ceil.mean(), 3), flush=True)

# reveal time (same as v3)
st = np.array([[q['x'], q['z']] for q in scene['stations']]); order = np.array([q['order'] for q in scene['stations']])
N = len(st); R = scene['story']['revealRadius']
near = np.empty(n, np.int64); dist = np.empty(n)
for a in range(0, n, 1_000_000):
    p = pos[a:a + 1_000_000]; d2 = (p[:, None, 0] - st[None, :, 0]) ** 2 + (p[:, None, 2] - st[None, :, 1]) ** 2
    k = d2.argmin(1); near[a:a + len(p)] = k; dist[a:a + len(p)] = np.sqrt(d2[np.arange(len(p)), k])
t = (order[near] + np.minimum(dist / R, 1.0)) / N
tq = np.minimum((t * 127.999).astype(np.int32), 127).astype(np.uint8)
cls = (ceil.astype(np.uint8) << 7) | tq

# normals + label smoothing from 16 nearest neighbours
t0 = time.time()
tree = cKDTree(pos.astype(np.float32), leafsize=32, balanced_tree=False, compact_nodes=False)
print('tree', round(time.time() - t0, 1), 's', flush=True)
K = 16
nrm = np.zeros((n, 3), np.float32); lab_s = np.empty(n, np.uint8)
B = 250_000
for a in range(0, n, B):
    q = pos[a:a + B].astype(np.float32)
    _, idx = tree.query(q, k=K, workers=-1)
    nb = pos[idx].astype(np.float32)                       # (b, K, 3)
    nb -= nb.mean(1, keepdims=True)
    cov = np.einsum('bki,bkj->bij', nb, nb)
    w, v = np.linalg.eigh(cov)
    nrm[a:a + B] = v[:, :, 0]
    L = lab[idx]                                            # (b, K) majority vote
    counts = np.zeros((len(L), 34), np.int16)
    np.add.at(counts, (np.repeat(np.arange(len(L)), K), L.ravel()), 1)
    lab_s[a:a + B] = counts.argmax(1)
    if (a // B) % 8 == 0:
        print(f'  {a + len(q):,}/{n:,}  {time.time() - t0:.0f}s', flush=True)
changed = (lab_s != lab).mean(); print('labels changed by smoothing', round(changed, 3), flush=True)

# octahedral encode (orientation is resolved in the shader, so the sign does not matter)
nv = nrm / np.maximum(np.abs(nrm).sum(1, keepdims=True), 1e-9)
ox, oy = nv[:, 0], nv[:, 1]
neg = nv[:, 2] < 0
ox2 = np.where(neg, (1 - np.abs(nv[:, 1])) * np.sign(nv[:, 0] + 1e-12), ox)
oy2 = np.where(neg, (1 - np.abs(nv[:, 0])) * np.sign(nv[:, 1] + 1e-12), oy)
oct_ = np.stack([ox2, oy2], 1)
octq = np.clip(np.rint((oct_ * 0.5 + 0.5) * 255), 0, 255).astype(np.uint8)
np.savez(out, pos=pos.astype(np.float32), rgb=rgb, cls=cls, oct=octq, lab=lab_s, lab_raw=lab)
print('saved', out, round(time.time() - t0), 's', flush=True)
