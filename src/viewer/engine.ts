import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { EDLPass } from './edl';
import { createPointsMaterial } from './pointsMaterial';
import { ASSETS, isHandheld, scopeOf, type Scope, type Tier } from '../config';
import { fetchGlb } from '../data/cache';
import { createRoute, createStationMarkers } from '../story/overlays';
import { CameraPath, type Keyframe } from '../story/cameraPath';
import { storyUniforms } from '../story/storyState';
import scene from '../scene.json';

export type PresetKey = 'overview' | 'corridor' | 'route';
export interface Stats {
  fpsMedian: number; p95: number; points: number; mbLoaded: number;
  dpr: number; webgl2: boolean; firstFrameMs: number | null; interacting: boolean;
}
export interface Callbacks {
  onProgress(received: number, total: number): void;
  onLoaded(tier: Tier): void;
  /** Click/tap on the cloud: class id under the pointer (null = nothing there), in client coordinates. */
  onPick?(label: number | null, clientX: number, clientY: number): void;
  onError(kind: 'webgl' | 'context' | 'load', err?: unknown): void;
}
export interface Interior { id: string; label: string; room: string; position: number[]; target: number[] }
export const INTERIORS: Interior[] = scene.interiors;
/** Distance (m) of the orbit target in front of the camera in interior mode: drag looks around in place. */
const INTERIOR_LOOK = 0.4;
const ORBIT_LIMITS = { min: 0.4, max: 38, minPolar: 0, maxPolar: Math.PI * 0.495 };
const INTERIOR_LIMITS = { min: 0.15, max: 1.2, minPolar: Math.PI * 0.1, maxPolar: Math.PI * 0.9 };
/** Below this orbit distance, zooming in turns into walking forward (camera and target move together). */
const WALK_FROM = 1.2;
/** Metres per wheel notch (or per ~40 px of pinch spread) when walking. Shift = 3x. */
const WALK_STEP = 0.35;
/** Fraction of the pending walk applied per frame (smooths wheel steps). */
const WALK_SMOOTH = 0.22;
export interface HotspotEl { el: HTMLElement; pos: THREE.Vector3 }

const reduce = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const v3 = (a: number[]) => new THREE.Vector3(a[0], a[1], a[2]);


/** Copy an (optionally interleaved / quantized) attribute into a plain typed array, applying m to positions. */
function flatten(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, m?: THREE.Matrix4): Float32Array {
  const n = attr.count, out = new Float32Array(n * 3);
  if (!m && attr instanceof THREE.BufferAttribute && attr.array instanceof Float32Array && attr.itemSize === 3) return attr.array;
  const e = m ? m.elements : null;
  for (let i = 0; i < n; i++) {
    const x = attr.getX(i), y = attr.getY(i), z = attr.getZ(i);
    if (e) {
      out[i * 3] = e[0] * x + e[4] * y + e[8] * z + e[12];
      out[i * 3 + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      out[i * 3 + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    } else { out[i * 3] = x; out[i * 3 + 1] = y; out[i * 3 + 2] = z; }
  }
  return out;
}

/**
 * Parse a points GLB into a geometry with float positions (scene frame) and aColor (RGBA8 normalized).
 * aColor.a holds the class byte: bit7 = ceiling, bits0-6 = reveal time. Handles meshopt-compressed,
 * KHR_mesh_quantization data (v3) and the older float + _CLASS layout (v2).
 */
export async function parsePoints(buf: ArrayBuffer): Promise<THREE.BufferGeometry> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(buf, '');
  let src: THREE.Points | null = null;
  gltf.scene.traverse((n) => { if (!src && (n as THREE.Points).isPoints) src = n as THREE.Points; });
  if (!src) throw new Error('no points in glb');
  const pts = src as THREE.Points;
  pts.updateWorldMatrix(true, false);
  const sg = pts.geometry as THREE.BufferGeometry;
  const pa = sg.getAttribute('position');
  const isIdentity = pts.matrixWorld.equals(new THREE.Matrix4());
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(flatten(pa, isIdentity ? undefined : pts.matrixWorld), 3));
  const ca = sg.getAttribute('color');
  const n = pa.count;
  const rgba = new Uint8Array(n * 4);
  const raw = ca && ca instanceof THREE.BufferAttribute && ca.array instanceof Uint8Array && ca.itemSize === 4 ? ca.array : null;
  if (raw) rgba.set(raw);
  else if (ca) for (let i = 0; i < n; i++) {
    rgba[i * 4] = Math.round(ca.getX(i) * 255); rgba[i * 4 + 1] = Math.round(ca.getY(i) * 255);
    rgba[i * 4 + 2] = Math.round(ca.getZ(i) * 255); rgba[i * 4 + 3] = ca.itemSize > 3 ? Math.round(ca.getW(i) * 255) : 0;
  }
  const cl = sg.getAttribute('_class');   // v2 layout: class in its own attribute
  if (cl) for (let i = 0; i < n; i++) rgba[i * 4 + 3] = cl.getX(i);
  g.setAttribute('aColor', new THREE.BufferAttribute(rgba, 4, true));
  // v4: COLOR_1 = octahedral normal (2 bytes) + label id. Older data gets zeros (shading/labels off).
  const da = sg.getAttribute('color_1');
  const data = new Uint8Array(n * 4);
  const rawD = da && da instanceof THREE.BufferAttribute && da.array instanceof Uint8Array && da.itemSize === 4 ? da.array : null;
  if (rawD) data.set(rawD);
  else if (da) for (let i = 0; i < n; i++) {
    data[i * 4] = Math.round(da.getX(i) * 255); data[i * 4 + 1] = Math.round(da.getY(i) * 255); data[i * 4 + 2] = Math.round(da.getZ(i) * 255);
  }
  g.setAttribute('aData', new THREE.BufferAttribute(data, 4, true));
  g.userData.hasData = !!da;
  if (da) {
    const counts = new Array(256).fill(0);
    for (let i = 0; i < n; i++) counts[data[i * 4 + 2]]++;
    g.userData.labelCounts = counts;
  }
  sg.dispose();
  return g;
}

