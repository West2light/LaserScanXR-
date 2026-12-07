import { useCallback, useEffect, useRef, useState } from 'react';
import scene from '../scene.json';
import { fetchGlb } from '../data/cache';
import { scanCount, stepOf, storyUniforms } from './storyState';
import { onNear, readProgress } from './scroll';

type Mode = 'idle' | 'loading' | 'live' | 'stills';
type Why = null | 'reduced' | 'webgl' | 'context' | 'load' | 'slow';
type EngineMod = typeof import('../viewer/engine');
type StoryEngine = InstanceType<EngineMod['StoryEngine']>;

const stills = import.meta.glob('../assets/stills/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const still = (o: string, i: number) => stills[`../assets/stills/${o}-${i}.webp`];
const N = scene.stations.length;
const R2 = scene.hotspots.find((h) => h.id === 'r2door')!;

const WHY: Record<Exclude<Why, null>, string> = {
  reduced: '動きを抑える設定のため、静止画で表示しています。',
  webgl: 'このブラウザでは3D表示（WebGL2）を使えないため、静止画で表示しています。',
  context: '3D表示が中断されたため、静止画で表示しています。',
  load: '点群データを読み込めなかったため、静止画で表示しています。',
  slow: '動作が重いため、静止画に切り替えました。',
};

function hasWebGL2() { try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; } }

interface Props { paused: boolean; debug: boolean; onOpenFree(): void }

