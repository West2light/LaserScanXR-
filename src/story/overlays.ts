import * as THREE from 'three';

/**
 * Scroll-story overlays drawn in the 3D scene (not DOM):
 *  - scanner-position markers that light up in scan order and pulse while their scan "runs"
 *  - the delivery route as a dashed ribbon on the floor that grows with scroll
 * Both are driven only by values derived from scroll progress (no clock), so reverse scrolling is exact.
 */

export interface Station { x: number; z: number; order: number }

const markerVert = /* glsl */ `
uniform float uScan;   // reveal * stationCount
uniform float uAlpha;
uniform float uPx;     // device pixel ratio
attribute float aOrder;
varying float vFresh;
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  float since = uScan - aOrder;
  vFresh = 1.0 - clamp(since, 0.0, 1.0);
  gl_PointSize = uPx * (16.0 + 26.0 * vFresh);
  if (since <= 0.0 || uAlpha < 0.02) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; }
}`;
const markerFrag = /* glsl */ `
uniform float uAlpha;
varying float vFresh;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  vec3 accent = vec3(1.0, 0.455, 0.28);
  float core = 0.42 - 0.12 * vFresh;            // dot shrinks a little while the ring pulses out
  if (d < core) { gl_FragColor = vec4(mix(accent, vec3(1.0), 0.25) * uAlpha + vec3(0.043, 0.059, 0.075) * (1.0 - uAlpha), 1.0); return; }
  if (d > 0.78 && d < 1.0 && vFresh > 0.02) {   // ring only while this scan is "running"
    gl_FragColor = vec4(mix(vec3(0.043, 0.059, 0.075), accent, uAlpha * vFresh), 1.0); return;
  }
  discard;
}`;

export function createStationMarkers(stations: Station[], height = 1.45) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(stations.flatMap((s) => [s.x, height, s.z]), 3));
  g.setAttribute('aOrder', new THREE.Float32BufferAttribute(stations.map((s) => s.order), 1));
  const m = new THREE.ShaderMaterial({
    vertexShader: markerVert, fragmentShader: markerFrag,
    uniforms: { uScan: { value: 0 }, uAlpha: { value: 0 }, uPx: { value: 1 } },
    depthTest: false, depthWrite: false,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  pts.renderOrder = 2;
  return {
    object: pts,
    update(reveal: number, alpha: number, dpr: number) {
      m.uniforms.uScan.value = reveal * stations.length;
      m.uniforms.uAlpha.value = alpha;
      m.uniforms.uPx.value = dpr;
      pts.visible = alpha > 0.02;
    },
    dispose() { g.dispose(); m.dispose(); },
  };
}

const routeVert = /* glsl */ `
attribute float aS;
varying float vS;
void main() { vS = aS; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const routeFrag = /* glsl */ `
uniform float uGrow;   // metres of route drawn
varying float vS;
void main() {
  if (vS > uGrow) discard;
  if (mod(vS, 0.6) > 0.38 && vS < uGrow - 0.25) discard;   // dashes; the growing tip stays solid
  gl_FragColor = vec4(1.0, 0.455, 0.28, 1.0);
}`;

/** Flat ribbon along a floor polyline (x, z pairs), `width` metres wide, lifted slightly above the floor. */
export function createRoute(path: [number, number][], width = 0.16, y = 0.04) {
  const pos: number[] = [], s: number[] = [], idx: number[] = [];
  let acc = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const [ax, az] = path[i], [bx, bz] = path[i + 1];
    const len = Math.hypot(bx - ax, bz - az), nx = -(bz - az) / len * width / 2, nz = (bx - ax) / len * width / 2;
    const k = pos.length / 3;
    pos.push(ax + nx, y, az + nz, ax - nx, y, az - nz, bx + nx, y, bz + nz, bx - nx, y, bz - nz);
    s.push(acc, acc, acc + len, acc + len);
    idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    acc += len;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aS', new THREE.Float32BufferAttribute(s, 1));
  g.setIndex(idx);
  const m = new THREE.ShaderMaterial({
    vertexShader: routeVert, fragmentShader: routeFrag,
    uniforms: { uGrow: { value: 0 } },
    side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  const total = acc;
  return {
    object: mesh,
    update(grow: number) { m.uniforms.uGrow.value = grow * total; mesh.visible = grow > 0.001; },
    dispose() { g.dispose(); m.dispose(); },
  };
}
