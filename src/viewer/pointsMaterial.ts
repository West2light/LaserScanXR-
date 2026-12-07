import * as THREE from 'three';
import { CLASSES, CLASS_COUNT } from './classes';

const vertex = /* glsl */ `
uniform float uSize;      // world-space point diameter (m)
uniform float uScale;     // drawing-buffer px per radian-ish: H / (2 tan(fov/2))
uniform float uMinPx;
uniform float uMaxPx;
uniform float uColorMode; // 0 = RGB, 1 = height ramp, 2 = class colours
uniform float uHasData;   // 1 when aData holds normal + label (v4 data)
uniform float uShade;     // 0..1 strength of normal-based shading
uniform float uSel;       // selected class id, -1 = none (others are dimmed)
uniform vec3 uPalette[${CLASS_COUNT}];
uniform float uHideCeiling;
uniform float uMaxH;
uniform float uReveal;      // points with t > uReveal are hidden (except a sparse skeleton when uSparse=1)
uniform float uEdge;        // width of the accent rim behind the reveal front
uniform float uCeilingFade; // 0..1 ceiling points shrink then vanish
uniform float uGrey;        // 0..1 desaturate towards grey
uniform float uSparse;
uniform float uPlan;        // story: unrevealed wall points in a 0.9-1.5 m band stay visible as blueprint lines
uniform float uCeilLift;    // story: ceiling points rise by this many metres while they fade
uniform float uCeilScale;   // story: ceiling points drawn smaller (see-through) before they are removed
uniform float uThin;        // viewer, while the camera moves on slow devices: draw every other point, a bit larger
attribute vec4 aColor;   // rgb + class byte in alpha
attribute vec4 aData;    // v4: octahedral normal (xy) + label id (z)
varying vec3 vColor;
varying float vLabel;

vec3 ramp(float t) {
  t = clamp(t, 0.0, 1.0);
  vec3 a = vec3(0.10, 0.16, 0.45);
  vec3 b = vec3(0.00, 0.62, 0.72);
  vec3 c = vec3(0.55, 0.85, 0.35);
  vec3 d = vec3(0.98, 0.78, 0.22);
  vec3 e = vec3(0.93, 0.28, 0.17);
  if (t < 0.25) return mix(a, b, t / 0.25);
  if (t < 0.5)  return mix(b, c, (t - 0.25) / 0.25);
  if (t < 0.75) return mix(c, d, (t - 0.5) / 0.25);
  return mix(d, e, (t - 0.75) / 0.25);
}

void main() {
  // class byte (aColor.a): bit7 = ceiling, bits0-6 = reveal time t (0..127)
  float aClass = floor(aColor.a * 255.0 + 0.5);
  bool ceil = aClass >= 127.5;
  float t = (ceil ? aClass - 128.0 : aClass) / 127.0;
  vec3 p = position;
  if (ceil) p.y += uCeilLift;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  bool revealed = uReveal > 0.0005 && t <= uReveal + 0.0005;
  float lab = floor(aData.z * 255.0 + 0.5);
  bool planPt = uPlan > 0.5 && uHasData > 0.5 && (abs(lab - 3.0) < 0.5 || abs(lab - 4.0) < 0.5 || abs(lab - 5.0) < 0.5)
                && position.y > 0.35 && position.y < 2.1;
  float size = uSize;
  bool hide = false;
  if (!revealed && !planPt && (uSparse < 0.5 || (gl_VertexID % 12) != 0)) hide = true;
  if (!revealed && planPt) size *= 0.8;
  if (uThin > 0.5) { if ((gl_VertexID % 2) == 1) hide = true; size *= 1.35; }
  if (ceil && uCeilScale < 0.999) { size *= uCeilScale; if ((gl_VertexID % 3) != 0) hide = true; }   // see-through ceiling
  float fade = max(uHideCeiling, uCeilingFade);
  if (ceil) { if (fade > 0.999) hide = true; else size *= (1.0 - fade); }
  float s = size * uScale / max(-mv.z, 0.01);
  gl_PointSize = clamp(s, uMinPx, uMaxPx);
  if (hide) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; }
  vec3 grey = vec3(0.60, 0.64, 0.68);
  float label = floor(aData.z * 255.0 + 0.5);
  vLabel = uHasData > 0.5 ? label : 255.0;
  vec3 c = uColorMode > 1.5 && uHasData > 0.5 ? uPalette[int(min(label, ${CLASS_COUNT - 1}.0))]
         : uColorMode > 0.5 ? ramp(position.y / uMaxH) : aColor.rgb;
  if (uHasData > 0.5) {
    if (uShade > 0.0) {
      // octahedral decode; the sign of a PCA normal is arbitrary, so shade with |n.v|
      vec2 e = aData.xy * 2.0 - 1.0;
      vec3 n = vec3(e, 1.0 - abs(e.x) - abs(e.y));
      if (n.z < 0.0) n.xy = (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
      n = normalize(n);
      vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
      float ndv = abs(dot(n, normalize(cameraPosition - wp)));
      float lit = 0.52 + 0.48 * ndv + 0.06 * abs(n.y);
      c *= mix(1.0, lit, uShade);
    }
    if (uSel > -0.5 && abs(label - uSel) > 0.5) c = mix(c, vec3(0.32, 0.35, 0.38), 0.72);
  }
  c = mix(c, grey, uGrey);
  if (!revealed) c = planPt ? vec3(0.36, 0.78, 0.98) : grey;
  else if (uReveal > 0.0 && uReveal < 0.999) {
    float e = clamp(1.0 - (uReveal - t) / uEdge, 0.0, 1.0);
    c = mix(c, vec3(1.0, 0.455, 0.28), e);
    gl_PointSize = min(gl_PointSize * (1.0 + 0.5 * e), uMaxPx);
  }
  vColor = c;
}`;

const fragment = /* glsl */ `
uniform float uPick;      // 1 = picking pass: write the label id instead of the colour
varying vec3 vColor;
varying float vLabel;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  if (dot(p, p) > 0.25) discard;
  if (uPick > 0.5) { gl_FragColor = vec4(vLabel / 255.0, 1.0, 0.0, 1.0); return; }
  gl_FragColor = vec4(vColor, 1.0);   // source colours are sRGB; written to the canvas as-is
}`;

const PALETTE = CLASSES.map((c) => { const k = new THREE.Color().setStyle(c.color, THREE.NoColorSpace); return new THREE.Vector3(k.r, k.g, k.b); });

export function createPointsMaterial(maxH: number) {
  return new THREE.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: fragment,
    uniforms: {
      uSize: { value: 0.03 },
      uScale: { value: 800 },
      uMinPx: { value: 1.5 },
      uMaxPx: { value: 14 },
      uColorMode: { value: 0 },
      uHideCeiling: { value: 1 },
      uMaxH: { value: maxH },
      uReveal: { value: 1 },
      uEdge: { value: 0.03 },
      uCeilingFade: { value: 0 },
      uGrey: { value: 0 },
      uSparse: { value: 0 },
      uPlan: { value: 0 },
      uCeilLift: { value: 0 },
      uCeilScale: { value: 1 },
      uThin: { value: 0 },
      uHasData: { value: 0 },
      uShade: { value: 1 },
      uSel: { value: -1 },
      uPick: { value: 0 },
      uPalette: { value: PALETTE },
    },
    transparent: false,
    depthTest: true,
    depthWrite: true,
  });
}
