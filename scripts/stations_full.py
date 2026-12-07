"""Find scanner positions on the whole building: a tripod leaves an empty, roughly round patch in the floor scan.
Usage: python3 scripts/stations_full.py prep_full.npz src/scene.json out_candidates.json out_check.png
Works in the demo frame (x, z; y up). Floor = class label 2 (floor) points below 0.3 m above their local floor.
Existing stations from scene.json are drawn in red, new candidates in green with their radius."""
import sys, json, numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

d = np.load(sys.argv[1]); scene = json.load(open(sys.argv[2]))
pos, lab = d['pos'], d['lab']
fl = pos[lab == 2]
cell = 0.04
x0, z0 = fl[:, 0].min() - 0.5, fl[:, 2].min() - 0.5
x1, z1 = fl[:, 0].max() + 0.5, fl[:, 2].max() + 0.5
nx, nz = int((x1 - x0) / cell) + 1, int((z1 - z0) / cell) + 1
ix = ((fl[:, 0] - x0) / cell).astype(int); iz = ((fl[:, 2] - z0) / cell).astype(int)
g = np.zeros((nz, nx), np.int32); np.add.at(g, (iz, ix), 1)
occ = g > 0
foot = ndi.binary_fill_holes(ndi.binary_closing(occ, structure=np.ones((3, 3)), iterations=10))
empty = foot & ~ndi.binary_closing(occ, iterations=1)
lbl, n = ndi.label(empty)
cands = []
for k, sl in enumerate(ndi.find_objects(lbl), start=1):
    m = lbl[sl] == k
    area = m.sum() * cell * cell
    if not (0.03 < area < 0.6):
        continue
    h, w = m.shape
    r_eq = np.sqrt(area / np.pi)
    fill = area / (h * w * cell * cell)             # round-ish blobs fill ~0.6-0.8 of their box
    aspect = max(h, w) / max(1, min(h, w))
    if aspect > 1.8 or fill < 0.45:
        continue
    cz, cxk = ndi.center_of_mass(m)
    x = x0 + (sl[1].start + cxk + 0.5) * cell; z = z0 + (sl[0].start + cz + 0.5) * cell
    # the ring around the hole must be well covered by floor (otherwise it is furniture shadow)
    i0, j0 = int((z - z0) / cell), int((x - x0) / cell); R = int((r_eq + 0.25) / cell)
    yy, xx = np.ogrid[-R:R + 1, -R:R + 1]
    ring = (xx * xx + yy * yy <= R * R) & (xx * xx + yy * yy >= (R - 3) ** 2)
    sub = occ[max(0, i0 - R):i0 + R + 1, max(0, j0 - R):j0 + R + 1]
    if sub.shape != ring.shape:
        continue
    cover = sub[ring].mean()
    if cover < 0.7:
        continue
    cands.append({'x': round(float(x), 3), 'z': round(float(z), 3), 'r': round(float(r_eq), 3), 'cover': round(float(cover), 2)})
known = [(s['x'], s['z']) for s in scene['stations']]
for c in cands:
    c['near_known'] = round(float(min(np.hypot(c['x'] - a, c['z'] - b) for a, b in known)), 2)
json.dump(cands, open(sys.argv[3], 'w'), indent=1)

s = 40
img = np.clip(np.log1p(g) * 70, 0, 255).astype(np.uint8)
im = Image.fromarray(img).resize((nx * s // 25, nz * s // 25), Image.NEAREST).convert('RGB')
sc = im.width / nx
dr = ImageDraw.Draw(im)
P = lambda x, z: ((x - x0) / cell * sc, (z - z0) / cell * sc)
for gx in range(int(x0), int(x1) + 1, 2):
    a, _ = P(gx, 0); dr.line([a, 0, a, im.height], fill=(30, 50, 140)); dr.text((a + 2, 2), f'x{gx}', fill=(255, 255, 0))
for gz in range(int(z0), int(z1) + 1, 2):
    _, b = P(0, gz); dr.line([0, b, im.width, b], fill=(30, 50, 140)); dr.text((2, b + 2), f'z{gz}', fill=(255, 255, 0))
for c in cands:
    px, py = P(c['x'], c['z']); rr = max(6, c['r'] / cell * sc)
    dr.ellipse([px - rr, py - rr, px + rr, py + rr], outline=(0, 255, 0), width=2)
for k, (a, b) in enumerate(known):
    px, py = P(a, b); dr.ellipse([px - 9, py - 9, px + 9, py + 9], outline=(255, 60, 60), width=3); dr.text((px + 10, py - 6), str(k + 1), fill=(255, 120, 120))
im.save(sys.argv[4]); print(len(cands), 'candidates; image', im.size)
for c in sorted(cands, key=lambda c: -c['near_known']):
    print(c)
