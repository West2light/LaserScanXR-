"""Capture the fallback stills (story, one per step, landscape + portrait) and the hero poster from the live renderer.
Setup: VITE_DATA_BASE=./data/ npx vite build && mkdir -p dist/data && cp data/*.glb dist/data/ && (cd dist && python3 -m http.server 4173)
Usage: python3 scripts/capture_stills.py   -> writes src/assets/stills/*.webp and src/assets/poster.webp"""
import io, json, os, time
from PIL import Image
from playwright.sync_api import sync_playwright

ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
BASE = os.environ.get('BASE', 'http://localhost:4173/')
STEP_P = [0.18, 0.39, 0.58, 0.79, 0.98]
HIDE = '.story-steps,.story-counter,.story-rail,.story-skip,.story-credit,.story-marker,.story-hud,.story-note{visibility:hidden!important}'
SCROLL_TO = """(p) => { const s = document.querySelector('.story'); const st = document.querySelector('.story-stage');
  const top = s.getBoundingClientRect().top + window.scrollY; window.scrollTo(0, top + p * (s.offsetHeight - st.offsetHeight)); }"""

def save(png, path, size=None, q=45):
    im = Image.open(io.BytesIO(png)).convert('RGB')
    if size: im = im.resize(size, Image.LANCZOS)
    im.save(path, 'WEBP', quality=q, method=6)
    print(path, im.size, os.path.getsize(path))

with sync_playwright() as pw:
    b = pw.chromium.launch(args=ARGS)
    for orient, kw, size in ([] if os.environ.get('ONLY') == 'poster' else [('landscape', dict(viewport={'width': 1080, 'height': 675}), None),
                             ('portrait', dict(viewport={'width': 432, 'height': 936}, device_scale_factor=1.5), (648, 1404))]):
        pg = b.new_page(**kw); pg.route('**/fonts.g*/**', lambda r: r.abort())
        pg.goto(BASE); pg.wait_for_selector('h1'); pg.mouse.wheel(0, 300); time.sleep(0.4)
        pg.evaluate(SCROLL_TO, 0.0)
        pg.wait_for_function("document.querySelector('.story')?.dataset.mode === 'live'", timeout=240000)
        pg.add_style_tag(content=HIDE); time.sleep(1)
        stage = pg.query_selector('.story-stage')
        for i, p in enumerate(STEP_P, start=1):
            pg.evaluate(SCROLL_TO, p); time.sleep(1.3)
            save(stage.screenshot(), f'src/assets/stills/{orient}-{i}.webp', size)
        pg.close()
    # poster: free viewer on the whole building (detailed tier), ceiling hidden, UI hidden
    pg = b.new_page(viewport={'width': 1200, 'height': 800}); pg.route('**/fonts.g*/**', lambda r: r.abort())
    pg.goto(BASE + '#debug'); pg.wait_for_selector('h1'); pg.click('text=3Dで見る')
    pg.wait_for_function("window.__viewer && window.__viewer.tier === 'bpc' && !document.querySelector('.vload') && !(document.querySelector('.vtitle span')?.textContent ?? '').includes('読み込み中')", timeout=300000)
    pg.add_style_tag(content='.viewer > :not(.vcanvas), .hslayer, .hslayer *{visibility:hidden!important}')
    cam = json.load(open('src/scene.json'))['poster']
    pg.evaluate("(c) => { const e = window.__viewer; e.applyPreset({position: c.position, target: c.target}, true); e.invalidate(); }", cam)
    time.sleep(2)
    save(pg.query_selector('.vcanvas').screenshot(), 'src/assets/poster.webp', None, q=62)
    b.close()