export class Engine {
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  scene = new THREE.Scene();
  material: ReturnType<typeof createPointsMaterial>;
  points: THREE.Points | null = null;
  hotspots: HotspotEl[] = [];
  private edl = new EDLPass(0x0b0f13);
  private raf = 0;
  private dirty = true;
  private disposed = false;
  private tween: null | { t0: number; dur: number; p0: THREE.Vector3; p1: THREE.Vector3; t0v: THREE.Vector3; t1v: THREE.Vector3 } = null;
  private bytesLoaded = 0;
  private loadedPoints = 0;
  private dpr = 1;
  private frames: number[] = [];
  private lastFrame = 0;
  private interacting = false;
  // motion quality: while the camera moves, render fewer pixels and every other point; full quality again at rest.
  // Always on for phones; switched on for other devices once camera moves run below ~33 fps.
  private handheld = false;
  private motionLow = false;
  private low = false;
  private baseDpr = 1;
  private moveFrames: number[] = [];
  private lastCam = new THREE.Vector3();
  private interactTimer = 0;
  private firstFrameMs: number | null = null;
  private bounds: THREE.Box3;
  private roomBounds: THREE.Box3;
  /** 'building' = whole-building data: bounds and the overview follow the loaded cloud. */
  scope: Scope = 'rooms';
  private orbitMax = ORBIT_LIMITS.max;
  private ro: ResizeObserver;
  tier: Tier;
  interior = false;
  private tweenInterior = false;
  private walkPending = new THREE.Vector3();
  private raycaster = new THREE.Raycaster();
  private pinch: null | { d: number } = null;
  private wheelRoot: HTMLElement;

