import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Engine, INTERIORS, type PresetKey, type Stats } from './engine';
import { ASSETS, isHandheld, isLight, scopeOf, tierFor, type Scope, type Tier } from '../config';
import scene from '../scene.json';
import { CLASSES } from './classes';
import { canFullscreen, enterFullscreen, exitFullscreen, isFullscreen, onFullscreenChange } from '../fullscreen';

export type FailKind = 'webgl' | 'context' | 'load';
interface Props { initial: PresetKey; tapTime: number; debug: boolean; onClose(): void; onFail(kind: FailKind): void }

// building-wide viewpoints shown in the 視点 menu, above the per-room interiors (the overview is リセット)
const PRESETS: { key: PresetKey; label: string }[] = [
  { key: 'corridor', label: scene.cameras.corridor.label },
  { key: 'route', label: scene.cameras.route.label },
];
const INTERIOR_ROOMS = ['R2', 'R1'];
const DOOR_OF_ROOM: Record<string, string> = Object.fromEntries(INTERIORS.filter((v) => v.id.endsWith('-door')).map((v) => [v.room, v.id]));
const mb = (n: number) => (n / 1e6).toFixed(1);
const DEFAULT_SCOPE: Scope = 'building';

export default function Viewer({ initial, tapTime, debug, onClose, onFail }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const hsRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [tier, setTier] = useState<Tier>('pc');
  const [prog, setProg] = useState<{ got: number; total: number } | null>({ got: 0, total: 0 });
  const [active, setActive] = useState<PresetKey | null>(initial);
  const [colorMode, setColorModeS] = useState<0 | 1 | 2>(0);
  const [labels, setLabels] = useState<number[] | null>(null);  // per-class point counts of the loaded data
  const [picked, setPicked] = useState<{ id: number; x: number; y: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuOpenRef = useRef(false); menuOpenRef.current = menuOpen;
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = useState<{ left: number; bottom: number } | null>(null);
  // the toolbar scrolls (overflow), so the menu lives outside it and is placed above the button
  const toggleMenu = () => {
    if (menuOpen) { setMenuOpen(false); return; }
    setToolsOpen(false);
    const r = rootRef.current?.getBoundingClientRect(), b = menuBtnRef.current?.getBoundingClientRect();
    if (r && b) setMenuPos({ left: b.left + b.width / 2 - r.left, bottom: r.bottom - b.top + 8 });
    setMenuOpen(true);
  };
  useEffect(() => {
    if (!menuOpen) return;
    const away = (ev: PointerEvent) => {
      const t = ev.target as Node;
      if (!menuRef.current?.contains(t) && !menuBtnRef.current?.contains(t)) setMenuOpen(false);
    };
    const close = () => setMenuOpen(false);
    document.addEventListener('pointerdown', away);
    window.addEventListener('resize', close);
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"]')?.focus();
    return () => { document.removeEventListener('pointerdown', away); window.removeEventListener('resize', close); };
  }, [menuOpen]);
  const [activeIn, setActiveIn] = useState<string | null>(null);
  const [hideCeil, setHideCeil] = useState(true);
  const [hint, setHint] = useState(true);
  const [handheld, setHandheld] = useState(isHandheld);
  const [fs, setFs] = useState(isFullscreen);
  useEffect(() => onFullscreenChange(() => setFs(isFullscreen())), []);
  // phones: the settings (範囲・色・天井・品質) fold into one 表示 popover so the toolbar is three buttons
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsOpenRef = useRef(false); toolsOpenRef.current = toolsOpen;
  const toolsBtnRef = useRef<HTMLButtonElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const [toolsPos, setToolsPos] = useState<{ left: number; bottom: number } | null>(null);
  const toggleTools = () => {
    if (toolsOpen) { setToolsOpen(false); return; }
    setMenuOpen(false);
    const r = rootRef.current?.getBoundingClientRect(), b = toolsBtnRef.current?.getBoundingClientRect();
    if (r && b) setToolsPos({ left: b.left + b.width / 2 - r.left, bottom: r.bottom - b.top + 8 });
    setToolsOpen(true);
  };
  useEffect(() => {
    if (!toolsOpen) return;
    const away = (ev: PointerEvent) => {
      const t = ev.target as Node;
      if (!toolsRef.current?.contains(t) && !toolsBtnRef.current?.contains(t)) setToolsOpen(false);
    };
    const close = () => setToolsOpen(false);
    document.addEventListener('pointerdown', away);
    window.addEventListener('resize', close);
    return () => { document.removeEventListener('pointerdown', away); window.removeEventListener('resize', close); };
  }, [toolsOpen]);
  useEffect(() => { if (!handheld) setToolsOpen(false); }, [handheld]);
  const [legendOpen, setLegendOpen] = useState(() => !isHandheld());   // phones: one-row strip, folded until asked for
  useEffect(() => {
    const on = () => setHandheld(isHandheld());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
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
        onLoaded: () => {
          setProg(null); if (bgRef.current) { bgRef.current = false; setBgPct(null); }
          setLabels(engine.current?.hasLabels ? engine.current.labelCounts : null);
        },
        onPick: (id, x, y) => {
          const r = rootRef.current?.getBoundingClientRect();
          if (id === null || !r) { setPicked(null); engine.current?.setSelectedClass(null); return; }
          setPicked({ id, x: x - r.left, y: y - r.top });
          engine.current?.setSelectedClass(id);
        },
        onError: (k) => failRef.current(k),
      }, tapTime);
    } catch {
      failRef.current('webgl');
      return;
    }
    engine.current = e;
    if (debug) (window as unknown as { __viewer?: Engine }).__viewer = e;   // ?debug: lets test scripts drive the camera
    setTier(e.tier);
    e.hotspots = scene.hotspots.map((h, i) => ({ el: hsRefs.current[i]!, pos: new THREE.Vector3(...(h.position as [number, number, number])) }))
      .concat(scene.rooms.map((r, i) => ({ el: hsRefs.current[scene.hotspots.length + i]!, pos: new THREE.Vector3(...(r.position as [number, number, number])) })));
    // default scope: the whole building (3部屋 = the denser H/R1/R2 data, one click away)
    const light = tierFor(DEFAULT_SCOPE, true), full = tierFor(DEFAULT_SCOPE, false);
    e.scope = DEFAULT_SCOPE;
    e.setPresetInstant(initial);
    if (e.tier === 'pc') {
      // progressive: show the light tier first, then swap in the detailed one
      setTier(light);
      e.load(light).then(() => {
        if (engine.current !== e) return;
        bgRef.current = true; setBgPct(0); setTier(full);
        e.load(full);
      });
    } else { setTier(light); e.load(light); }
    closeRef.current?.focus();
    return () => { e.dispose(); engine.current = null; };
  }, [tapTime]);

  useEffect(() => {
    const k = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      if (menuOpenRef.current) { setMenuOpen(false); menuBtnRef.current?.focus(); return; }
      if (toolsOpenRef.current) { setToolsOpen(false); toolsBtnRef.current?.focus(); return; }
      onClose();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  useEffect(() => {
    if (!debug) return;
    const id = setInterval(() => engine.current && setStats(engine.current.stats()), 500);
    return () => clearInterval(id);
  }, [debug]);

  const setColorMode = (m: 0 | 1 | 2) => { setColorModeS(m); engine.current?.setColorMode(m); };
  // once the camera moves the tooltip no longer points at the object: keep the selection, dock the label
  const dockPick = () => setPicked((p) => (p && p.x >= 0 ? { ...p, x: -1, y: -1 } : p));
  const clearPick = () => { setPicked(null); engine.current?.setSelectedClass(null); };
  const selectClass = (id: number) => {
    if (picked?.id === id && picked.x < 0) { clearPick(); return; }
    setPicked({ id, x: -1, y: -1 }); engine.current?.setSelectedClass(id);
  };
  const legend = labels ? CLASSES.filter((c) => c.id > 0 && labels[c.id] > 0).sort((a, b) => labels[b.id] - labels[a.id]) : [];
  const fly = (k: PresetKey) => { setActive(k); setActiveIn(null); engine.current?.flyTo(k); };
  const flyIn = (id: string) => { setActive(null); setActiveIn(id); engine.current?.flyToInterior(id); };
  const scope: Scope = scopeOf(tier);
  const changeScope = (sc: Scope) => {
    if (sc === scope || !engine.current) return;
    const e = engine.current, t = tierFor(sc, isLight(tier));
    clearPick(); setActive('overview'); setActiveIn(null);
    bgRef.current = false; setBgPct(null);
    setTier(t); setProg({ got: 0, total: ASSETS[t].bytes });
    e.load(t).then(() => { if (engine.current === e) e.flyTo('overview'); });
  };
  const changeTier = (t: Tier) => {
    if (t === tier || !engine.current) return;
    bgRef.current = false; setBgPct(null);
    setTier(t); setProg({ got: 0, total: ASSETS[t].bytes });
    engine.current.load(t);
  };
  const viewLabel = activeIn ? INTERIORS.find((v) => v.id === activeIn)?.label ?? ''
    : PRESETS.find((p) => p.key === active)?.label ?? '';
  const settings = (
    <>
      <div className="grp" role="group" aria-label="範囲">
        <span className="gl">範囲</span>
        <button type="button" className="vbtn" aria-pressed={scope === 'rooms'} onClick={() => changeScope('rooms')}>3部屋</button>
        <button type="button" className="vbtn" aria-pressed={scope === 'building'} onClick={() => changeScope('building')}>全館</button>
      </div>
      <div className="grp" role="group" aria-label="色">
        <span className="gl">色</span>
        <button type="button" className="vbtn" aria-pressed={colorMode === 0} onClick={() => setColorMode(0)}>実写</button>
        {labels && <button type="button" className="vbtn" aria-pressed={colorMode === 2} onClick={() => setColorMode(2)}>分類</button>}
        <button type="button" className="vbtn" aria-pressed={colorMode === 1} onClick={() => setColorMode(1)}>高さ</button>
      </div>
      <div className="grp" role="group" aria-label="天井">
        <span className="gl">天井</span>
        <button type="button" className="vbtn" aria-pressed={hideCeil} onClick={() => { setHideCeil(!hideCeil); engine.current?.setHideCeiling(!hideCeil); }}>天井を隠す</button>
      </div>
      <div className="grp" role="group" aria-label="品質">
        <span className="gl">品質</span>
        <button type="button" className="vbtn" aria-pressed={isLight(tier)} onClick={() => changeTier(tierFor(scope, true))}>軽量</button>
        <button type="button" className="vbtn" aria-pressed={!isLight(tier)} onClick={() => changeTier(tierFor(scope, false))}>詳細</button>
      </div>
    </>
  );
  const pct = prog && prog.total ? Math.min(100, (prog.got / prog.total) * 100) : 0;

  return (
    <div ref={rootRef} className={'viewer' + (handheld ? ' handheld' : '')} role="dialog" aria-modal="true" aria-label="点群ビューア" onPointerDown={() => { setHint(false); dockPick(); }} onWheel={dockPick}>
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
        <div className="vtop-r">
          {canFullscreen() && (
            <button type="button" className="vbtn fsbtn" aria-pressed={fs} onClick={() => (fs ? exitFullscreen() : enterFullscreen())}
              aria-label={fs ? '全画面を終了' : '全画面で表示'} title={fs ? '全画面を終了' : '全画面で表示'}>
              <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                {fs
                  ? <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
                  : <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />}
              </svg>
            </button>
          )}
          <button ref={closeRef} type="button" className="vbtn close" onClick={onClose} aria-label="3Dビューアを閉じる">閉じる ✕</button>
        </div>
      </div>

      {hint && !prog && <p className="vhint">ドラッグで回転 ・ ホイール／ピンチで近づく・そのまま奥へ進む ・ 2本指で移動{labels ? ' ・ クリックで物の名前' : ''}</p>}

      {picked && (
        <div className={'picktip' + (picked.x < 0 ? ' docked' : '')} role="status" aria-live="polite"
          style={picked.x < 0 ? undefined : { left: picked.x, top: picked.y }}>
          <i style={{ background: CLASSES[picked.id]?.color }} />
          <strong>{CLASSES[picked.id]?.ja ?? `#${picked.id}`}</strong>
          <small>{CLASSES[picked.id]?.en}</small>
          <button type="button" className="x" aria-label="選択を解除" onClick={clearPick}>✕</button>
        </div>
      )}

      {labels && colorMode === 2 && (
        <div className={'legend' + (legendOpen ? '' : ' closed')} role="group" aria-label="分類の凡例">
          <button type="button" className="lt" aria-expanded={legendOpen} onClick={() => setLegendOpen(!legendOpen)}>
            {handheld ? '凡例' : '分類（公開データのラベル）'} <span aria-hidden="true">{legendOpen ? (handheld ? '◂' : '▴') : '▸'}</span>
          </button>
          {legendOpen && <ul>
            {legend.map((c) => (
              <li key={c.id}>
                <button type="button" aria-pressed={picked?.id === c.id} onClick={() => selectClass(c.id)}>
                  <i style={{ background: c.color }} />{c.ja}
                </button>
              </li>
            ))}
          </ul>}
        </div>
      )}

      {prog && (
        <div className="vload" role="status" aria-live="polite">
          <div className="vload-t">点群を読み込み中（{scope === 'building' ? '全館・' : ''}{isLight(tier) ? '軽量' : '詳細'}）</div>
          <div className="bar"><i style={{ width: pct + '%' }} /></div>
          <div className="vload-n">{mb(prog.got)} / {mb(prog.total || ASSETS[tier].bytes)} MB</div>
        </div>
      )}

        {menuOpen && (
          <div ref={menuRef} className="imenu" role="menu" aria-label="視点" style={menuPos ?? undefined}
            onKeyDown={(ev) => {
              if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
              ev.preventDefault();
              const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])];
              const k = items.indexOf(document.activeElement as HTMLButtonElement);
              items[(k + (ev.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
            }}>
            <div className="isec common" role="group" aria-label="建物">
              <div className="ihead">建物</div>
              {PRESETS.map((p) => (
                <button key={p.key} type="button" role="menuitemradio" aria-checked={active === p.key} className="iitem"
                  onClick={() => { setMenuOpen(false); fly(p.key); }}>{p.label}</button>
              ))}
            </div>
            {INTERIOR_ROOMS.map((room) => (
              <div className="isec" key={room} role="group" aria-label={room}>
                <div className="ihead">{room}</div>
                {INTERIORS.filter((v) => v.room === room).map((v) => (
                  <button key={v.id} type="button" role="menuitemradio" aria-checked={activeIn === v.id} className="iitem"
                    onClick={() => { setMenuOpen(false); flyIn(v.id); }}>{v.label}</button>
                ))}
              </div>
            ))}
          </div>
        )}
      {toolsOpen && (
        <div ref={toolsRef} className="imenu tmenu" role="group" aria-label="表示の設定" style={toolsPos ?? undefined}>{settings}</div>
      )}
      <div className={'vtools' + (handheld ? ' compact' : '')}>
        <div className="grp imenu-wrap">
          <button ref={menuBtnRef} type="button" className="vbtn imenu-btn" aria-haspopup="menu" aria-expanded={menuOpen}
            aria-pressed={!!viewLabel} onClick={toggleMenu}>
            視点{viewLabel ? `：${viewLabel}` : ''} <span aria-hidden="true">{menuOpen ? '▴' : '▾'}</span>
          </button>
        </div>
        <div className="grp">
          <button type="button" className="vbtn" onClick={() => fly('overview')}>リセット</button>
        </div>
        {handheld ? (
          <div className="grp">
            <button ref={toolsBtnRef} type="button" className="vbtn imenu-btn" aria-haspopup="true" aria-expanded={toolsOpen} onClick={toggleTools}>
              表示 <span aria-hidden="true">{toolsOpen ? '▴' : '▾'}</span>
            </button>
          </div>
        ) : settings}
      </div>

      {debug && (
        <pre className="hud" aria-label="debug">{stats
          ? `FPS median ${stats.fpsMedian.toFixed(1)}  p95 ${stats.p95.toFixed(1)} ms${stats.interacting ? '' : ' (idle)'}\npoints ${stats.points.toLocaleString()}  loaded ${stats.mbLoaded.toFixed(2)} MB\nDPR ${stats.dpr}  WebGL2 ${stats.webgl2 ? 'yes' : 'no'}\ntap→first frame ${stats.firstFrameMs === null ? '-' : Math.round(stats.firstFrameMs) + ' ms'}`
          : 'HUD…'}</pre>
      )}
    </div>
  );
}
