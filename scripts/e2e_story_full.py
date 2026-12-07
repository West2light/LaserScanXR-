"""Scroll-story smoke test (whole-building story): screenshots at several progress values, forward then back.
Setup: VITE_DATA_BASE=./data/ npx vite build && mkdir -p dist/data && cp data/*.glb dist/data/ && (cd dist && python3 -m http.server 4173)
Usage: python3 scripts/e2e_story_full.py [desktop|mobile] [out_dir]   (default out: ./work/story/)"""
import os, sys, time
from playwright.sync_api import sync_playwright

ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
BASE = os.environ.get('BASE', 'http://localhost:4173/')
MODE = sys.argv[1] if len(sys.argv) > 1 else 'desktop'
OUT = sys.argv[2] if len(sys.argv) > 2 else './work/story/'
PS = [0.05, 0.19, 0.27, 0.33, 0.39, 0.5, 0.59, 0.66, 0.74, 0.8, 0.95]
os.makedirs(OUT, exist_ok=True)

SCROLL_TO = """(p) => { const s = document.querySelector('.story'); const st = document.querySelector('.story-stage');
  const top = s.getBoundingClientRect().top + window.scrollY; const total = s.offsetHeight - st.offsetHeight;
  window.scrollTo(0, top + p * total); }"""

with sync_playwright() as pw:
    b = pw.chromium.launch(args=ARGS)
    kw = dict(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True) if MODE == 'mobile' \
        else dict(viewport={'width': 1280, 'height': 800})
    pg = b.new_page(**kw)
    logs = []
    pg.on('console', lambda m: m.type in ('error', 'warning') and logs.append(m.text))
    pg.on('pageerror', lambda e: logs.append('pageerror: ' + str(e)))
    pg.route('**/fonts.g*/**', lambda r: r.abort())
    pg.goto(BASE + '#debug'); pg.wait_for_selector('h1')
    pg.mouse.wheel(0, 300); time.sleep(0.5)
    pg.evaluate(SCROLL_TO, 0.0)
    pg.wait_for_function("document.querySelector('.story')?.dataset.mode === 'live'", timeout=240000)
    time.sleep(1.5)
    for p in PS:
        pg.evaluate(SCROLL_TO, p); time.sleep(1.2)
        pg.screenshot(path=f'{OUT}{MODE}_p{int(p * 100):02d}.png')
    hud = pg.inner_text('.story-hud') if pg.query_selector('.story-hud') else ''
    for p in reversed(PS[:-1]):
        pg.evaluate(SCROLL_TO, p); time.sleep(0.25)
    pg.evaluate(SCROLL_TO, PS[0]); time.sleep(1.2)
    pg.screenshot(path=f'{OUT}{MODE}_back_p{int(PS[0] * 100):02d}.png')
    print('HUD:', hud.replace('\n', ' | '))
    print('console:', [l for l in logs if 'ERR_FAILED' not in l and 'ReadPixels' not in l][:8])
    b.close()
