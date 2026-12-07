import sys, time, json
sys.argv = ['x']; exec(open('./scripts/e2e_story.py').read().split("with sync_playwright() as p:")[0])
out = {}
with sync_playwright() as p:
    # context lost
    b, pg, logs, reqs = mk(p, 1280, 800)
    pg.goto(BASE); time.sleep(0.8); pg.evaluate('window.scrollTo(0,30)')
    pg.wait_for_function("document.querySelector('.story').dataset.mode==='live'", timeout=90000)
    scroll_p(pg, 0.5); time.sleep(1)
    pg.evaluate("document.querySelector('.story-canvas canvas').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()")
    time.sleep(1.5)
    out['context_lost'] = {'mode': pg.evaluate("document.querySelector('.story').dataset.mode"), 'note': pg.inner_text('.story-note'), 'stills_on': pg.evaluate("document.querySelectorAll('.story-stills img.on').length")}
    shot(pg, 'story_ctxlost.png')
    pg.click('.story-retry'); 
    try:
        pg.wait_for_function("document.querySelector('.story').dataset.mode==='live'", timeout=30000); out['retry'] = 'live'
    except Exception: out['retry'] = 'not live: ' + pg.evaluate("document.querySelector('.story').dataset.mode")
    b.close()
    # load failure
    b, pg, logs, reqs = mk(p, 1280, 800)
    pg.unroute('**/_blob/**'); pg.route('**/_blob/**', lambda r: r.fulfill(status=500, body='x'))
    pg.goto(BASE); pg.wait_for_timeout(800); pg.evaluate('window.scrollTo(0,30)'); pg.wait_for_timeout(3000)
    out['load_failure'] = {'mode': pg.evaluate("document.querySelector('.story').dataset.mode"), 'note': pg.inner_text('.story-note') if pg.query_selector('.story-note') else None}
    shot(pg, 'story_loadfail.png'); b.close()
    # low fps: CPU throttle
    b, pg, logs, reqs = mk(p, 390, 844, 2)
    pg.goto(BASE + '#debug'); pg.wait_for_timeout(800); pg.evaluate('window.scrollTo(0,30)')
    pg.wait_for_function("document.querySelector('.story').dataset.mode==='live'", timeout=90000)
    pg.evaluate("(()=>{const spin=()=>{const t=performance.now();while(performance.now()-t<65);requestAnimationFrame(spin)};requestAnimationFrame(spin)})()")
    modes = []
    for rnd in range(8):
        for i in range(80):
            scroll_p(pg, 0.35 + 0.0015 * i + 0.1 * (rnd % 2)); pg.wait_for_timeout(20)
        pg.wait_for_timeout(300); modes.append(pg.evaluate("document.querySelector('.story').dataset.mode + ' ' + (document.querySelector('.story-hud')?.textContent.split('\\n')[2]||'')"))
        if pg.query_selector('.story-note'): break
    out['lowfps_modes'] = modes; out['lowfps_note'] = pg.inner_text('.story-note') if pg.query_selector('.story-note') else None
    shot(pg, 'story_lowfps.png'); b.close()
print(json.dumps(out, indent=1, ensure_ascii=False))