export default function Story({ paused, debug, onOpenFree }: Props) {
  const section = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const counter = useRef<HTMLDivElement>(null);
  const counterN = useRef<HTMLSpanElement>(null);
  const marker = useRef<HTMLDivElement>(null);
  const hud = useRef<HTMLPreElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const eng = useRef<StoryEngine | null>(null);
  const mod = useRef<EngineMod | null>(null);
  const buf = useRef<ArrayBuffer | null>(null);
  const pRef = useRef(0);
  const dead = useRef(false);        // permanently in stills mode
  const loadStart = useRef(0);
  const pausedRef = useRef(paused); pausedRef.current = paused;

  const [nearRaw, setNearRaw] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const near = nearRaw && scrolled; // nothing is fetched at page load: needs the story within 1.5 screens AND a user scroll
  const [mode, setMode] = useState<Mode>('idle');
  const [why, setWhy] = useState<Why>(null);
  const [step, setStep] = useState(1);
  const [portrait, setPortrait] = useState(() => window.innerWidth < window.innerHeight);
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // ---- progress -> DOM / engine (pure function of p)
  const apply = useCallback((p: number) => {
    pRef.current = p;
    const s = stepOf(p);
    setStep((o) => (o === s ? o : s));
    const u = storyUniforms(p);
    if (counter.current) counter.current.style.opacity = String(u.counter);
    if (counterN.current) counterN.current.textContent = String(scanCount(u.reveal, N));
    if (marker.current && !eng.current) marker.current.style.opacity = '0';
    eng.current?.setProgress(p);
  }, []);

  const fallback = useCallback((w: Why) => {
    dead.current = w !== 'load' ? true : false;
    eng.current?.dispose(); eng.current = null;
    setWhy(w); setMode('stills');
  }, []);

  const createEngine = useCallback(async () => {
    if (eng.current || dead.current || pausedRef.current || !mod.current || !buf.current || !host.current) return;
    try {
      const e = new mod.current.StoryEngine(host.current, {
        onFirstFrame: () => setMode('live'),
        onContextLost: () => fallback('context'),
        onSlow: () => fallback('slow'),
      }, loadStart.current);
      eng.current = e;
      e.setMarker(marker.current, R2.position);
      await e.start(buf.current);
      if (eng.current !== e) return; // disposed meanwhile (viewer opened)
      e.repaint(); apply(readProgress(section.current!, stage.current!));
    } catch (err) {
      console.error('story engine', err);
      fallback('load');
    }
  }, [apply, fallback]);

  const load = useCallback(async () => {
    if (dead.current) return;
    setMode((m) => (m === 'live' ? m : 'loading')); setWhy(null);
    loadStart.current = performance.now();
    try {
      const [m, b] = await Promise.all([import('../viewer/engine'), fetchGlb('bsp')]);
      mod.current = m; buf.current = b;
      await createEngine();
    } catch (err) { console.error('story load', err); fallback('load'); }
  }, [createEngine, fallback]);

  // ---- reduced motion / WebGL2 check, orientation
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const h = () => setReduced(mq.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, []);
  useEffect(() => {
    if (reduced) { dead.current = true; eng.current?.dispose(); eng.current = null; setWhy('reduced'); setMode('stills'); return; }
    if (!hasWebGL2()) { dead.current = true; setWhy('webgl'); setMode('stills'); return; }
    if (dead.current && why === 'reduced') { dead.current = false; setWhy(null); setMode('idle'); if (near) load(); }
  }, [reduced]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- near viewport -> preload (three chunk + sp.glb). Never at page load.
  useEffect(() => {
    return onNear(section.current!, 1.5, () => setNearRaw(true));
  }, []);
  useEffect(() => { if (near && !reduced && !dead.current && mode === 'idle') load(); }, [near, reduced, mode, load]);

  // ---- scroll listener (passive) + rAF; orientation on resize
  useEffect(() => {
    let raf = 0, lastW = window.innerWidth, lastH = window.innerHeight;
    const tick = () => { raf = 0; apply(readProgress(section.current!, stage.current!)); };
    const sched = () => { if (!raf) raf = requestAnimationFrame(tick); };
    const onResize = () => {
      const w = window.innerWidth, h = window.innerHeight;
      if (w === lastW && Math.abs(h - lastH) / lastH <= 0.15) return;
      lastW = w; lastH = h; setPortrait(w < h); sched();
    };
    const first = () => { setScrolled(true); window.removeEventListener('scroll', first); };
    window.addEventListener('scroll', first, { passive: true });
    window.addEventListener('scroll', sched, { passive: true });
    window.addEventListener('resize', onResize);
    sched();
    return () => { window.removeEventListener('scroll', sched); window.removeEventListener('scroll', first); window.removeEventListener('resize', onResize); cancelAnimationFrame(raf); };
  }, [apply]);

  // ---- one WebGL context at a time: dispose while the free viewer is open, restore at same p
  useEffect(() => {
    if (paused) { eng.current?.dispose(); eng.current = null; return; }
    if (mod.current && buf.current) createEngine();
  }, [paused, createEngine]);

  useEffect(() => () => { eng.current?.dispose(); eng.current = null; }, []);

  // ---- debug HUD
  useEffect(() => {
    if (!debug) return;
    const id = setInterval(() => {
      if (!hud.current) return;
      const s = eng.current?.stats();
      hud.current.textContent = `p ${pRef.current.toFixed(3)}  step ${stepOf(pRef.current)}  mode ${mode}${why ? '/' + why : ''}\nscroll FPS median ${s ? s.fpsMedian.toFixed(1) : '-'}  p95 ${s ? s.p95.toFixed(0) : '-'} ms\nDPR ${s ? s.dpr : '-'}  tier bsp  ${s ? s.orientation : ''}\nms to first story frame ${s && s.firstFrameMs !== null ? Math.round(s.firstFrameMs) : '-'}`;
    }, 250);
    return () => clearInterval(id);
  }, [debug, mode, why]);

  const skip = () => end.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  const o = portrait ? 'portrait' : 'landscape';
  const showStills = near && (mode !== 'live');
  const showCanvas = mode === 'live' || mode === 'loading';

  return (
    <>
      <section ref={section} className="story" aria-label="スキャンから搬入経路確認までの流れ" data-mode={mode}>
        <div ref={stage} className="story-stage">
          <div ref={host} className="story-canvas" aria-hidden="true" style={{ visibility: showCanvas ? 'visible' : 'hidden' }} />
          <div className="story-stills" aria-hidden="true">
            {near && [1, 2, 3, 4, 5].map((i) => (
              <img key={i} src={still(o, i)} alt="" decoding="async" className={showStills && step === i ? 'on' : ''} />
            ))}
          </div>
          <div ref={marker} className="story-marker" aria-hidden="true"><span className="hs-dot" /><span className="hs-label">{R2.label}</span></div>
          <div ref={counter} className="story-counter" aria-live="off" style={{ opacity: 0 }}>
            <span>スキャナ設置位置（推定） <b ref={counterN}>0</b> / {N}</span>
            <small>公開データ：21回のスキャン・約5.8億点</small>
          </div>
          <button type="button" className="story-skip" onClick={skip}>スキップ</button>
          <ol className="story-rail" aria-hidden="true">{[1, 2, 3, 4, 5].map((i) => <li key={i} className={i === step ? 'on' : i < step ? 'done' : ''} />)}</ol>
          {why && (
            <p className="story-note" role="status">{WHY[why]}
              {(why === 'load' || why === 'context') && <button type="button" className="story-retry" onClick={() => { dead.current = false; setMode('idle'); setWhy(null); }}>再試行</button>}
            </p>
          )}
          <p className="story-credit">データ: CRASLAB (INESC TEC / FEUP) ・ 公開データによる技術検証デモ</p>
          {debug && <pre ref={hud} className="hud story-hud" />}
        </div>

        <div className="story-steps">
          {scene.story.steps.map((s) => (
            <div key={s.id} className="story-step" data-active={step === s.id}>
              <div className="story-card">
                <p className="story-label">{s.label}</p>
                <p className="story-text">{s.text}</p>
                {s.id === 5 && <button type="button" className="primary story-open" onClick={onOpenFree}>3Dで自由に見る</button>}
              </div>
            </div>
          ))}
        </div>
      </section>
      <div ref={end} className="story-end" />
    </>
  );
}
