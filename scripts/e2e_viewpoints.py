"""Render every in-room viewpoint (desktop = PC tier, phone = mobile tier) into ./work/viewpoints/.
Requires: VITE_DATA_BASE=./data/ build + data/ copied into dist/data/, `npx vite preview --port 4173`."""
import sys, json, time, os
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:4173/'
OUT = './work/viewpoints/'
os.makedirs(OUT, exist_ok=True)
IDS = [('r2-door', 'R2 入口から'), ('r2-near', 'R2 手前の角'), ('r2-far', 'R2 奥の角'),
       ('r1-door', 'R1 入口から'), ('r1-near', 'R1 手前の角'), ('r1-far', 'R1 奥の角')]
ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']

def open_viewer(p, vw, vh, scale, logs):
    b = p.chromium.launch(args=ARGS)
    ctx = b.new_context(viewport={'width': vw, 'height': vh}, device_scale_factor=scale, has_touch=vw < 500)
    pg = ctx.new_page()
    pg.on('console', lambda m: logs.append(f'{m.type}: {m.text}') if m.type in ('error', 'warning') else None)
    pg.on('pageerror', lambda e: logs.append('pageerror: ' + str(e)))
    pg.route('**/fonts.g*/**', lambda r: r.abort())
    pg.goto(BASE); pg.wait_for_selector('h1'); time.sleep(0.5)
    pg.click('text=3Dで見る'); pg.wait_for_selector('.viewer')
    try:
        pg.wait_for_selector('.vload', timeout=20000); pg.wait_for_selector('.vload', state='detached', timeout=120000)
        pg.wait_for_function("!document.querySelector('.vtitle span')?.textContent.includes('読み込み中')", timeout=180000)
    except Exception:
        logs.append('load timeout')
    time.sleep(2)
    return b, pg

def interior(pg, label):  # the 視点 viewpoints live in a dropdown menu
    pg.click('.viewer .imenu-btn'); pg.click(f'.imenu [role=menuitemradio]:text-is("{label}")')

def cam(pg):  # camera state through a fly: not exposed; read nothing, just wait
    time.sleep(2.2)

def drag(pg, dx, dy, vw, vh):
    x, y = vw // 2, vh // 3
    pg.mouse.move(x, y); pg.mouse.down()
    for i in range(1, 9): pg.mouse.move(x + dx * i / 8, y + dy * i / 8); time.sleep(0.1)
    pg.mouse.up(); time.sleep(1.2)

def run(p, tag, vw, vh, scale, ids):
    ids_subset = len(ids) < len(IDS)
    logs = []
    b, pg = open_viewer(p, vw, vh, scale, logs)
    pg.screenshot(path=f'{OUT}{tag}_overview_initial.png')
    for id_, label in IDS:
        if id_ not in ids: continue
        interior(pg, label); cam(pg)
        pg.screenshot(path=f'{OUT}{tag}_{id_}.png')
    if tag == 'desktop' and not ids_subset:
        interior(pg, 'R2 入口から'); cam(pg)
        drag(pg, 160, 0, vw, vh); pg.screenshot(path=f'{OUT}{tag}_r2-door_lookaround.png')
        pg.mouse.move(vw // 2, vh // 2); pg.mouse.wheel(0, -400); time.sleep(1)
        pg.screenshot(path=f'{OUT}{tag}_r2-door_wheel.png')
        pg.click('.viewer .roomlabel.link:has-text("R1")') if pg.query_selector('.viewer .roomlabel.link:visible') else None
        time.sleep(0.5)
        for k in ['廊下', '搬入経路（R2入口）']:
            pg.click(f'.viewer button:text-is("{k}")'); cam(pg)
            pg.screenshot(path=f'{OUT}{tag}_after_{k[:2]}.png')
        interior(pg, 'R1 手前の角'); cam(pg)
    pg.click('.viewer button:text-is("リセット")'); cam(pg); time.sleep(1)
    pg.screenshot(path=f'{OUT}{tag}_overview_restored.png')
    drag(pg, 120, 40, vw, vh); pg.screenshot(path=f'{OUT}{tag}_overview_dragged.png')
    # tap-target sizes
    sizes = pg.evaluate("[...document.querySelectorAll('.vtools .vbtn')].map(b=>{const r=b.getBoundingClientRect();return [b.textContent,Math.round(r.width),Math.round(r.height)]})")
    b.close()
    return {'logs': logs, 'small_buttons': [s for s in sizes if s[2] < 40 or s[1] < 40]}

if __name__ == '__main__':
    with sync_playwright() as p:
        which = [a for a in sys.argv[1:] if a in ('desktop', 'mobile')] or ['desktop', 'mobile']
        only = [a for a in sys.argv[1:] if a not in ('desktop', 'mobile')]
        res = {}
        if 'desktop' in which: res['desktop'] = run(p, 'desktop', 1440, 900, 1, only or [i for i, _ in IDS])
        if 'mobile' in which: res['mobile'] = run(p, 'mobile', 390, 844, 2, only or [i for i, _ in IDS])
    print(json.dumps(res, ensure_ascii=False, indent=1))
