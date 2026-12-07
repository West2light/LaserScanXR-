import * as THREE from 'three';

/**
 * Eye-Dome Lighting (as in Potree / CloudCompare): render the points into a colour + depth target,
 * then darken each pixel by how much nearer its neighbours are (log-depth differences).
 * Gives point clouds edges and depth without normals. One extra full-screen pass, 8 depth taps.
 */
const frag = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 uTexel;      // 1 / drawing-buffer size
uniform float uRadius;    // neighbour distance in drawing-buffer pixels
uniform float uStrength;
uniform float uThresh;    // log2-depth steps below this are surface texture (overlapping splats), not edges
uniform float uNear;
uniform float uFar;
uniform vec3 uBg;         // background colour, sRGB as written to the canvas
varying vec2 vUv;

float logDepth(float z) {
  float ndc = z * 2.0 - 1.0;
  float lin = (2.0 * uNear * uFar) / (uFar + uNear - ndc * (uFar - uNear));
  return log2(lin);
}

void main() {
  float z = texture2D(tDepth, vUv).x;
  if (z >= 1.0) { gl_FragColor = vec4(uBg, 1.0); return; }
  float d = logDepth(z);
  float sum = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.78539816;
    vec2 o = vec2(cos(a), sin(a)) * uRadius * uTexel;
    float zn = texture2D(tDepth, vUv + o).x;
    float dn = zn >= 1.0 ? d : logDepth(zn);   // background neighbour: no darkening
    sum += max(0.0, d - dn - uThresh);
  }
  float shade = exp(-sum / 8.0 * 300.0 * uStrength);
  gl_FragColor = vec4(texture2D(tColor, vUv).rgb * shade, 1.0);
}`;

const vert = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export class EDLPass {
  private target: THREE.WebGLRenderTarget;
  private quad: THREE.Mesh;
  private quadScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mat: THREE.ShaderMaterial;
  enabled = true;

  constructor(bg: number, strength = 0.7, radius = 1.4, thresh = 0.02) {
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
      depthBuffer: true,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
    });
    const c = new THREE.Color().setHex(bg, THREE.NoColorSpace);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: {
        tColor: { value: this.target.texture },
        tDepth: { value: this.target.depthTexture },
        uTexel: { value: new THREE.Vector2(1, 1) },
        uRadius: { value: radius },
        uStrength: { value: strength },
        uThresh: { value: thresh },
        uNear: { value: 0.05 },
        uFar: { value: 100 },
        uBg: { value: new THREE.Vector3(c.r, c.g, c.b) },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  /** w, h = drawing-buffer size in device pixels; dpr scales the neighbour radius. */
  setSize(w: number, h: number, dpr: number) {
    this.target.setSize(w, h);
    this.mat.uniforms.uTexel.value.set(1 / w, 1 / h);
    this.mat.uniforms.uRadius.value = 1.4 * Math.max(1, dpr);
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    if (!this.enabled) { renderer.setRenderTarget(null); renderer.render(scene, camera); return; }
    const u = this.mat.uniforms;
    u.uNear.value = camera.near;
    u.uFar.value = camera.far;
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(this.quadScene, this.quadCam);
  }

  dispose() {
    this.target.depthTexture?.dispose();
    this.target.dispose();
    this.mat.dispose();
    this.quad.geometry.dispose();
  }
}
