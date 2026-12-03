import * as THREE from "three";
import type { GazerStar, StarLook } from "../ui/starKinds";

// The stars of the people who starred the repository on GitHub (see src/ui/starKinds.ts): one point sprite each,
// on the shell of the far stars, drawn by one shader that puts together the parts a kind has (rays, rings, a
// companion, pulsar beams, spiral arms, corona, moons, an eclipse, gas, a crystal outline, rainbow colours).

const RADIUS = 1300;

const VERTEX = /* glsl */ `
attribute vec3 aCore;
attribute vec3 aGlow;
attribute vec4 aA; // size, tier, seed, pulse
attribute vec4 aB; // spikes, spike length, spin, rings
attribute vec4 aC; // ring radius, binary, beams, arms
attribute vec4 aD; // corona, orbiters, eclipse, nebula
attribute vec4 aE; // sides, rainbow, born, index
uniform float uTime;
uniform float uPixelRatio;
uniform float uScale;
uniform float uHover;
uniform float uBoost;
varying vec3 vCore;
varying vec3 vGlow;
varying vec4 vA;
varying vec4 vB;
varying vec4 vC;
varying vec4 vD;
varying vec4 vE;
varying float vSigma;
varying float vLight;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float hover = abs(aE.w - uHover) < 0.5 ? 1.0 : 0.0;
  float age = uTime - aE.z;
  // (a new star flares up out of nothing)
  float birth = age < 0.0 ? 0.0 : smoothstep(0.0, 1.6, age);
  float px = aA.x * uScale * (1.0 + 0.18 * hover) * (0.2 + 0.8 * birth) * (1.0 + 0.6 * (1.0 - birth) * step(0.0, age));
  gl_PointSize = max(px * uPixelRatio, 2.0);
  // the hot core: a few pixels, more for the rarer
  float corePx = (1.3 + aA.y * 1.05) * uScale;
  vSigma = clamp(corePx / (px * 0.5), 0.03, 0.32);
  vLight = uBoost * (1.0 + 0.45 * hover) * birth;
  vCore = aCore;
  vGlow = aGlow;
  vA = aA;
  vB = aB;
  vC = aC;
  vD = aD;
  vE = vec4(aE.xy, age, aE.w);
}
`;

