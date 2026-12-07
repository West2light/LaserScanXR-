"""Offline painter's-sort point renderer (poster + preset checks).
Usage: python3 scripts/render_preview.py work/full.npz scene.json outdir"""
import sys, json, numpy as np
from PIL import Image, ImageDraw, ImageFilter
d = np.load(sys.argv[1]); scene = json.load(open(sys.argv[2])); out = sys.argv[3]
pos, rgb, cls = d['pos'], d['rgb'], d['cls']
m = cls == 0
P = pos[m].astype(np.float64); C = rgb[m]
rng = np.random.default_rng(3); sel = rng.choice(len(P), min(len(P), 700000), replace=False); P, C = P[sel], C[sel]

def render(cam, tgt, W, H, fov=50, size=2.0, bg=(14, 17, 22), boost=1.15):
    cam = np.array(cam, float); tgt = np.array(tgt, float)
    f = tgt - cam; f /= np.linalg.norm(f)
    r = np.cross(f, [0, 1, 0]); r /= np.linalg.norm(r); u = np.cross(r, f)
    v = P - cam; z = v @ f; x = v @ r; y = v @ u
    ok = z > 0.3
    x, y, z, c = x[ok], y[ok], z[ok], C[ok]
    fl = 0.5 * H / np.tan(np.radians(fov / 2))
    px = (W / 2 + x / z * fl).astype(int); py = (H / 2 - y / z * fl).astype(int)
    ok = (px >= 1) & (px < W - 2) & (py >= 1) & (py < H - 2)
    px, py, z, c = px[ok], py[ok], z[ok], c[ok]
    o = np.argsort(-z); px, py, z, c = px[o], py[o], z[o], c[o]
    img = np.zeros((H, W, 3), np.uint8); img[:] = bg
    c = np.clip(c.astype(np.float32) * boost, 0, 255).astype(np.uint8)
    n = 2 if size >= 2 else 1
    for dx in range(n):
        for dy in range(n):
            img[py + dy - (n - 1) // 2, px + dx - (n - 1) // 2] = c
    return Image.fromarray(img)

if __name__ == '__main__' and not (len(sys.argv) > 4 and sys.argv[4] == 'stills'):
    import os; os.makedirs(out, exist_ok=True)
    cams = scene['cameras']
    for k, cv in cams.items():
        render(cv['position'], cv['target'], 900, 560).save(f'{out}/cam_{k}.png')
    pc = scene['poster']
    im = render(pc['position'], pc['target'], 1200, 800, fov=pc['fov'], size=2)
    im.save(f'{out}/poster.png')
    im.save(f'{out}/poster.webp', quality=70, method=6)
    print(os.path.getsize(f'{out}/poster.webp'))

# ---------------- story stills ----------------
# Same pure functions of p as src/story/storyState.ts
def sstep(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a))); return t * t * (3 - 2 * t)
def story_state(p):
    return dict(reveal=min(1.0, max(0.0, (p - 0.2) / 0.2)), ceilFade=sstep(0.4, 0.55, p), grey=1 - sstep(0.2, 0.5, p))

def render_story(scn, orient, p, W, H, tq, ceil, sparse=18):
    kf = [k for k in scn['story']['keyframes'][orient] if abs(k['p'] - p) < 1e-6][0]
    st = story_state(p); edge = scn['story']['edge']
    t = tq.astype(np.float64) / 127.0
    idx = np.arange(len(P_ALL))
    show = (t <= st['reveal'] + 1e-9) | (idx % sparse == 0)
    show &= ~((ceil == 1) & (st['ceilFade'] >= 0.999))
    pts, col, tt = P_ALL[show], C_ALL[show].astype(np.float32), t[show]
    grey = np.array([150, 158, 166], np.float32)
    col = col * (1 - st['grey']) + grey * st['grey']
    if 0 < st['reveal'] < 1:
        e = np.clip(1 - (st['reveal'] - tt) / edge, 0, 1) * (tt <= st['reveal'])
        acc = np.array([255, 116, 71], np.float32)
        col = col * (1 - e[:, None]) + acc * e[:, None]
    global P, C
    P, C = pts, np.clip(col, 0, 255).astype(np.uint8)
    return render(kf['position'], kf['target'], W, H, fov=kf['fov'], size=2, boost=1.1)

if __name__ == '__main__' and len(sys.argv) > 4 and sys.argv[4] == 'stills':
    import os
    full = np.load(sys.argv[1]); os.makedirs(out, exist_ok=True)
    P_ALL = full['pos'].astype(np.float64); C_ALL = full['rgb']; CE = full['cls']; TQ = full['tq']
    sel = np.random.default_rng(5).choice(len(P_ALL), 280000, replace=False); sel.sort()
    P_ALL, C_ALL, CE, TQ = P_ALL[sel], C_ALL[sel], CE[sel], TQ[sel]
    for orient, (W, H) in {'landscape': (1080, 675), 'portrait': (648, 900)}.items():
        for i, p in enumerate([0.2, 0.4, 0.6, 0.8, 1.0]):
            im = render_story(scene, orient, p, W, H, TQ, CE).filter(ImageFilter.GaussianBlur(0.8))
            f = f'{out}/{orient}-{i + 1}.webp'; im.save(f, quality=40, method=6)
            print(f, os.path.getsize(f))
