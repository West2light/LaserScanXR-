import * as THREE from 'three';

const vertex = /* glsl */ `
uniform float uSize;      // world-space point diameter (m)
uniform float uScale;     // drawing-buffer px per radian-ish: H / (2 tan(fov/2))
uniform float uMinPx;
uniform float uMaxPx;
uniform float uColorMode; // 0 = RGB, 1 = height ramp
uniform float uHideCeiling;
uniform float uMaxH;
uniform float uReveal;      // points with t > uReveal are hidden (except a sparse skeleton when uSparse=1)
uniform float uEdge;        // width of the accent rim behind the reveal front
uniform float uCeilingFade; // 0..1 ceiling points shrink then vanish
uniform float uGrey;        // 0..1 desaturate towards grey
uniform float uSparse;
attribute vec4 aColor;   // rgb + class byte in alpha
varying vec3 vColor;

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
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  // class byte (aColor.a): bit7 = ceiling, bits0-6 = reveal time t (0..127)
  float aClass = floor(aColor.a * 255.0 + 0.5);
  bool ceil = aClass >= 127.5;
  float t = (ceil ? aClass - 128.0 : aClass) / 127.0;
  bool revealed = t <= uReveal + 0.0005;
  float size = uSize;
  bool hide = false;
  if (!revealed && (uSparse < 0.5 || (gl_VertexID % 12) != 0)) hide = true;
  float fade = max(uHideCeiling, uCeilingFade);
  if (ceil) { if (fade > 0.999) hide = true; else size *= (1.0 - fade); }
  float s = size * uScale / max(-mv.z, 0.01);
  gl_PointSize = clamp(s, uMinPx, uMaxPx);
  if (hide) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; }
  vec3 grey = vec3(0.60, 0.64, 0.68);
  vec3 c = uColorMode > 0.5 ? ramp(position.y / uMaxH) : aColor.rgb;
  c = mix(c, grey, uGrey);
  if (!revealed) c = grey;
  else if (uReveal > 0.0 && uReveal < 0.999) {
    float e = clamp(1.0 - (uReveal - t) / uEdge, 0.0, 1.0);
    c = mix(c, vec3(1.0, 0.455, 0.28), e);
    gl_PointSize = min(gl_PointSize * (1.0 + 0.5 * e), uMaxPx);
  }
  vColor = c;
}`;

const fragment = /* glsl */ `
varying vec3 vColor;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  if (dot(p, p) > 0.25) discard;
  gl_FragColor = vec4(vColor, 1.0);   // source colours are sRGB; written to the canvas as-is
}`;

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
    },
    transparent: false,
    depthTest: true,
    depthWrite: true,
  });
}
