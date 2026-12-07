import sys, json, time, hashlib, os
from playwright.sync_api import sync_playwright
BASE = 'http://localhost:4173/'
W = './work2/'
SP, PC = '30b0ea4da3fb7e8990874bc6aa61702a', '9bd0dbc5d4a4b3eeeba8ee9ee457f9e5'
ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
res = {}

def mk(p, vw, vh, scale=1, **kw):
    b = p.chromium.launch(args=ARGS)
    ctx = b.new_context(viewport={'width': vw, 'height': vh}, device_scale_factor=scale, has_touch=vw < 500, **kw)
    pg = ctx.new_page(); logs, reqs = [], []
    pg.on('console', lambda m: logs.append(f'{m.type}: {m.text}') if m.type == 'error' else None)
    pg.on('pageerror', lambda e: logs.append('pageerror: ' + str(e)))
    pg.on('request', lambda r: reqs.append(r.url))
    pg.route('**/_blob/**', lambda r: r.fulfill(path=W + ('sp.glb' if SP in r.request.url else 'pc.glb'), headers={'content-type': 'model/gltf-binary'}))
    pg.route('**/fonts.g*/**', lambda r: r.abort())
    return b, pg, logs, reqs

def scroll_p(pg, p):
    pg.evaluate("""(p)=>{const s=document.querySelector('.story');const st=document.querySelector('.story-stage');
      const top=s.getBoundingClientRect().top+window.scrollY; const total=s.offsetHeight-st.offsetHeight; window.scrollTo(0, top+p*total);}""", p)

def settle(pg, t=1.6):
    time.sleep(t)

def shot(pg, name): 
    f = W + name; pg.screenshot(path=f); return hashlib.md5(open(f, 'rb').read()).hexdigest()

def run_main(p, tag, vw, vh, scale, theme='light'):
    b, pg, logs, reqs = mk(p, vw, vh, scale, color_scheme=theme)
    pg.goto(BASE); pg.wait_for_selector('h1'); time.sleep(1)
    out = {}
    out['initial_blob'] = [u for u in reqs if '/_blob/' in u]; out['initial_engine_chunk'] = [u for u in reqs if 'engine-' in u]
    out['initial_js'] = [u.split('/')[-1] for u in reqs if u.endswith('.js')]
    pg.evaluate("window.scrollTo(0,0)")
    # approach: scroll until story within 1.5 vh
    top = pg.evaluate("document.querySelector('.story').getBoundingClientRect().top + scrollY")
    time.sleep(1.0); out['blob_after_1s_idle_at_load'] = [u for u in reqs if '/_blob/' in u]
    out['blob_after_idle_no_scroll'] = [u for u in reqs if '/_blob/' in u]
    pg.evaluate('window.scrollTo(0, 30)'); time.sleep(1.0)
    out['blob_after_first_scroll'] = [u.split('/')[-1] for u in reqs if '/_blob/' in u]
    pg.wait_for_function("document.querySelector('.story').dataset.mode==='live'", timeout=90000)
    out['blob_at_1.3vh_away'] = [u.split('/')[-1] for u in reqs if '/_blob/' in u]
    hashes = {}
    for p_ in [0.0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0]:
        scroll_p(pg, p_); settle(pg, 1.0)
        hashes[p_] = shot(pg, f'story_{tag}_p{int(p_*100):03d}.png')
    # backwards exactness
    scroll_p(pg, 0.3); settle(pg, 1.0); h2 = shot(pg, f'story_{tag}_back030.png')
    scroll_p(pg, 0.55); settle(pg, 1.0); h3 = shot(pg, f'story_{tag}_back055.png')
    out['back_matches_030'] = hashes[0.3] == h2
    scroll_p(pg, 0.6); settle(pg, 1.0); h4 = shot(pg, f'story_{tag}_back060.png'); out['back_matches_060'] = hashes[0.6] == h4
    # fast scroll test: many scroll events then end exactly at 0.8
    for i in range(20): scroll_p(pg, 0.2 + 0.03 * i); time.sleep(0.02)
    scroll_p(pg, 0.8); settle(pg, 1.2); out['fast_end_matches_080'] = hashes[0.8] == shot(pg, f'story_{tag}_fast080.png')
    pg.evaluate("location.hash='#debug'"); time.sleep(0.6)
    out['hud'] = pg.inner_text('.story-hud'); shot(pg, f'story_{tag}_hud.png')
    # free viewer from step 5, 3 times
    scroll_p(pg, 1.0); settle(pg, 1.0)
    for i in range(3):
        pg.click('.story-open'); pg.wait_for_selector('.viewer', timeout=20000)
        pg.wait_for_selector('.vload', state='detached', timeout=120000) if pg.query_selector('.vload') else None
        time.sleep(1.5)
        out[f'canvases_open_{i}'] = pg.evaluate("document.querySelectorAll('canvas').length")
        if i == 0: shot(pg, f'story_{tag}_free_open.png')
        pg.click('.viewer button:has-text("閉じる")'); time.sleep(1.5)
        out[f'canvases_closed_{i}'] = pg.evaluate("document.querySelectorAll('canvas').length")
        out[f'p_after_close_{i}'] = pg.evaluate("document.querySelector('.story-hud').textContent.split('\\n')[0]")
    shot(pg, f'story_{tag}_after_close.png')
    out['blob_total'] = [u.split('/')[-1] for u in reqs if '/_blob/' in u]
    out['logs'] = [l for l in logs if 'ERR_FAILED' not in l]
    res[tag] = out; b.close()

def run_stills(p, tag, **kw):
    b, pg, logs, reqs = mk(p, 1280, 800, 1, **kw.get('ctx', {}))
    if kw.get('nogl'):
        pg.add_init_script("const g=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t,...a){if(t==='webgl2')return null;return g.call(this,t,...a)}")
    pg.goto(BASE); pg.wait_for_selector('h1'); time.sleep(0.5)
    for p_ in [0.1, 0.5, 0.9]:
        scroll_p(pg, p_); time.sleep(1.2)
        shot(pg, f'story_{tag}_p{int(p_*100):03d}.png')
    out = {'blob': [u for u in reqs if '/_blob/' in u], 'note': pg.inner_text('.story-note') if pg.query_selector('.story-note') else None,
           'open_button_works': None, 'logs': [l for l in logs if 'ERR_FAILED' not in l]}
    scroll_p(pg, 1.0); time.sleep(0.8)
    pg.click('.story-open'); time.sleep(1.5)
    out['open_button_result'] = 'viewer' if pg.query_selector('.viewer') else ('failure-msg' if pg.query_selector('.failure') else 'none')
    out['stills_on'] = pg.evaluate("[...document.querySelectorAll('.story-stills img.on')].length")
    res[tag] = out; b.close()

with sync_playwright() as p:
    which = sys.argv[1:] or ['desktop', 'mobile', 'dark', 'reduced', 'nogl']
    if 'desktop' in which: run_main(p, 'desktop', 1280, 800, 1)
    if 'mobile' in which: run_main(p, 'mobile', 390, 844, 2)
    if 'dark' in which: run_main(p, 'dark', 1280, 800, 1, 'dark')
    if 'reduced' in which: run_stills(p, 'reduced', ctx={'reduced_motion': 'reduce'})
    if 'nogl' in which: run_stills(p, 'nogl', nogl=True)
print(json.dumps(res, indent=1))