  constructor(private host: HTMLElement, private cb: Callbacks, private tapTime: number) {
    this.handheld = isHandheld();
    this.motionLow = this.handheld;
    this.tier = this.handheld ? 'sp' : 'pc';
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'default', alpha: false });
    } catch (e) {
      throw Object.assign(new Error('webgl'), { cause: e });
    }
    this.renderer = renderer;
    renderer.setClearColor(0x0b0f13, 1);
    const cv = renderer.domElement;
    cv.style.touchAction = 'none';
    cv.style.display = 'block';
    cv.style.width = '100%';
    cv.style.height = '100%';
    cv.addEventListener('webglcontextlost', this.onLost);
    host.appendChild(cv);

    const b = scene.bounds;
    this.bounds = new THREE.Box3(v3(b.min), v3(b.max));
    this.roomBounds = this.bounds.clone();
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.05, 120);
    this.material = createPointsMaterial(Math.max(2.6, b.max[1]));

    const c = new OrbitControls(this.camera, cv);
    c.enableZoom = false;            // wheel and pinch are handled by walk(): zoom in, then walk through
    // listen on the viewer root so the wheel also works over hotspot / room labels drawn on top of the canvas
    this.wheelRoot = host.parentElement ?? cv;
    this.wheelRoot.addEventListener('wheel', this.onWheel, { passive: false });
    cv.addEventListener('pointerdown', this.onPointerDown);
    cv.addEventListener('pointerup', this.onPointerUp);
    cv.addEventListener('touchstart', this.onTouch, { passive: true });
    cv.addEventListener('touchmove', this.onTouch, { passive: true });
    cv.addEventListener('touchend', this.onTouch, { passive: true });
    cv.addEventListener('touchcancel', this.onTouch, { passive: true });
    c.enableDamping = true;
    c.dampingFactor = 0.09;
    this.controls = c;
    this.applyLimits(false);
    c.screenSpacePanning = false;
    c.rotateSpeed = 0.7;
    c.panSpeed = 0.8;
    c.addEventListener('change', this.invalidate);
    c.addEventListener('start', this.onInteractStart);
    c.addEventListener('end', this.onInteractEnd);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    document.addEventListener('visibilitychange', this.onVis);
    this.resize();
    this.applyPreset(scene.cameras.overview, true, true);
    this.invalidate();
  }

  // ---- loading
  async load(tier: Tier) {
    const token = ++this.loadToken;
    this.tier = tier;
    try {
      const buf = await fetchGlb(tier, (got, total) => { if (token === this.loadToken) this.cb.onProgress(got, total); });
      if (token !== this.loadToken || this.disposed) return;
      const g = await parsePoints(buf);
      if (token !== this.loadToken || this.disposed) { g.dispose(); return; }
      this.removePoints();
      const pts = new THREE.Points(g, this.material);
      pts.frustumCulled = false;
      this.points = pts;
      this.scene.add(pts);
      this.material.uniforms.uSize.value = ASSETS[tier].pointSize;
      this.scope = scopeOf(tier);
      if (this.scope === 'building') { g.computeBoundingBox(); this.bounds = g.boundingBox!.clone(); this.orbitMax = 60; }
      else { this.bounds = this.roomBounds.clone(); this.orbitMax = ORBIT_LIMITS.max; }
      this.applyLimits(this.interior);
      this.material.uniforms.uHasData.value = g.userData.hasData ? 1 : 0;
      this.labelCounts = g.userData.labelCounts ?? null;
      this.bytesLoaded = buf.byteLength;
      this.loadedPoints = g.getAttribute('position').count;
      this.cb.onLoaded(tier);
      this.invalidate();
    } catch (e) {
      if (token !== this.loadToken || this.disposed) return;
      this.cb.onError('load', e);
    }
  }
  private loadToken = 0;

  private removePoints() {
    if (this.points) {
      this.scene.remove(this.points);
      this.points.geometry.dispose();
      this.points = null;
    }
  }

  // ---- state setters
  /** 0 = photo colours, 1 = height ramp, 2 = class colours (v4 data only). */
  setColorMode(m: 0 | 1 | 2) { this.material.uniforms.uColorMode.value = m; this.invalidate(); }
  /** Highlight one class (others dimmed); null clears. */
  setSelectedClass(id: number | null) { this.material.uniforms.uSel.value = id ?? -1; this.invalidate(); }
  get hasLabels() { return this.material.uniforms.uHasData.value > 0.5; }
  labelCounts: number[] | null = null;

  // ---- picking (click / tap without drag)
  private down: { x: number; y: number; t: number } | null = null;
  private pickTarget: THREE.WebGLRenderTarget | null = null;
  private onPointerDown = (e: PointerEvent) => {
    this.down = e.isPrimary ? { x: e.clientX, y: e.clientY, t: performance.now() } : null;
  };
  private onPointerUp = (e: PointerEvent) => {
    const d = this.down; this.down = null;
    if (!d || !e.isPrimary || !this.cb.onPick || !this.hasLabels) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || performance.now() - d.t > 450) return;
    this.cb.onPick(this.pick(e.clientX, e.clientY), e.clientX, e.clientY);
  };

  /** Render a label-id pass and read the class under (clientX, clientY); looks up to 4 px around it. */
  pick(clientX: number, clientY: number): number | null {
    if (!this.points) return null;
    const r = this.renderer, cv = r.domElement, rect = cv.getBoundingClientRect();
    const w = cv.width, h = cv.height;
    if (!this.pickTarget) this.pickTarget = new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    else if (this.pickTarget.width !== w || this.pickTarget.height !== h) this.pickTarget.setSize(w, h);
    const u = this.material.uniforms;
    u.uPick.value = 1;
    const thin = u.uThin.value; u.uThin.value = 0;   // pick against every point, even mid-gesture
    const clear = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha();
    r.setClearColor(0x000000, 0);
    r.setRenderTarget(this.pickTarget);
    r.clear();
    r.render(this.scene, this.camera);
    const R = Math.round(4 * (w / rect.width));
    const px = Math.round((clientX - rect.left) * (w / rect.width)), py = Math.round((rect.bottom - clientY) * (h / rect.height));
    const x0 = Math.max(0, px - R), y0 = Math.max(0, py - R), x1 = Math.min(w - 1, px + R), y1 = Math.min(h - 1, py + R);
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1, buf = new Uint8Array(bw * bh * 4);
    r.readRenderTargetPixels(this.pickTarget, x0, y0, bw, bh, buf);
    r.setRenderTarget(null);
    r.setClearColor(clear, alpha);
    u.uPick.value = 0; u.uThin.value = thin;
    this.invalidate();
    let best: number | null = null, bestD = Infinity;
    for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) {
      const k = (j * bw + i) * 4;
      if (buf[k + 1] < 128 || buf[k] === 255) continue;          // background / no label
      const dd = (x0 + i - px) ** 2 + (y0 + j - py) ** 2;
      if (dd < bestD) { bestD = dd; best = buf[k]; }
    }
    return best;
  }
  setHideCeiling(h: boolean) { this.material.uniforms.uHideCeiling.value = h ? 1 : 0; this.invalidate(); }

  /** Orbit limits for exterior presets (the original values) or for first-person-like interior mode. */
  private applyLimits(interior: boolean, free = false) {
    const c = this.controls, l = interior ? INTERIOR_LIMITS : ORBIT_LIMITS;
    // while a fly animation runs, limits are widened so OrbitControls does not fight the tween
    c.minDistance = free ? 0.05 : l.min; c.maxDistance = free ? this.orbitMax : interior ? l.max : this.orbitMax;
    c.minPolarAngle = free ? 0 : l.minPolar; c.maxPolarAngle = free ? Math.PI : l.maxPolar;
  }

  applyPreset(p: { position: number[]; target: number[] }, instant = false, fit = false, interior = false) {
    const p1 = v3(p.position);
    let t1 = v3(p.target);
    if (interior) t1 = p1.clone().add(t1.sub(p1).normalize().multiplyScalar(INTERIOR_LOOK));
    this.interior = interior;
    this.walkPending.set(0, 0, 0);
    if (fit && this.camera.aspect < 1) p1.sub(t1).multiplyScalar(1 + (1 - this.camera.aspect) * (this.scope === 'building' ? 1.5 : 0.8)).add(t1); // portrait: back off to fit the whole scan
    if (instant || reduce()) {
      this.tween = null;
      this.applyLimits(interior);
      this.camera.position.copy(p1); this.controls.target.copy(t1);
      this.controls.update(); this.invalidate();
      return;
    }
    this.applyLimits(interior, true);
    this.tweenInterior = interior;
    this.tween = { t0: performance.now(), dur: 800, p0: this.camera.position.clone(), p1, t0v: this.controls.target.clone(), t1v: t1 };
    this.invalidate();
  }
  private presetOf(key: PresetKey) { return key === 'overview' && this.scope === 'building' ? scene.cameras.building : scene.cameras[key]; }
  setPresetInstant(key: PresetKey) { this.applyPreset(this.presetOf(key), true, key === 'overview'); }
  flyTo(key: PresetKey) { this.applyPreset(this.presetOf(key), false, key === 'overview'); }
  flyToInterior(id: string) {
    const v = INTERIORS.find((x) => x.id === id);
    if (v) this.applyPreset(v, false, false, true);
  }
  flyToHotspot(id: string) {
    const h = scene.hotspots.find((x) => x.id === id);
    if (h) this.applyPreset(h.camera);
  }

  // ---- zoom / walk
  /**
   * n > 0 moves in, n < 0 moves out (one wheel notch = 1). Far from the target this is an ordinary
   * dolly; once closer than WALK_FROM it switches to interior mode and walks camera + target together
   * toward the cursor (ndc), so the user can go through a door and on into a room.
   */
  walk(n: number, ndc?: THREE.Vector2) {
    if (!n || this.tween) return;
    const cam = this.camera.position, tgt = this.controls.target;
    if (!this.interior) {
      const dist = cam.distanceTo(tgt);
      if (n < 0 || dist > WALK_FROM + 1e-3) {
        const nd = n > 0 ? Math.max(dist * Math.pow(0.82, n), WALK_FROM)
          : Math.min(dist * Math.pow(0.82, n), this.orbitMax);
        cam.sub(tgt).setLength(nd).add(tgt);
        this.controls.update(); this.invalidate();
        return;
      }
      // close enough: switch to look-around-in-place and start walking
      const dir = tgt.clone().sub(cam).normalize();
      tgt.copy(cam).addScaledVector(dir, INTERIOR_LOOK);
      this.interior = true;
      this.applyLimits(true);
    }
    let dir: THREE.Vector3;
    if (ndc && n > 0) {
      this.raycaster.setFromCamera(ndc, this.camera);
      dir = this.raycaster.ray.direction.clone();
    } else dir = tgt.clone().sub(cam).normalize();
    this.walkPending.addScaledVector(dir, WALK_STEP * n);
    this.walkPending.clampLength(0, 6);
    this.invalidate();
  }

  private ndc(clientX: number, clientY: number) {
    const r = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -(((clientY - r.top) / r.height) * 2 - 1));
  }

  private onWheel = (e: WheelEvent) => {
    const t = e.target as Element | null;
    if (t !== this.renderer.domElement && !t?.closest?.('.hslayer')) return; // toolbars etc. keep their own wheel
    e.preventDefault();
    const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1);
    const n = THREE.MathUtils.clamp(-dy / 100, -3, 3) * (e.shiftKey ? 3 : 1);
    this.walk(n, this.ndc(e.clientX, e.clientY));
  };

  private onTouch = (e: TouchEvent) => {
    if (e.touches.length !== 2) { this.pinch = null; return; }
    const a = e.touches[0], b = e.touches[1];
    const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    if (!this.pinch || e.type === 'touchstart') { this.pinch = { d }; return; }
    const n = (d - this.pinch.d) / 40; // ~40 px of spread = one wheel notch
    if (Math.abs(n) < 0.2) return;
    this.pinch.d = d;
    this.walk(n, this.ndc((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2));
  };

  /** Apply part of the pending walk; keeps the camera inside the scan (+0.5 m) and between knee and ceiling height. */
  private stepWalk(): boolean {
    if (this.walkPending.lengthSq() < 1e-6) { this.walkPending.set(0, 0, 0); return false; }
    const d = this.walkPending.clone().multiplyScalar(WALK_SMOOTH);
    this.walkPending.sub(d);
    const cam = this.camera.position, before = cam.clone();
    cam.add(d);
    const b = this.bounds;
    cam.x = THREE.MathUtils.clamp(cam.x, b.min.x - 0.5, b.max.x + 0.5);
    cam.z = THREE.MathUtils.clamp(cam.z, b.min.z - 0.5, b.max.z + 0.5);
    cam.y = THREE.MathUtils.clamp(cam.y, 0.3, 2.45);
    const moved = cam.clone().sub(before);
    this.controls.target.add(moved);
    if (moved.lengthSq() < 1e-8) this.walkPending.set(0, 0, 0); // hit a limit
    return true;
  }

  // ---- loop
  invalidate = () => {
    this.dirty = true;
    if (this.raf || this.disposed || document.hidden) return;
    this.raf = requestAnimationFrame(this.frame);
  };

  private frame = (now: number) => {
    this.raf = 0;
    if (this.disposed || document.hidden) return;
    let keep = false;
    if (this.tween) {
      const k = Math.min(1, (now - this.tween.t0) / this.tween.dur);
      const e = ease(k);
      this.camera.position.lerpVectors(this.tween.p0, this.tween.p1, e);
      this.controls.target.lerpVectors(this.tween.t0v, this.tween.t1v, e);
      if (k >= 1) { this.tween = null; this.applyLimits(this.tweenInterior); }
      keep = true;
    }
    const walked = this.stepWalk();
    if (walked) keep = true;
    const changed = this.controls.update();
    if (changed) keep = true;
    // keep camera above floor and target inside the scan volume
    const t = this.controls.target;
    t.x = THREE.MathUtils.clamp(t.x, this.bounds.min.x, this.bounds.max.x);
    t.z = THREE.MathUtils.clamp(t.z, this.bounds.min.z, this.bounds.max.z);
    t.y = THREE.MathUtils.clamp(t.y, 0, 2.6);
    if (this.camera.position.y < 0.12) this.camera.position.y = 0.12;

    // "moving" for quality: a gesture, a fly-to, a walk step, or a visible camera step. The long tail of orbit
    // damping (tiny steps for seconds) counts as rest, so the sharp image comes back as soon as motion is slight.
    const cp = this.camera.position, dist = Math.max(1, cp.distanceTo(this.controls.target));
    const step = cp.distanceTo(this.lastCam) / dist;
    this.lastCam.copy(cp);
    const moving = this.interacting || !!this.tween || walked || step > 0.0015;
    this.setLow(moving && this.motionLow);
    this.render();
    if (moving && !this.motionLow && this.lastFrame && now - this.lastFrame < 250) {
      this.moveFrames.push(now - this.lastFrame);
      if (this.moveFrames.length >= 30) {
        const s = [...this.moveFrames].sort((a, b) => a - b);
        if (s[15] > 30) this.motionLow = true;
        this.moveFrames = [];
      }
    }
    if (this.interacting || keep) {
      if (this.lastFrame && now - this.lastFrame < 120) {
        this.frames.push(now - this.lastFrame);
        if (this.frames.length > 120) this.frames.shift();
      }
      this.lastFrame = now;
    } else this.lastFrame = 0;
    if ((keep || this.interacting) && !this.raf) this.raf = requestAnimationFrame(this.frame);
    // a frame drawn in motion quality is never the last one: one more frame at rest restores full quality
    else if (this.low && !this.raf) this.raf = requestAnimationFrame(this.frame);
  };

  private setLow(on: boolean) {
    if (on === this.low) return;
    this.low = on;
    this.material.uniforms.uThin.value = on ? 1 : 0;
    this.applyDpr();
  }
  private applyDpr() {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    this.dpr = this.low ? Math.min(this.baseDpr, 1) : this.baseDpr;
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);
    this.edl.setSize(this.renderer.domElement.width, this.renderer.domElement.height, this.dpr);
    const u = this.material.uniforms;
    u.uScale.value = (h * this.dpr) / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
    u.uMinPx.value = 1.5 * this.dpr;
    u.uMaxPx.value = 12 * this.dpr;
  }

  private render() {
    this.edl.render(this.renderer, this.scene, this.camera);
    this.updateHotspots();
    if (this.firstFrameMs === null && this.points) this.firstFrameMs = performance.now() - this.tapTime;
    this.dirty = false;
  }

  private tmp = new THREE.Vector3();
  private updateHotspots() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    for (const hs of this.hotspots) {
      this.tmp.copy(hs.pos).project(this.camera);
      const vis = this.tmp.z < 1 && Math.abs(this.tmp.x) < 1.05 && Math.abs(this.tmp.y) < 1.05;
      hs.el.style.visibility = vis ? 'visible' : 'hidden';
      if (vis) hs.el.style.transform = `translate3d(${((this.tmp.x + 1) / 2) * w}px, ${((1 - this.tmp.y) / 2) * h}px, 0)`;
    }
  }

  private resize() {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    this.baseDpr = Math.min(window.devicePixelRatio || 1, this.handheld ? 1.5 : 2);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.applyDpr();
    this.invalidate();
  }

  private onInteractStart = () => { clearTimeout(this.interactTimer); this.interacting = true; this.invalidate(); };
  private onInteractEnd = () => { this.interactTimer = window.setTimeout(() => { this.interacting = false; }, 300); };
  private onVis = () => { if (!document.hidden) this.invalidate(); };
  private onLost = (e: Event) => { e.preventDefault(); this.cb.onError('context'); };

  stats(): Stats {
    const s = [...this.frames].sort((a, b) => a - b);
    const med = s.length ? s[Math.floor(s.length / 2)] : 0;
    const p95 = s.length ? s[Math.min(s.length - 1, Math.floor(s.length * 0.95))] : 0;
    return {
      fpsMedian: med ? 1000 / med : 0, p95, points: this.loadedPoints, mbLoaded: this.bytesLoaded / 1e6,
      dpr: this.dpr, webgl2: this.renderer.capabilities.isWebGL2, firstFrameMs: this.firstFrameMs, interacting: this.interacting,
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.loadToken++;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.interactTimer);
    this.ro.disconnect();
    document.removeEventListener('visibilitychange', this.onVis);
    const cv = this.renderer.domElement;
    cv.removeEventListener('webglcontextlost', this.onLost);
    this.wheelRoot.removeEventListener('wheel', this.onWheel);
    cv.removeEventListener('pointerdown', this.onPointerDown);
    cv.removeEventListener('pointerup', this.onPointerUp);
    this.pickTarget?.dispose();
    for (const t of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const) cv.removeEventListener(t, this.onTouch);
    this.controls.dispose();
    this.removePoints();
    this.material.dispose();
    this.edl.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}

