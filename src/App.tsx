import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import poster from './assets/poster.webp';
import { ASSETS, ATTRIBUTION_DOI, isHandheld } from './config';
import { enterFullscreen, exitFullscreen } from './fullscreen';
import Story from './story/Story';

const Viewer = lazy(() => import('./viewer/Viewer'));

type FailKind = 'webgl' | 'context' | 'load';
const MESSAGES: Record<FailKind, string> = {
  webgl: 'お使いのブラウザでは3D表示（WebGL2）を開始できませんでした。ブラウザを更新するか、別の端末でお試しください。',
  context: '3D表示が中断されました（描画コンテキストの喪失）。再試行してください。',
  load: '点群データを読み込めませんでした。通信状況を確認して再試行してください。',
};

function hasWebGL2() {
  try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; }
}
const mbSize = (n: number) => (n / 1e6).toFixed(n < 5e6 ? 1 : 0);

export default function App() {
  const [open, setOpen] = useState(false);
  const [tap, setTap] = useState(0);
  const [fail, setFail] = useState<FailKind | null>(null);
  const [initial, setInitial] = useState<'overview' | 'route'>('overview');
  const [debug, setDebug] = useState(() => location.hash === '#debug');
  const btn = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const h = () => setDebug(location.hash === '#debug');
    window.addEventListener('hashchange', h);
    return () => window.removeEventListener('hashchange', h);
  }, []);

  const start = useCallback((preset: 'overview' | 'route' = 'overview') => {
    setFail(null);
    setInitial(preset);
    if (!hasWebGL2()) { setFail('webgl'); return; }
    opener.current = document.activeElement as HTMLElement | null;
    // phones: the 3D view takes the whole screen (hides the address bar); must be requested inside the tap
    if (isHandheld()) enterFullscreen();
    setTap(performance.now());
    setOpen(true);
  }, []);
  const close = useCallback(() => { exitFullscreen(); setOpen(false); setTimeout(() => (opener.current ?? btn.current)?.focus({ preventScroll: true }), 0); }, []);
  const onFail = useCallback((k: FailKind) => { exitFullscreen(); setOpen(false); setFail(k); }, []);

  const mainRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    document.documentElement.style.overflow = open ? 'hidden' : '';
    if (open) mainRef.current?.setAttribute('inert', ''); else mainRef.current?.removeAttribute('inert');
  }, [open]);

  return (
    <>
      <div ref={mainRef}>
      <main className="page">
        <header className="intro">
          <p className="eyebrow">点群Web表示 ／ 技術検証デモ</p>
          <h1><span>設備入替の前に、</span><span>搬入経路を画面で確かめる。</span></h1>
          <p className="lead">
            工場長が設備入替の前に、搬入経路を確認する場面を想定したデモです。
            レーザースキャナで取得した点群を、ブラウザの中で自由に回して見られます。
          </p>
          <p className="lead">
            廊下に立った視点から部屋の入口へ。視点を切り替えながら、機器を通せそうかを事前に見当づけできます。
            寸法の計測や干渉判定は行いません。
          </p>
          <div className="cta">
            <button ref={btn} type="button" className="primary" onClick={() => start()}>3Dで見る</button>
            <p className="cta-note">点群データ（スマホ約{mbSize(ASSETS.bsp.bytes)} MB ／ PC約{mbSize(ASSETS.bpc.bytes)} MB）は、下へスクロールして3D部分に近づくか、タップした時に読み込みます。</p>
          </div>
          <dl className="facts">
            <div><dt>範囲</dt><dd>建物全体（公開データの全エリア）</dd></div>
            <div><dt>大きさ</dt><dd>平面 約 18 × 24 m</dd></div>
            <div><dt>表示点数</dt><dd>スマホ 約{Math.round(ASSETS.bsp.points / 1e4)}万 ／ PC 約{Math.round(ASSETS.bpc.points / 1e4)}万 点</dd></div>
          </dl>
        </header>

        <figure className="stage">
          <img src={poster} width={1200} height={800} alt="建物全体を斜め上から見た点群。天井は非表示。" />
          {fail && (
            <div className="failure" role="alert">
              <p>{MESSAGES[fail]}</p>
              <button type="button" className="primary" onClick={() => start()}>再試行</button>
            </div>
          )}
          <figcaption>床の黒い円形の抜けは、スキャナを置いた位置です。</figcaption>
        </figure>

      </main>
      <Story paused={open} debug={debug} onOpenFree={() => start('route')} />
      <div className="credit-wrap">
        <footer className="credit">
          <p>
            データ: CRASLAB annotated point cloud (INESC TEC / FEUP),{' '}
            <a href={ATTRIBUTION_DOI} target="_blank" rel="noreferrer">doi:10.5281/zenodo.7948116</a>
            {' '}— 公開データによる技術検証デモ
          </p>
        </footer>
      </div>
      </div>

      {open && (
        <Suspense fallback={<div className="viewer boot" role="status">3Dビューアを準備中…</div>}>
          <Viewer tapTime={tap} debug={debug} initial={initial} onClose={close} onFail={onFail} />
        </Suspense>
      )}
    </>
  );
}
