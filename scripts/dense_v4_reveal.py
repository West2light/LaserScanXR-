"""Recompute the reveal time (class byte bits 0-6) of a prep4 file from the stations in scene.json.
Usage: python3 scripts/dense_v4_reveal.py <prep_in.npz> <src/scene.json> <prep_out.npz>
t = (order of the nearest station + min(distance / revealRadius, 1)) / number of stations  (same rule as dense_v4_prep.py)"""
import sys, json, numpy as np
src, scene_path, out = sys.argv[1:4]
P = dict(np.load(src)); scene = json.load(open(scene_path))
pos = P['pos']; cls = P['cls']
st = np.array([[q['x'], q['z']] for q in scene['stations']]); order = np.array([q['order'] for q in scene['stations']])
N = len(st); R = scene['story']['revealRadius']; n = len(pos)
t = np.empty(n)
for a in range(0, n, 1_000_000):
    p = pos[a:a + 1_000_000].astype(np.float64)
    d2 = (p[:, None, 0] - st[None, :, 0]) ** 2 + (p[:, None, 2] - st[None, :, 1]) ** 2
    k = d2.argmin(1); t[a:a + len(p)] = (order[k] + np.minimum(np.sqrt(d2[np.arange(len(p)), k]) / R, 1.0)) / N
tq = np.minimum((t * 127.999).astype(np.int32), 127).astype(np.uint8)
P['cls'] = (cls & 0x80) | tq
np.savez(out, **P)
print('stations', N, 'points', n, 'saved', out)