const FRAGMENT = /* glsl */ `
uniform float uTime;
varying vec3 vCore;
varying vec3 vGlow;
varying vec4 vA;
varying vec4 vB;
varying vec4 vC;
varying vec4 vD;
varying vec4 vE;
varying float vSigma;
varying float vLight;

float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x), f.y);
}
vec3 hue(float h) { return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }

const float TAU = 6.2831853;

void main() {
  vec2 p = (gl_PointCoord - 0.5) * 2.0;
  p.y = -p.y;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.y, p.x);
  float seed = vA.z;
  float t = uTime + seed * 100.0;
  float sig = vSigma;
  vec3 core = vCore;
  vec3 glow = vGlow;
  if (vE.y > 0.5) glow = mix(glow, hue(fract(a / TAU + t * 0.07)) * 1.15 + 0.12, 0.8);
  vec3 mid = mix(core, glow, 0.5);
  float pulse = vA.w > 0.0 ? 0.8 + 0.3 * sin(t * vA.w) : 1.0;
  vec3 col = vec3(0.0);

  // the core and its soft halo
  float k = r / sig;
  col += core * exp(-0.5 * k * k) * 2.4;
  col += glow * 0.5 / (1.0 + k * k * 0.25);

  // gas around it
  float neb = vD.w;
  if (neb > 0.0) {
    float n = noise2(p * 2.6 + seed * 17.0 + t * 0.03) * 0.62 + noise2(p * 6.5 - seed * 9.0 - t * 0.05) * 0.38;
    float cloud = smoothstep(0.32, 0.92, n) * smoothstep(1.0, 0.15, r);
    col += mix(glow, mid, n) * cloud * neb * 0.6;
  }

  // spiral arms
  float arms = vC.w;
  if (arms > 0.0) {
    float speed = 0.18 + abs(vB.z) * 0.5;
    float th = a + log(max(r, 0.02)) * 2.6 - t * speed;
    float arm = pow(0.5 + 0.5 * cos(arms * th), 3.0) * smoothstep(sig * 1.2, 0.3, r) * smoothstep(0.98, 0.35, r);
    arm *= 0.65 + 0.7 * noise2(p * 9.0 + seed * 5.0);
    col += glow * arm * 0.85;
  }

  // corona: flickering tongues of light
  float corona = vD.x;
  if (corona > 0.0) {
    vec2 d = vec2(cos(a), sin(a));
    float n = noise2(d * 2.5 + vec2(t * 0.35, -t * 0.21));
    float n2 = noise2(d * 6.0 - t * 0.5);
    float reach = sig * 0.8 + corona * (0.06 + 0.3 * n * n2 * 1.8);
    col += mix(glow, core, 0.25) * exp(-max(r - sig * 0.8, 0.0) / max(reach * 0.5, 0.001)) * corona * 0.95;
  }

  // rays (diffraction spikes or flares), turning with the spin
  float spikes = vB.x;
  if (spikes > 0.0) {
    float seg = TAU / spikes;
    float ap = a + vB.z * t + seed * TAU;
    float ang = mod(ap, seg) - seg * 0.5;
    float d = abs(sin(ang)) * r;
    float w = sig * 0.32 + 0.006;
    float along = clamp(1.0 - r / max(vB.y, 0.05), 0.0, 1.0);
    float ray = exp(-0.5 * d * d / (w * w)) * along * along * along * step(0.0, cos(ang));
    col += mid * ray * 1.5;
  }

  // a crystal outline
  float sides = vE.x;
  if (sides > 0.0) {
    float seg = TAU / sides;
    float ap = a + vB.z * t * 0.6 + seed * TAU;
    float d = r * cos(mod(ap, seg) - seg * 0.5) / cos(seg * 0.5);
    float R = 0.56;
    float e = (d - R) / 0.016;
    col += mix(core, glow, 0.35) * exp(-0.5 * e * e) * 1.1;
    col += glow * 0.07 * smoothstep(R, R - 0.02, d);
  }

  // rings, glittering as they turn
  float rings = vB.w;
  for (int i = 0; i < 5; i++) {
    if (float(i) >= rings) break;
    float fi = float(i);
    float rr = vC.x * (1.0 + 0.55 * fi);
    if (rr > 0.95) break;
    float w = 0.012 + sig * 0.08;
    float e = (r - rr) / w;
    float shimmer = 0.7 + 0.3 * sin(a * 3.0 + t * (0.8 + 0.4 * fi) * (mod(fi, 2.0) < 0.5 ? 1.0 : -1.0));
    col += glow * exp(-0.5 * e * e) * shimmer * (0.95 - fi * 0.12);
  }

  // a companion star circling it
  if (vC.y > 0.5) {
    float ang = t * 0.55;
    float rb = max(sig * 3.6, 0.3);
    vec2 q = vec2(cos(ang), sin(ang) * 0.55) * rb;
    float dq = length(p - q) / (sig * 0.75);
    col += mix(glow, core, 0.4) * (exp(-0.5 * dq * dq) * 2.0 + 0.25 / (1.0 + dq * dq * 0.3));
  }

  // pulsar beams, sweeping round
  if (vC.z > 0.5) {
    float ab = a - t * 1.4;
    float d = abs(sin(ab)) * r;
    float w = sig * 0.35 + 0.07 * r;
    float beam = exp(-0.5 * d * d / (w * w)) * pow(1.0 - r, 1.4);
    col += mix(glow, core, 0.45) * beam * (1.1 + 0.5 * sin(t * 6.0));
  }

  // moons or sparks circling it, with faint tracks
  float orbiters = vD.y;
  for (int i = 0; i < 8; i++) {
    if (float(i) >= orbiters) break;
    float fi = float(i);
    float rad = clamp(sig * 2.8 + 0.2 + 0.09 * fi, 0.22, 0.86);
    float ang = t * (0.9 - fi * 0.08) + fi * 2.39996;
    vec2 q = vec2(cos(ang), sin(ang) * 0.5) * rad;
    float s = max(sig * 0.4, 0.022);
    float dq = length(p - q) / s;
    col += mix(core, glow, 0.3) * exp(-0.5 * dq * dq) * 1.7;
    float track = (length(vec2(p.x, p.y / 0.5)) - rad) / 0.012;
    col += glow * exp(-0.5 * track * track) * 0.07;
  }

  // an eclipse: a dark disc over the core, its rim ablaze
  if (vD.z > 0.5) {
    float e = sig * 2.3;
    col *= mix(0.03, 1.0, smoothstep(e * 0.88, e * 1.02, r));
    float rim = (r - e) / (sig * 0.3);
    col += mix(core, glow, 0.3) * exp(-0.5 * rim * rim) * 1.8;
  }

  // a new star: a ring of light runs out from it
  float age = vE.z;
  if (age >= 0.0 && age < 3.0) {
    float e = (r - age * 0.45) / 0.05;
    col += glow * exp(-0.5 * e * e) * (1.0 - age / 3.0) * 1.5;
  }

  col *= pulse * vLight * smoothstep(1.0, 0.7, r);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;

export interface GazerScreen {
  x: number;
  y: number;
  /** radius of the star on screen, in CSS pixels */
  r: number;
  visible: boolean;
  star: GazerStar;
}

const hex = (n: number) => new THREE.Color(n);

/** the stars for everyone who starred the repository */
export class GazerStars {
  readonly points: THREE.Points;
  readonly material: THREE.ShaderMaterial;
  stars: GazerStar[] = [];
  /** directions in the world, one per star */
  dirs: THREE.Vector3[] = [];
  private geometry = new THREE.BufferGeometry();

  constructor() {
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: 1 },
        uScale: { value: 1 },
        uHover: { value: -1 },
        uBoost: { value: 1 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = -3;
  }

  /**
   * Puts the stars in the sky: `dirs` where (one per star), `born` per star the time it flares up (a negative
   * number for stars that are simply there).
   */
  set(stars: GazerStar[], dirs: THREE.Vector3[], born: number[]) {
    this.stars = stars;
    this.dirs = dirs;
    const n = stars.length;
    const pos = new Float32Array(n * 3);
    const core = new Float32Array(n * 3);
    const glow = new Float32Array(n * 3);
    const A = new Float32Array(n * 4);
    const B = new Float32Array(n * 4);
    const C = new Float32Array(n * 4);
    const D = new Float32Array(n * 4);
    const E = new Float32Array(n * 4);
    stars.forEach((s, i) => {
      const l: StarLook = s.look;
      const d = dirs[i];
      pos.set([d.x * RADIUS, d.y * RADIUS, d.z * RADIUS], i * 3);
      const c = hex(l.core);
      const g = hex(l.glow);
      core.set([c.r, c.g, c.b], i * 3);
      glow.set([g.r, g.g, g.b], i * 3);
      A.set([s.rarity.size, s.tier, (s.place[0] * 7.31 + s.place[1] * 3.17) % 1, l.pulse ?? 0], i * 4);
      B.set([l.spikes ?? 0, l.spikeLen ?? 0.6, l.spin ?? 0, l.rings ?? 0], i * 4);
      C.set([l.ringR ?? 0.4, l.binary ? 1 : 0, l.beams ? 1 : 0, l.arms ?? 0], i * 4);
      D.set([l.corona ?? 0, l.orbiters ?? 0, l.eclipse ? 1 : 0, l.nebula ?? 0], i * 4);
      E.set([l.sides ?? 0, l.rainbow ? 1 : 0, born[i] ?? -100, i], i * 4);
    });
    this.geometry.dispose();
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.geometry.setAttribute("aCore", new THREE.BufferAttribute(core, 3));
    this.geometry.setAttribute("aGlow", new THREE.BufferAttribute(glow, 3));
    this.geometry.setAttribute("aA", new THREE.BufferAttribute(A, 4));
    this.geometry.setAttribute("aB", new THREE.BufferAttribute(B, 4));
    this.geometry.setAttribute("aC", new THREE.BufferAttribute(C, 4));
    this.geometry.setAttribute("aD", new THREE.BufferAttribute(D, 4));
    this.geometry.setAttribute("aE", new THREE.BufferAttribute(E, 4));
    this.points.geometry = this.geometry;
    this.points.visible = n > 0;
  }

  update(camera: THREE.Camera, time: number, boost: number) {
    this.points.position.copy(camera.position);
    this.material.uniforms.uTime.value = time;
    this.material.uniforms.uBoost.value = boost;
  }

  /** where a star shows on screen (world point on the shell around the camera) */
  worldPoint(i: number, camera: THREE.Camera, out: THREE.Vector3) {
    return out.copy(this.dirs[i]).multiplyScalar(RADIUS).add(camera.position);
  }
}
