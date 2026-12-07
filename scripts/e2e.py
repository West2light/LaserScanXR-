import sys, json, time
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:4173/'
W = './work/'
res = {}
def run(p, name, vw, vh, scale, hash_=''):
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    ctx = b.new_context(viewport={'width': vw, 'height': vh}, device_scale_factor=scale, has_touch=vw < 500)
    pg = ctx.new_page()
    logs, reqs = [], []
    pg.on('console', lambda m: logs.append(f'{m.type}: {m.text}') if m.type in ('error', 'warning') else None)
    pg.on('pageerror', lambda e: logs.append('pageerror: ' + str(e)))
    pg.on('request', lambda r: reqs.append(r.url))
    def route(r):
        f = 'sp.glb' if '30b0ea4da3fb7e8990874bc6aa61702a' in r.request.url else 'pc.glb'
        r.fulfill(path=W + f, headers={'content-type': 'model/gltf-binary', 'content-length': str(__import__('os').path.getsize(W + f))})
    pg.route('**/_blob/**', route)
    pg.route('**/fonts.g*/**', lambda r: r.abort())
    pg.goto(BASE + hash_)
    pg.wait_for_selector('h1')
    time.sleep(0.5)
    before = [u for u in reqs if '/_blob/' in u]
    pg.screenshot(path=W + f'shot_{name}_hero.png', full_page=True)
    pg.click('text=3Dで見る')
    pg.wait_for_selector('.viewer')
    try:
        pg.wait_for_selector('.vload', timeout=20000); pg.wait_for_selector('.vload', state='detached', timeout=90000)
    except Exception as e:
        logs.append('load timeout')
    time.sleep(2.5)
    pg.screenshot(path=W + f'shot_{name}_viewer.png')
    out = {'blob_before_tap': before, 'blob_after': [u for u in reqs if '/_blob/' in u], 'logs': logs}
    if name == 'desktop':
        pg.click('.viewer .imenu-btn'); pg.click('.imenu [role=menuitemradio]:has-text("搬入経路")'); time.sleep(2)
        pg.screenshot(path=W + f'shot_{name}_route.png')
        pg.click('.viewer button:has-text("高さ")'); pg.click('.viewer .imenu-btn'); pg.click('.imenu [role=menuitemradio]:has-text("廊下")'); time.sleep(2)
        pg.screenshot(path=W + f'shot_{name}_height.png')
        pg.click('.viewer button:has-text("実写")'); pg.click('.viewer button:has-text("リセット")'); time.sleep(1.5)
        pg.click('.viewer button:has-text("天井を隠す")'); time.sleep(0.8)
        pg.screenshot(path=W + f'shot_{name}_ceiling.png')
        pg.click('.viewer button:has-text("天井を隠す")')
        # drag interaction
        pg.mouse.move(640, 400); pg.mouse.down(); 
        for i in range(8): pg.mouse.move(640 + i * 20, 400 + i * 6); time.sleep(0.3)
        pg.mouse.up(); time.sleep(1)
        pg.click('.viewer button:has-text("軽量")'); time.sleep(0.3)
        pg.wait_for_selector('.vload', state='detached', timeout=90000); time.sleep(1)
        out['hud'] = pg.inner_text('.hud') if hash_ == '#debug' else None
        pg.screenshot(path=W + f'shot_{name}_sp.png')
        # reopen thrice
        for i in range(3):
            pg.click('.viewer button:has-text("閉じる")'); time.sleep(0.3)
            assert pg.query_selector('.viewer') is None
            pg.click('text=3Dで見る'); pg.wait_for_selector('.vload', timeout=20000); pg.wait_for_selector('.vload', state='detached', timeout=90000); time.sleep(0.8)
        out['canvas'] = len(pg.query_selector_all('canvas'))
        pg.screenshot(path=W + f'shot_{name}_reopen.png')
    out['webgl2'] = pg.evaluate("!!document.createElement('canvas').getContext('webgl2')")
    res[name] = out
    b.close()
with sync_playwright() as p:
    import sys
    which=sys.argv[1:] or ['desktop','mobile','narrow']
    if 'desktop' in which: run(p, 'desktop', 1280, 800, 1, '#debug')
    if 'mobile' in which: run(p, 'mobile', 390, 844, 2)
    if 'narrow' in which: run(p, 'narrow', 360, 640, 1)
print(json.dumps(res, indent=1))
