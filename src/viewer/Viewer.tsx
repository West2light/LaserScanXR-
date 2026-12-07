import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Engine, INTERIORS, type PresetKey, type Stats } from './engine';
import { ASSETS, type Tier } from '../config';
import scene from '../scene.json';

export type FailKind = 'webgl' | 'context' | 'load';
interface Props { initial: PresetKey; tapTime: number; debug: boolean; onClose(): void; onFail(kind: FailKind): void }

const PRESETS: { key: PresetKey; label: string }[] = [
  { key: 'overview', label: scene.cameras.overview.label },
  { key: 'corridor', label: scene.cameras.corridor.label },
  { key: 'route', label: scene.cameras.route.label },
];
const INTERIOR_ROOMS = ['R2', 'R1'];
const DOOR_OF_ROOM: Record<string, string> = Object.fromEntries(INTERIORS.filter((v) => v.id.endsWith('-door')).map((v) => [v.room, v.id]));
const mb = (n: number) => (n / 1e6).toFixed(1);

export default function Viewer({ initial, tapTime, debug, onClose, onFail }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const hsRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [tier, setTier] = useState<Tier>('pc');
  const [prog, setProg] = useState<{ got: number; total: number } | null>({ got: 0, total: 0 });
  const [active, setActive] = useState<PresetKey | null>(initial);
  const [rgb, setRgb] = useState(true);
  const [activeIn, setActiveIn] = useState<string | null>(null);
  const [hideCeil, setHideCeil] = useState(true);
  const [hint, setHint] = useState(true);
  const [stats, setStats] = useState<Stats | null>(null);
  const failRef = useRef(onFail); failRef.current = onFail;
  const bgRef = useRef(false);               // true while the detailed tier loads behind the light one
  const [bgPct, setBgPct] = useState<number | null>(null);

  useEffect(() => {
    const host = hostRef.current!;
    let e: Engine;
    try {
      e = new Engine(host, {
        onProgress: (got, total) => { if (bgRef.current) setBgPct(total ? Math.min(100, (got / total) * 100) : 0); else setProg({ got, total }); },
        onLoaded: () => { setProg(null); if (bgRef.current) { bgRef.current = false; setBgPct(null); } },
        onError: (k) => failRef.current(k),
      }, tapTime);
    } catch {
      failRef.current('webgl');
      return;
    }
    engine.current = e;
    setTier(e.tier);
    e.hotspots = scene.hotspots.map((h, i) => ({ el: hsRefs.current[i]!, pos: new THREE.Vector3(...(h.position as [number, number, number])) }))
      .concat(scene.rooms.map((r, i) => ({ el: hsRefs.current[scene.hotspots.length + i]!, pos: new THREE.Vector3(...(r.position as [number, number, number])) })));
    if (initial !== 'overview') e.setPresetInstant(initial);
    if (e.tier === 'pc') {
      // progressive: show the light tier first (often cached by the story), then swap in the detailed one
      setTier('sp');
      e.load('sp').then(() => {
        if (engine.current !== e) return;
        bgRef.current = true; setBgPct(0); setTier('pc');
        e.load('pc');
      });
    } else e.load(e.tier);
    closeRef.current?.focus();
    return () => { e.dispose(); engine.current = null; };
  }, [tapTime]);

  useEffect(() => {
    const k = (ev: KeyboardEvent) => { if (ev.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  useEffect(() => {
    if (!debug) return;
    const id = setInterval(() => engine.current && setStats(engine.current.stats()), 500);
    return () => clearInterval(id);
  }, [debug]);

  const fly = (k: PresetKey) => { setActive(k); setActiveIn(null); engine.current?.flyTo(k); };
  const flyIn = (id: string) => { setActive(null); setActiveIn(id); engine.current?.flyToInterior(id); };
  const changeTier = (t: Tier) => {
    if (t === tier || !engine.current) return;
    bgRef.current = false; setBgPct(null);
    setTier(t); setProg({ got: 0, total: ASSETS[t].bytes });
    engine.current.load(t);
  };
  const pct = prog && prog.total ? Math.min(100, (prog.got / prog.total) * 100) : 0;

  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label="点群ビューア" onPointerDown={() => setHint(false)}>
      <div className="vcanvas" ref={hostRef} />
      <div className="hslayer" aria-hidden={false}>
        {scene.hotspots.map((h, i) => (
          <button key={h.id} ref={(el) => { hsRefs.current[i] = el; }} className="hotspot" type="button"
            aria-label={`${h.label}へ移動`} onClick={() => { setActive(null); setActiveIn(null); engine.current?.flyToHotspot(h.id); }}>
            <span className="hs-dot" /><span className="hs-label">{h.label}</span>
          </button>
        ))}
        {scene.rooms.map((r, i) => DOOR_OF_ROOM[r.id] ? (
          <button key={r.id} type="button" ref={(el) => { hsRefs.current[scene.hotspots.length + i] = el; }} className="roomlabel link"
            aria-label={`${r.label}の室内へ移動`} onClick={() => flyIn(DOOR_OF_ROOM[r.id])}>{r.label}</button>
        ) : (
          <span key={r.id} ref={(el) => { hsRefs.current[scene.hotspots.length + i] = el as unknown as HTMLButtonElement; }} className="roomlabel">{r.label}</span>
        ))}
      </div>

      <div className="vtop">
        <div className="vtitle"><strong>点群デモ</strong><span>{bgPct !== null ? `詳細データを読み込み中 ${Math.round(bgPct)}%` : '公開データによる技術検証デモ'}</span></div>
        <button ref={closeRef} type="button" className="vbtn close" onClick={onClose} aria-label="3Dビューアを閉じる">閉じる ✕</button>
      </div>

      {hint && !prog && <p className="vhint">ドラッグで回転 ・ ホイール／ピンチで近づく・そのまま奥へ進む ・ 2本指で移動</p>}

      {prog && (
        <div className="vload" role="status" aria-live="polite">
          <div className="vload-t">点群を読み込み中（{tier === 'sp' ? '軽量' : '詳細'}）</div>
          <div className="bar"><i style={{ width: pct + '%' }} /></div>
          <div className="vload-n">{mb(prog.got)} / {mb(prog.total || ASSETS[tier].bytes)} MB</div>
        </div>
      )}

      <div className="vtools">
        <div className="grp interior" role="group" aria-label="室内">
          <span className="gtitle">室内</span>
          {INTERIOR_ROOMS.map((room) => (
            <div className="row" key={room}>
              {INTERIORS.filter((v) => v.room === room).map((v) => (
                <button key={v.id} type="button" className="vbtn" aria-pressed={activeIn === v.id} onClick={() => flyIn(v.id)}>{v.label}</button>
              ))}
            </div>
          ))}
        </div>
        <div className="grp" role="group" aria-label="視点">
          {PRESETS.map((p) => (
            <button key={p.key} type="button" className="vbtn" aria-pressed={active === p.key} onClick={() => fly(p.key)}>{p.label}</button>
          ))}
          <button type="button" className="vbtn" onClick={() => fly('overview')}>リセット</button>
        </div>
        <div className="grp" role="group" aria-label="色">
          <button type="button" className="vbtn" aria-pressed={rgb} onClick={() => { setRgb(true); engine.current?.setColorMode(0); }}>実写</button>
          <button type="button" className="vbtn" aria-pressed={!rgb} onClick={() => { setRgb(false); engine.current?.setColorMode(1); }}>高さ</button>
        </div>
        <div className="grp">
          <button type="button" className="vbtn" aria-pressed={hideCeil} onClick={() => { setHideCeil(!hideCeil); engine.current?.setHideCeiling(!hideCeil); }}>天井を隠す</button>
        </div>
        <div className="grp" role="group" aria-label="品質">
          <button type="button" className="vbtn" aria-pressed={tier === 'sp'} onClick={() => changeTier('sp')}>軽量</button>
          <button type="button" className="vbtn" aria-pressed={tier === 'pc'} onClick={() => changeTier('pc')}>詳細</button>
        </div>
      </div>

      {debug && (
        <pre className="hud" aria-label="debug">{stats
          ? `FPS median ${stats.fpsMedian.toFixed(1)}  p95 ${stats.p95.toFixed(1)} ms${stats.interacting ? '' : ' (idle)'}\npoints ${stats.points.toLocaleString()}  loaded ${stats.mbLoaded.toFixed(2)} MB\nDPR ${stats.dpr}  WebGL2 ${stats.webgl2 ? 'yes' : 'no'}\ntap→first frame ${stats.firstFrameMs === null ? '-' : Math.round(stats.firstFrameMs) + ' ms'}`
          : 'HUD…'}</pre>
      )}
    </div>
  );
}
