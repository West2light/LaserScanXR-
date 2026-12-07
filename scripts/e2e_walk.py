"""Walk-through zoom check: wheel through the R2 door hotspot, walk inside R1, back out, overview.
Same setup as e2e_viewpoints.py (VITE_DATA_BASE=./data/ build + dist/data/, `npx vite preview --port 4173`).
Screenshots go to ./work/walk/ (optionally a tag: python3 scripts/e2e_walk.py <tag>)."""
import os, sys, time, importlib.util
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('vp', os.path.join(HERE, 'e2e_viewpoints.py'))
vp = importlib.util.module_from_spec(spec); spec.loader.exec_module(vp)
TAG = sys.argv[1] if len(sys.argv) > 1 else 'walk'
OUT = f'./work/{TAG}/'
os.makedirs(OUT, exist_ok=True)

def wheel(pg, notches, x, y):
    pg.mouse.move(x, y)
    for _ in range(abs(notches)): pg.mouse.wheel(0, -100 if notches > 0 else 100); time.sleep(0.12)
    time.sleep(1.6)

with sync_playwright() as p:
    logs = []
    b, pg = vp.open_viewer(p, 1440, 900, 1, logs)
    pg.click('button.hotspot >> nth=0'); time.sleep(2.2); pg.screenshot(path=OUT + 'a0_r2door.png')
    for k in range(1, 4):
        wheel(pg, 5, 725, 430); pg.screenshot(path=OUT + f'a{k}_in{k * 5}.png')   # cursor over the R2 label
    vp.interior(pg, 'R1 入口から'); time.sleep(2.4); pg.screenshot(path=OUT + 'b0_r1door.png')
    wheel(pg, 4, 300, 380); pg.screenshot(path=OUT + 'b1_in4_left.png')
    wheel(pg, -4, 300, 380); pg.screenshot(path=OUT + 'b2_out4.png')
    pg.click('text=リセット'); time.sleep(2.4); pg.screenshot(path=OUT + 'c0_overview.png')
    wheel(pg, 3, 720, 450); pg.screenshot(path=OUT + 'c1_overview_in3.png')
    errs = [l for l in logs if 'ERR_FAILED' not in l and 'ReadPixels' not in l]
    print('\n'.join(errs) or 'no console errors')
    b.close()
