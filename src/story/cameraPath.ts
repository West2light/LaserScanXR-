import * as THREE from 'three';

export interface Keyframe { p: number; position: number[]; target: number[]; fov: number }
const ease = (t: number) => t * t * (3 - 2 * t);

export class CameraPath {
  private pos: THREE.CatmullRomCurve3;
  private tgt: THREE.CatmullRomCurve3;
  constructor(private kf: Keyframe[]) {
    const v = (a: number[]) => new THREE.Vector3(a[0], a[1], a[2]);
    this.pos = new THREE.CatmullRomCurve3(kf.map((k) => v(k.position)), false, 'centripetal');
    this.tgt = new THREE.CatmullRomCurve3(kf.map((k) => v(k.target)), false, 'centripetal');
  }
  /** pure function of p: smoothstep ease inside each keyframe segment, spline through the keyframes */
  at(p: number, position: THREE.Vector3, target: THREE.Vector3): number {
    const k = this.kf, n = k.length;
    p = Math.min(1, Math.max(0, p));
    let i = 0;
    while (i < n - 2 && p >= k[i + 1].p) i++;
    const u = ease(Math.min(1, Math.max(0, (p - k[i].p) / (k[i + 1].p - k[i].p))));
    const s = (i + u) / (n - 1);
    this.pos.getPoint(s, position); this.tgt.getPoint(s, target);
    return k[i].fov + (k[i + 1].fov - k[i].fov) * u;
  }
}