// ---------------------------------------------------------------------------------------------
// Story mode: camera + uniforms are pure functions of scroll progress p. No OrbitControls,
// canvas does not capture pointer events, renders only when p changes or on (significant) resize.
// ---------------------------------------------------------------------------------------------
export interface StoryStats { dpr: number; fpsMedian: number; p95: number; firstFrameMs: number | null; points: number; orientation: string }
export interface StoryCallbacks {
  onFirstFrame(): void;
  onContextLost(): void;
  onSlow(): void; // still slow at DPR 1
}

export class StoryEngine {
  readonly renderer: THREE.WebGLRenderer;
  private camera = new THREE.PerspectiveCamera(45, 1, 0.05, 160);
  private scene = new THREE.Scene();
  private material: ReturnType<typeof createPointsMaterial>;
  private points: THREE.Points | null = null;
  private paths: Record<string, CameraPath>;
  private orientation: 'landscape' | 'portrait' = 'landscape';
  private p = 0;
  private rendered = false;
  private dpr = 1;
  private lastW = 0;
  private lastH = 0;
  private ro: ResizeObserver;
  private disposed = false;
  private frames: number[] = [];
  private lastTick = 0;
  private slowChecks = 0;
  private firstFrameMs: number | null = null;
  private t0 = performance.now();
  private marker: HTMLElement | null = null;
  private markerPos = new THREE.Vector3();
  private pos = new THREE.Vector3();
  private tgt = new THREE.Vector3();
  private tmp = new THREE.Vector3();
  private nPoints = 0;
  private stationCount = 0;
  private edl = new EDLPass(0x0b0f13);
  private stationMarkers = createStationMarkers(scene.stations);
  private route = createRoute(scene.story.route as [number, number][]);

