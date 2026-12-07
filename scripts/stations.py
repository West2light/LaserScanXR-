"""Detect scanner-position holes on the floor, apply manual corrections, write check image.
Usage: python3 scripts/stations.py work/full.npz work/stations_auto.json work/stations_check.png [stations.json]
Source-frame metres. Auto detection = local maxima of the distance transform of empty floor cells."""
import sys, json, numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
d = np.load(sys.argv[1]); pos = d['pos']; cx, cy = 12.9525, 4.8895
X = pos[:, 0] + cx; Y = -pos[:, 2] + cy; H = pos[:, 1]
cell = 0.05
x0, x1, y0, y1 = 7.7, 18.2, -4.2, 14.0
nx, ny = int(np.ceil((x1 - x0) / cell)) + 1, int(np.ceil((y1 - y0) / cell)) + 1
m = (H < 0.25) & (X > x0) & (X < x1 - 0.01) & (Y > y0) & (Y < y1 - 0.01)
ix = ((X[m] - x0) / cell).astype(int); iy = ((Y[m] - y0) / cell).astype(int)
g = np.zeros((ny, nx), np.int32); np.add.at(g, (iy, ix), 1)
occ = ndi.binary_closing(g > 0, iterations=1)
# interior mask: cells inside the scanned footprint (closing a lot to fill the holes themselves)
foot = ndi.binary_closing(g > 0, structure=np.ones((3, 3)), iterations=14)
foot = ndi.binary_fill_holes(foot)
empty = foot & ~occ
dist = ndi.distance_transform_edt(empty) * cell
mx = ndi.maximum_filter(dist, size=int(1.2 / cell))
pk = np.argwhere((dist == mx) & (dist > 0.55))
auto = [{'x': round(x0 + (j + .5) * cell, 2), 'y': round(y0 + (i + .5) * cell, 2), 'r': round(float(dist[i, j]), 2)} for i, j in pk]
auto.sort(key=lambda s: -s['r'])
json.dump(auto, open(sys.argv[2], 'w'), indent=1)
st = json.load(open(sys.argv[4])) if len(sys.argv) > 4 else None
# image
s = 60
img_w, img_h = int((x1 - x0) * s), int((y1 - y0) * s)
gray = np.clip(np.log1p(g) * 60, 0, 255).astype(np.uint8)
im = Image.fromarray(np.array(Image.fromarray(gray).resize((img_w, img_h), Image.NEAREST))[::-1]).convert('RGB')
dr = ImageDraw.Draw(im)
P = lambda X_, Y_: ((X_ - x0) * s, (y1 - Y_) * s)
for gx in range(8, 19):
    a, _ = P(gx, 0); dr.line([a, 0, a, im.height], fill=(40, 70, 200)); dr.text((a + 2, 2), f'x{gx}', fill=(255, 255, 0))
for gy in range(-4, 15, 2):
    _, b = P(0, gy); dr.line([0, b, im.width, b], fill=(40, 70, 200)); dr.text((2, b + 2), f'y{gy}', fill=(255, 255, 0))
for a in auto:
    px, py = P(a['x'], a['y']); dr.ellipse([px - 5, py - 5, px + 5, py + 5], outline=(0, 255, 0), width=2)
if st:
    for k, a in enumerate(st):
        px, py = P(a['x'], a['y']); dr.ellipse([px - 9, py - 9, px + 9, py + 9], outline=(255, 60, 60), width=3)
        dr.text((px + 11, py - 6), str(k + 1), fill=(255, 120, 120))
im.save(sys.argv[3]); print(len(auto), 'auto candidates', im.size)