  constructor(private host: HTMLElement, private cb: StoryCallbacks, private startedAt = performance.now()) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'default', alpha: false });
    this.renderer.setClearColor(0x0b0f13, 1);
    const cv = this.renderer.domElement;
    cv.style.cssText = 'display:block;width:100%;height:100%;pointer-events:none;touch-action:pan-y';
    cv.addEventListener('webglcontextlost', this.onLost);
    host.appendChild(cv);
    this.material = createPointsMaterial(2.7);
    this.material.uniforms.uHideCeiling.value = 0;
    this.material.uniforms.uSparse.value = 0;      // unrevealed points are hidden, except the blueprint plan lines
    this.material.uniforms.uPlan.value = 1;
    this.material.uniforms.uCeilScale.value = 0.4;   // thin ceiling while scanning, so the rooms stay readable from above
    this.material.uniforms.uReveal.value = 0;
    this.material.uniforms.uGrey.value = 0;
    this.material.uniforms.uSize.value = ASSETS.bsp.pointSize;
    this.scene.add(this.stationMarkers.object, this.route.object);
    const kf = scene.story.keyframes;
    this.paths = { landscape: new CameraPath(kf.landscape as Keyframe[]), portrait: new CameraPath(kf.portrait as Keyframe[]) };
    this.stationCount = scene.stations.length;
    this.initialDpr();
    this.ro = new ResizeObserver(() => this.onResize());
    this.ro.observe(host);
    this.applySize(true);
  }

  private initialDpr() { this.dpr = Math.min(window.devicePixelRatio || 1, isHandheld() ? 1.5 : 2); }

  async start(buf: ArrayBuffer) {
    const g = await parsePoints(buf);
    if (this.disposed) { g.dispose(); return; }
    this.material.uniforms.uHasData.value = g.userData.hasData ? 1 : 0;
    const pts = new THREE.Points(g, this.material);
    pts.frustumCulled = false;
    this.points = pts; this.scene.add(pts);
    this.nPoints = g.getAttribute('position').count;
  }

  setMarker(el: HTMLElement | null, pos: number[]) { this.marker = el; this.markerPos.set(pos[0], pos[1], pos[2]); }

  /** Resize only when width changes or height changes by more than 15% (mobile URL-bar jitter). */
  private onResize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    if (this.lastW && w === this.lastW && Math.abs(h - this.lastH) / this.lastH <= 0.15) return;
    this.applySize(false);
    this.render();
  }

  private applySize(first: boolean) {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    this.lastW = w; this.lastH = h;
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);
    this.edl.setSize(this.renderer.domElement.width, this.renderer.domElement.height, this.dpr);
    this.camera.aspect = w / h;
    this.orientation = w / h < 1 ? 'portrait' : 'landscape';
    const u = this.material.uniforms;
    u.uMinPx.value = 1.5 * this.dpr;
    u.uMaxPx.value = 12 * this.dpr;
    if (!first) this.rendered = false;
  }

  getOrientation() { return this.orientation; }

  /** Pure function of p. Safe to call with the same p repeatedly (re-renders only if requested). */
  setProgress(p: number, now = performance.now()) {
    if (this.disposed) return;
    if (this.rendered && p === this.p) return;
    this.measure(now);
    this.p = p;
    this.render();
  }

  private measure(now: number) {
    if (this.lastTick && now - this.lastTick < 250) {
      this.frames.push(now - this.lastTick);
      if (this.frames.length >= 60) {
        const s = [...this.frames].sort((a, b) => a - b);
        const med = s[30];
        this.lastStats = { med, p95: s[57] };
        this.frames = [];
        if (med > 50) {
          if (this.dpr > 1) { this.dpr = 1; this.applySize(false); this.slowChecks = 0; }
          else if (++this.slowChecks >= 1) this.cb.onSlow();
        }
      }
    }
    this.lastTick = now;
  }
  private lastStats = { med: 0, p95: 0 };

  private render() {
    if (this.disposed) return;
    const fov = this.paths[this.orientation].at(this.p, this.pos, this.tgt);
    this.camera.position.copy(this.pos);
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.tgt);
    const su = storyUniforms(this.p);
    const u = this.material.uniforms;
    u.uReveal.value = su.reveal;
    u.uCeilingFade.value = su.ceilingFade;
    u.uGrey.value = su.grey;
    u.uCeilLift.value = su.ceilingLift;
    this.stationMarkers.update(su.reveal, su.stations, this.dpr);
    this.route.update(su.route);
    u.uScale.value = (this.renderer.domElement.height) / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2));
    this.camera.updateMatrixWorld();
    this.edl.render(this.renderer, this.scene, this.camera);
    this.rendered = true;
    if (this.marker) {
      this.tmp.copy(this.markerPos).project(this.camera);
      const w = this.host.clientWidth, h = this.host.clientHeight;
      const vis = this.tmp.z < 1 && Math.abs(this.tmp.x) < 1.1 && Math.abs(this.tmp.y) < 1.1;
      this.marker.style.opacity = vis ? String(su.marker) : '0';
      this.marker.style.transform = `translate3d(${((this.tmp.x + 1) / 2) * w}px, ${((1 - this.tmp.y) / 2) * h}px, 0)`;
    }
    if (this.firstFrameMs === null && this.points) { this.firstFrameMs = performance.now() - this.startedAt; this.cb.onFirstFrame(); }
  }

  /** force a repaint at the current p (e.g. after restore) */
  repaint() { this.rendered = false; this.setProgress(this.p); }

  stats(): StoryStats {
    return { dpr: this.dpr, fpsMedian: this.lastStats.med ? 1000 / this.lastStats.med : 0, p95: this.lastStats.p95, firstFrameMs: this.firstFrameMs, points: this.nPoints, orientation: this.orientation };
  }

  private onLost = (e: Event) => { e.preventDefault(); this.cb.onContextLost(); };

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.ro.disconnect();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onLost);
    if (this.points) { this.scene.remove(this.points); this.points.geometry.dispose(); this.points = null; }
    this.material.dispose();
    this.stationMarkers.dispose();
    this.route.dispose();
    this.edl.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
