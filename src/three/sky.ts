import * as THREE from "three";
import { StreakBatch } from "./fx";
import { NOISE } from "./glsl";

// The sky around the system, made to look like a long exposure through a telescope: a Milky Way baked once into
// an equirectangular texture (smooth star clouds, soft filamentary dust lanes, a warm bulge around the galactic
// centre, a few faint knots of glowing hydrogen, a few far galaxies), a field of countless unresolved stars drawn
// per pixel on top of it, a black hole that bends the light of the sky behind it, and several layers of point stars.

/** Where the galactic plane, its centre and the black hole are (chosen for the overview: see Universe). */
export interface SkyFrame {
  /** normal of the galactic plane */
  bandNormal: THREE.Vector3;
  /** direction of the galactic centre */
  core: THREE.Vector3;
  blackHole: {
    dir: THREE.Vector3;
    /** tangent axes at the hole: along the disk, and across it */
    u: THREE.Vector3;
    v: THREE.Vector3;
    /** angular radius of the shadow (radians) */
    radius: number;
  };
}

const BAKE_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// The texture holds only light that is smooth at its own resolution (a texel covers several screen pixels): the
// glow of the star clouds, the dust, the gas. The grain of single stars comes later, per pixel (see SKY_FRAGMENT).
// Its alpha is the density of the star clouds, for that grain.
const BAKE_FRAGMENT = /* glsl */ `
uniform vec3 uBandN;
uniform vec3 uCore;
uniform float uMode; // 0: the colours, 1: only the density of stars (to place the point stars)
varying vec2 vUv;
${NOISE}

// A faint distant galaxy: a tilted disc with two spiral arms and a bright core (small-angle projection).
vec3 galaxy(vec3 d, vec3 c, vec3 axis, float size, float ratio, float arms, vec3 tint) {
  float cd = dot(d, c);
  if (cd < 0.99) return vec3(0.0);
  vec3 t1 = normalize(axis - c * dot(axis, c));
  vec3 t2 = cross(c, t1);
  vec2 p = vec2(dot(d, t1), dot(d, t2) / ratio) / size;
  float r = length(p);
  float a = atan(p.y, p.x);
  float spiral = 0.5 + 0.5 * cos(2.0 * a - 6.0 * log(r + 0.06));
  float disk = exp(-r * 3.4) * mix(1.0, 0.4 + 0.8 * spiral, arms);
  float core = exp(-r * r * 70.0);
  return tint * (disk * 0.035 + core * 0.12);
}

// A soft round patch around (l0, b0) in galactic coordinates.
float spot(float l, float b, float l0, float b0, float s) {
  float dl = (l - l0) / s;
  float db = (b - b0) / s;
  return exp(-dl * dl - db * db);
}

// Ridged noise: thin ridges where the noise crosses zero, the raw material of dust filaments.
float ridged(vec3 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < OCTAVES; i++) {
    float r = 1.0 - abs(snoise(p));
    s += a * r * r;
    p = p * 2.1 + vec3(3.1, -7.7, 1.3);
    a *= 0.5;
  }
  return s;
}

void main() {
  float lon = vUv.x * 6.2831853 - 3.1415927;
  float lat = (vUv.y - 0.5) * 3.1415927;
  vec3 d = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));

  // a gentle warp, so the band's edges wander and nothing lines up with the noise lattice
  vec3 warp = vec3(snoise(d * 2.3 + 1.7), snoise(d * 2.3 + 8.3), snoise(d * 2.3 + 15.1));
  vec3 dw = d + warp * 0.045;

  // galactic coordinates: b above the plane, l along it (0 at the centre)
  vec3 e1 = normalize(uCore - uBandN * dot(uCore, uBandN));
  vec3 e2 = cross(uBandN, e1);
  float b = dot(dw, uBandN);
  float l = atan(dot(dw, e2), dot(dw, e1));
  float al = abs(l);

  // the band is thick and bright around the centre, thin and faint on the far side
  float width = mix(0.15, 0.06, smoothstep(0.0, 2.3, al));
  float band = exp(-b * b / (width * width));
  float thin = exp(-b * b / (width * width * 0.22));
  float bulge = exp(-al * al / 0.1 - b * b / 0.012);
  float glow = exp(-al * al / 0.7 - b * b / 0.06);

  // star clouds on several scales
  float c1 = fbm(dw * 3.5 + 7.0);
  float c2 = fbm(dw * 11.0 + 2.0);
  float c3 = snoise(dw * 28.0 + 5.0);
  float clouds = clamp(0.5 + 0.6 * c1 + 0.32 * c2 + 0.12 * c3, 0.0, 1.25);
  clouds *= clouds;
  float starlight = band * (0.12 + clouds) + bulge * (1.3 + 0.5 * c2) + glow * 0.16;

  // dust: big dark clouds threaded with filaments, soft at their edges; a long rift a little off the centre
  // line; and faint wisps reaching out of the plane
  float dn = fbm(dw * 2.6 + 5.0);
  float fil = ridged(dw * 7.0 + 11.0 + warp * 0.6);
  float lanes = smoothstep(0.02, 0.42, dn + 0.4 * (fil - 0.45)) * thin;
  float riftLine = 0.012 + 0.02 * snoise(dw * 1.7 + 40.0);
  float rb = (b - riftLine) / (width * 0.26);
  float rift = exp(-rb * rb) * smoothstep(2.4, 0.15, al)
    * smoothstep(-0.25, 0.25, fbm(dw * 2.2 + 9.0) + 0.12) * (0.55 + 0.45 * smoothstep(0.3, 0.8, fil));
  float wisps = smoothstep(0.55, 0.85, fil) * smoothstep(-0.1, 0.35, dn) * exp(-b * b / (width * width * 3.0));
  float dust = clamp(lanes * 0.78 + rift * 0.85 + wisps * 0.35, 0.0, 0.94);
  float trans = 1.0 - dust;
  float density = clamp(starlight * trans * 0.8, 0.0, 1.0);

  if (uMode > 0.5) {
    gl_FragColor = vec4(vec3(density), 1.0);
    return;
  }

  // old yellowish stars in the bulge, younger bluish-white ones along the arms; dust reddens what shines through
  float warm = clamp(bulge * 1.5 + glow * 0.9 + smoothstep(1.4, 0.0, al) * 0.25, 0.0, 1.0);
  vec3 tint = mix(vec3(0.78, 0.86, 1.0), vec3(1.0, 0.87, 0.7), warm);
  tint *= mix(vec3(1.0), vec3(1.0, 0.84, 0.68), smoothstep(0.3, 0.9, dust));
  vec3 col = tint * starlight * 0.048 * trans;
  // (the dust is not perfectly black: a faint brownish glow of scattered light)
  col += vec3(0.05, 0.032, 0.02) * dust * band * 0.05;

  // glowing hydrogen, deep pink: a few nebulae near the galactic centre (like the Lagoon and Trifid), ragged
  // and threaded with dust, and fainter knots scattered along the band
  float shape = smoothstep(0.35, 0.85, fbm(dw * 9.0 + 21.0) * 0.5 + 0.5 + 0.3 * (fil - 0.5));
  float clump = spot(l, b, -0.16, -0.015, 0.035) + 0.8 * spot(l, b, 0.13, 0.012, 0.028)
    + 0.7 * spot(l, b, -0.42, 0.004, 0.045) + 0.6 * spot(l, b, 0.34, -0.02, 0.03);
  float knots = smoothstep(0.62, 0.9, fbm(dw * 5.0 + 21.0) * 0.5 + 0.5 + 0.25 * (fil - 0.5))
    * smoothstep(0.1, 0.45, snoise(d * 1.3 + 60.0)) * thin * 0.5;
  float em = (clump * (0.3 + shape) + knots) * (1.0 - dust * 0.65);
  col += vec3(0.95, 0.3, 0.38) * em * 0.06;
  col += vec3(1.0, 0.6, 0.62) * clump * clump * shape * (1.0 - dust * 0.8) * 0.05;
  // a little blue starlight reflected by dust, one cloud just above the centre and faint hints elsewhere
  float refl = spot(l, b, -0.3, 0.075, 0.05) * (0.4 + shape)
    + smoothstep(0.66, 0.9, fbm(dw * 4.0 + 40.0) * 0.5 + 0.5) * smoothstep(0.2, 0.5, snoise(d * 1.1 + 80.0)) * band * 0.5;
  col += vec3(0.35, 0.52, 1.0) * refl * 0.022;
  // galactic cirrus: very faint grey-brown dust lit by the whole galaxy, away from the band
  float cirrus = smoothstep(0.5, 0.9, fil) * smoothstep(0.05, 0.45, fbm(d * 1.6 + 3.0)) * (1.0 - band);
  col += vec3(0.5, 0.45, 0.42) * cirrus * 0.006;

  // far galaxies
  col += galaxy(d, normalize(vec3(-0.72, -0.42, 0.52)), vec3(0.3, 1.0, 0.2), 0.03, 0.45, 1.0, vec3(0.85, 0.85, 1.0));
  col += galaxy(d, normalize(vec3(-0.55, -0.62, 0.35)), vec3(1.0, 0.3, 0.1), 0.016, 0.8, 1.0, vec3(1.0, 0.92, 0.82));
  col += galaxy(d, normalize(vec3(-0.9, -0.15, 0.25)), vec3(0.1, 0.6, 1.0), 0.012, 0.3, 0.0, vec3(1.0, 0.88, 0.74));
  col += galaxy(d, normalize(vec3(0.6, 0.35, -0.7)), vec3(0.4, 1.0, 0.0), 0.035, 0.6, 1.0, vec3(0.85, 0.88, 1.0));
  col += galaxy(d, normalize(vec3(0.2, -0.75, -0.6)), vec3(1.0, 0.2, 0.5), 0.02, 0.35, 1.0, vec3(0.92, 0.9, 1.0));
  col += galaxy(d, normalize(vec3(-0.15, 0.7, 0.7)), vec3(0.0, 0.3, 1.0), 0.025, 0.7, 1.0, vec3(0.88, 0.9, 1.0));
  col += vec3(0.0012, 0.0016, 0.003);
  gl_FragColor = vec4(col, density);
}
`;

const SKY_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vDir = world.xyz - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const SKY_FRAGMENT = /* glsl */ `
uniform sampler2D uMap;
uniform float uIntensity;
uniform vec3 uBhDir;
uniform vec3 uBhU;
uniform vec3 uBhV;
uniform float uBhR;
uniform float uTime;
uniform float uGrain;
varying vec3 vDir;

vec3 hash33s(vec3 p) {
  p = fract(p * vec3(0.1031, 0.103, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

// Countless faint stars too small to resolve: one tiny dot per cell of two grids around the sky, only where the
// star clouds are dense. px is the angle a pixel covers: the dots are never sharper than that, so nothing sparkles.
vec3 grain(vec3 d, float density, float px) {
  float sum = 0.0;
  for (int k = 0; k < 2; k++) {
    float n = k == 0 ? 1000.0 : 430.0;
    vec3 q = d * n + float(k) * 17.3;
    vec3 c = floor(q);
    vec3 h = hash33s(c);
    vec3 h2 = hash33s(c + 41.7);
    vec3 o = q - (c + 0.25 + 0.5 * h);
    float sig = max(0.11, 0.55 * px * n);
    float flux = 0.11 / sig;
    float dot1 = exp(-0.5 * dot(o, o) / (sig * sig)) * flux * flux;
    float present = step(h2.x, density * (k == 0 ? 0.95 : 0.45) + (k == 0 ? 0.05 : 0.02));
    float mag = pow(h2.y, 5.0);
    sum += dot1 * present * (0.3 + 2.2 * mag) * (k == 0 ? 0.08 : 0.13);
  }
  return vec3(sum);
}

vec3 sky(vec3 d, float px) {
  vec2 uv = vec2(atan(d.z, d.x) / 6.2831853 + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.1415927 + 0.5);
  vec4 t = texture2D(uMap, uv);
  // (the grain takes on the colour of the clouds it sits in, half way)
  vec3 hue = t.rgb / max(max(t.r, t.g), max(t.b, 1e-5));
  return t.rgb + grain(d, t.a, px) * mix(vec3(1.0), hue, 0.5) * uGrain;
}

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

// Turbulent streaks of gas along the orbit, seamless all the way around (blended across the jump of atan at ±pi).
float streaks(float a, float rr) {
  float turn = uTime * 1.2 / pow(rr, 1.5);
  float s = 0.0;
  for (int k = 0; k < 2; k++) {
    float ak = a + (k == 0 ? 0.0 : (a < 0.0 ? 6.2831853 : -6.2831853)) + turn;
    float w = k == 0 ? 1.0 - 0.5 * smoothstep(2.4, 3.1416, abs(a)) : 0.5 * smoothstep(2.4, 3.1416, abs(a));
    float n1 = vnoise(vec2(ak * 5.0, rr * 3.0));
    float n2 = vnoise(vec2(ak * 17.0, rr * 9.0));
    float n3 = vnoise(vec2(ak * 43.0, rr * 23.0));
    s += w * (0.45 + 0.55 * n1) * (0.62 + 0.38 * n2) * (0.8 + 0.2 * n3);
  }
  return s;
}

// The colour of hot gas by relative temperature: deep orange, gold, white, bluish white.
vec3 hot(float t) {
  vec3 c = mix(vec3(1.0, 0.34, 0.07), vec3(1.0, 0.76, 0.5), smoothstep(0.3, 0.85, t));
  return mix(c, vec3(0.88, 0.93, 1.0), smoothstep(0.9, 1.7, t));
}

// The accretion disk at radius rr (in shadow radii) and angle a. vlos (-1…1): how much the gas there moves
// toward us. The Doppler effect makes the approaching side much brighter and a little bluer, the receding
// side dim and red; the gas is hotter further in.
vec3 disk(float rr, float a, float vlos) {
  // (from the innermost stable orbit, a little outside the shadow, outward)
  float body = smoothstep(1.1, 1.35, rr) * smoothstep(7.5, 2.6, rr);
  if (body <= 0.0) return vec3(0.0);
  float beta = 0.35 * sqrt(2.0 / rr);
  float g = 1.0 / (1.0 - beta * vlos);
  float t = pow(2.0 / rr, 0.75) * g * 0.85;
  return hot(t) * body * streaks(a, rr) * (4.0 / (rr * rr)) * g * g * g * 0.6;
}

void main() {
  vec3 d = normalize(vDir);
  // (the angle one pixel covers, taken here, outside any branch)
  float px = length(fwidth(d));
  vec3 col;
  if (uBhR > 0.0 && dot(d, uBhDir) > cos(uBhR * 15.0)) {
    // in the tangent plane at the hole, in shadow radii: x along the disk, y across
    vec2 p = vec2(dot(d, uBhU), dot(d, uBhV)) / uBhR;
    float r = length(p);
    // light from behind bends around the hole (point lens; inside the Einstein ring the sky shows mirrored)
    const float E = 2.4;
    float rs = r - E * E / max(r, 0.05);
    vec2 sp = p / max(r, 1e-4) * rs;
    vec3 sd = normalize(uBhDir + (uBhU * sp.x + uBhV * sp.y) * uBhR);
    float lens = smoothstep(15.0, 9.0, r);
    col = lens < 1.0 ? sky(d, px) : vec3(0.0);
    col = mix(col, sky(sd, px * (1.0 + 2.0 * smoothstep(4.0, 1.0, r))), lens) * (1.0 + 0.2 * lens * smoothstep(4.0, 1.3, r));
    // the shadow: nothing comes back from inside
    float shadow = 1.0 - smoothstep(0.97, 1.02, r);
    col *= 1.0 - shadow;
    // which side moves toward us (the left): brighter there, also in the rings
    float side = -p.x / max(r, 1e-3);
    float beam = 1.0 + 0.6 * side;
    beam *= beam * beam;
    // the photon ring: light that went once around the hole; thinner than a pixel, so drawn at least a pixel
    // wide with the same total light (no white outline)
    float rw = max(0.02, 0.8 * px / uBhR);
    col += vec3(1.0, 0.86, 0.7) * exp(-(r - 1.045) * (r - 1.045) / (rw * rw)) * 0.6 * (0.02 / rw) * beam;
    col += vec3(1.0, 0.72, 0.48) * exp(-(r - 1.07) * (r - 1.07) * 100.0) * 0.06 * beam;
    // the far side of the disk, bent up over the top of the shadow (and, thinner and fainter, under it)
    float outer = p.y > 0.0 ? 2.1 : 1.4;
    if (r > 1.06 && r < outer) {
      float rr = mix(1.3, 7.0, (r - 1.1) / (outer - 1.1));
      float fade = smoothstep(1.06, 1.14, r) * smoothstep(outer, outer - 0.4, r);
      col += disk(rr, atan(p.y, p.x), side) * fade * (p.y > 0.0 ? 1.0 : 0.4);
    }
    // the near side, seen almost edge on: it passes in front of the shadow; the far half hides behind it
    vec2 q = vec2(p.x, p.y / 0.11);
    float rq = length(q);
    float hidden = step(0.0, q.y) * shadow;
    col += disk(rq, atan(q.y, q.x), -q.x / max(rq, 1e-3)) * (1.0 - hidden);
    // a faint glow around it all (on small devices there is no bloom pass to add one)
    col += vec3(1.0, 0.72, 0.48) * exp(-r * 0.9) * 0.025;
  } else {
    col = sky(d, px);
  }
  gl_FragColor = vec4(col * uIntensity, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function bakeMaterial(octaves: number, frame: SkyFrame, mode: number) {
  return new THREE.ShaderMaterial({
    vertexShader: BAKE_VERTEX,
    fragmentShader: BAKE_FRAGMENT,
    defines: { OCTAVES: octaves },
    uniforms: {
      uBandN: { value: frame.bandNormal },
      uCore: { value: frame.core },
      uMode: { value: mode },
    },
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
  });
}

function renderQuad(renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget) {
  const scene = new THREE.Scene();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  scene.add(quad);
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.render(scene, new THREE.Camera());
  renderer.setRenderTarget(prev);
  quad.geometry.dispose();
  material.dispose();
}

export function bakeNebula(renderer: THREE.WebGLRenderer, width: number, octaves: number, frame: SkyFrame) {
  const target = new THREE.WebGLRenderTarget(width, width / 2, {
    type: THREE.HalfFloatType,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
  });
  renderQuad(renderer, bakeMaterial(octaves, frame, 0), target);
  return target;
}

/** How densely stars crowd at a direction (0…1): the band's star clouds, without its dust lanes. */
export type StarDensity = (dir: THREE.Vector3) => number;

/** A small map of the same Milky Way, read back once, to place the point stars in its clouds and not in its dust. */
export function bakeDensity(renderer: THREE.WebGLRenderer, octaves: number, frame: SkyFrame): StarDensity {
  const W = 512;
  const H = 256;
  const target = new THREE.WebGLRenderTarget(W, H, { type: THREE.UnsignedByteType, depthBuffer: false, generateMipmaps: false });
  renderQuad(renderer, bakeMaterial(Math.min(octaves, 4), frame, 1), target);
  const pixels = new Uint8Array(W * H * 4);
  renderer.readRenderTargetPixels(target, 0, 0, W, H, pixels);
  target.dispose();
  return (d) => {
    const u = Math.atan2(d.z, d.x) / (Math.PI * 2) + 0.5;
    const v = Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)) / Math.PI + 0.5;
    const x = Math.min(W - 1, Math.max(0, Math.floor(u * W)));
    const y = Math.min(H - 1, Math.max(0, Math.floor(v * H)));
    return pixels[(y * W + x) * 4] / 255;
  };
}

export function createSky(texture: THREE.Texture, frame: SkyFrame) {
  const bh = frame.blackHole;
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(1, 64, 32),
    new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      uniforms: {
        uMap: { value: texture },
        uIntensity: { value: 1 },
        uBhDir: { value: bh.dir },
        uBhU: { value: bh.u },
        uBhV: { value: bh.v },
        uBhR: { value: bh.radius },
        uTime: { value: 0 },
        /** strength of the unresolved star grain (0 turns it off) */
        uGrain: { value: 1 },
      },
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
    }),
  );
  mesh.scale.setScalar(4000);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return mesh;
}

// ---------- Stars ----------

// Every star is drawn like in a telescope photo: a tight point spread (never under ~0.6 px, so faint stars do not
// flicker), brightness growing with the size; only the brightest few get a soft halo and four thin diffraction
// spikes.
const STAR_VERTEX = /* glsl */ `
attribute float aSize;
attribute vec3 aColor;
attribute float aPhase;
attribute float aHide;
uniform float uTime;
uniform float uPixelRatio;
uniform float uTwinkle;
uniform float uAttenuate;
uniform float uBoost;
uniform vec3 uBhDir;
uniform float uBhR;
varying vec3 vColor;
varying float vSigma;
varying float vSpike;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float s1 = sin(uTime * (0.6 + aPhase * 2.2) + aPhase * 40.0);
  float s2 = sin(uTime * (1.7 + aPhase * 3.1) + aPhase * 13.0);
  float tw = 1.0 - uTwinkle * 0.3 * (0.5 + 0.5 * s1 * s2);
  float size = aSize * uPixelRatio;
  if (uAttenuate > 0.0) size *= clamp(uAttenuate / -mv.z, 0.2, 3.0);
  float big = uAttenuate > 0.0 ? 0.0 : smoothstep(3.3, 5.2, aSize);
  float sigma = max(size * 0.28, 0.62 * uPixelRatio);
  float sprite = max(sigma * 6.5, 3.0 * uPixelRatio);
  // (room for the halo and the spikes)
  sprite = mix(sprite, max(sprite, size * 9.0), step(0.001, big));
  gl_PointSize = sprite;
  vSigma = sigma / sprite;
  vSpike = big;
  // a slight colour flicker (scintillation)
  vec3 sc = vec3(1.0 + 0.05 * s2 * uTwinkle, 1.0, 1.0 - 0.05 * s2 * uTwinkle);
  // (brightness rises steeply with the size: most stars are barely there, a few blaze)
  float peak = uAttenuate > 0.0 ? 0.45 + aSize * 0.42 : min(0.03 + 0.12 * aSize * aSize * aSize, 4.0);
  // (1 where a star of a stargazer took its place, see clearStarsAround)
  vColor = aColor * sc * tw * uBoost * peak * (1.0 - aHide);
  // far stars behind the black hole are swallowed by its shadow
  if (uAttenuate <= 0.0 && uBhR > 0.0) {
    vec3 dir = normalize((modelMatrix * vec4(position, 1.0)).xyz - cameraPosition);
    float ang = acos(clamp(dot(dir, uBhDir), -1.0, 1.0));
    vColor *= smoothstep(uBhR * 0.95, uBhR * 1.25, ang);
  }
}
`;

const STAR_FRAGMENT = /* glsl */ `
varying vec3 vColor;
varying float vSigma;
varying float vSpike;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r2 = dot(c, c);
  float s2 = vSigma * vSigma;
  float light = exp(-0.5 * r2 / s2);
  if (vSpike > 0.0) {
    // the wide soft wings of a bright star's light
    float m = 1.0 / (1.0 + r2 / (s2 * 6.0));
    light += vSpike * 0.035 * m * sqrt(m);
    // four thin diffraction spikes, a little turned
    vec2 k = abs(vec2(0.966 * c.x - 0.259 * c.y, 0.259 * c.x + 0.966 * c.y));
    float iw = 1.0 / (vSigma * 0.42);
    float il = 1.0 / (0.48 * (0.55 + 0.45 * vSpike));
    float fx = clamp(1.0 - k.x * il, 0.0, 1.0);
    float fy = clamp(1.0 - k.y * il, 0.0, 1.0);
    float ay = k.y * iw;
    float ax = k.x * iw;
    light += (exp(-0.5 * ay * ay) * fx * fx * fx + exp(-0.5 * ax * ax) * fy * fy * fy) * 0.3 * vSpike;
  }
  light *= smoothstep(0.25, 0.16, r2);
  gl_FragColor = vec4(vColor * light, 1.0);
  #include <colorspace_fragment>
}
`;

// Star colours by temperature, from hot blue-white (O/B) over white (A), yellowish white (F/G) and orange (K) to
// red (M), muted like in a photograph; most stars are close to white.
const STAR_COLORS: [string, number][] = [
  ["#aec4ff", 0.05],
  ["#c8d6ff", 0.13],
  ["#e8eeff", 0.22],
  ["#fbf9ff", 0.2],
  ["#fff4e4", 0.18],
  ["#ffe2c2", 0.13],
  ["#ffc8a0", 0.09],
];
const WHITE = new THREE.Color(1, 1, 1);

function starColor(rand: number) {
  let acc = 0;
  for (let i = 0; i < STAR_COLORS.length; i++) {
    const w = STAR_COLORS[i][1];
    if (rand <= acc + w || i === STAR_COLORS.length - 1) {
      // (blended toward the next class, so the colours run smoothly)
      const f = Math.min(1, Math.max(0, (rand - acc) / w));
      const next = STAR_COLORS[Math.min(i + 1, STAR_COLORS.length - 1)][0];
      return new THREE.Color(STAR_COLORS[i][0]).lerp(new THREE.Color(next), f * 0.5).lerp(WHITE, 0.1);
    }
    acc += w;
  }
  return WHITE.clone();
}

export interface StarLayer {
  points: THREE.Points;
  material: THREE.ShaderMaterial;
}

interface StarOptions {
  seed?: number;
  /** near dust: a flat disc inside the system instead of a far shell */
  near?: boolean;
  /** the first `bright` stars are large and glaring */
  bright?: number;
  /** the galactic plane: a share of the far stars gathers along it */
  band?: THREE.Vector3;
  /** star clouds of the Milky Way: every star is placed by this density (small, faint, many) */
  density?: StarDensity;
  blackHole?: SkyFrame["blackHole"];
}

export function createStars(count: number, opts: StarOptions = {}): StarLayer {
  let s = opts.seed ?? 1;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const phases = new Float32Array(count);
  const bandN = (opts.band ?? new THREE.Vector3(0, 1, 0)).clone().normalize();
  const tmp = new THREE.Vector3();
  const helper = Math.abs(bandN.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
  const u = helper.cross(bandN).normalize();
  const v = bandN.clone().cross(u).normalize();
  const randomDir = () => {
    const z = rand() * 2 - 1;
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(1 - z * z);
    return tmp.set(r * Math.cos(a), z, r * Math.sin(a));
  };

  let placed = 0;
  let tries = 0;
  while (placed < count) {
    const i = placed;
    if (opts.near) {
      // A flat disc of faint dust around the system, for depth while the camera moves.
      const r = 90 + Math.pow(rand(), 0.7) * 420;
      const a = rand() * Math.PI * 2;
      tmp.set(Math.cos(a) * r, (rand() - 0.5) * 80 * (0.3 + rand()), Math.sin(a) * r);
    } else if (opts.density) {
      // (rejection sampling: tried in random directions, kept as often as the clouds are dense there)
      randomDir();
      if (rand() > opts.density(tmp) && ++tries < count * 400) continue;
      tmp.multiplyScalar(1400 + rand() * 600);
    } else if (opts.band && rand() < 0.3) {
      const a = rand() * Math.PI * 2;
      const spread = (rand() + rand() + rand() - 1.5) * (rand() < 0.5 ? 0.08 : 0.18);
      tmp.copy(u).multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a)).addScaledVector(bandN, spread).normalize();
      tmp.multiplyScalar(1400 + rand() * 600);
    } else {
      randomDir().multiplyScalar(1400 + rand() * 600);
    }
    positions.set([tmp.x, tmp.y, tmp.z], i * 3);
    const c = starColor(rand());
    colors.set([c.r, c.g, c.b], i * 3);
    const bright = !opts.near && !opts.density && i < (opts.bright ?? 0);
    // (many faint stars, few bright ones: roughly the steep count of stars by magnitude)
    sizes[i] = opts.near
      ? 1.2 + rand() * 2.2
      : opts.density
        ? 0.42 + Math.pow(rand(), 7) * 1.1
        : bright
          ? 2.6 + Math.pow(rand(), 2) * 3.4
          : 0.5 + Math.pow(rand(), 9) * 2.6;
    phases[i] = rand();
    placed++;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute("aHide", new THREE.BufferAttribute(new Float32Array(count), 1));

  const bh = opts.blackHole;
  const material = new THREE.ShaderMaterial({
    vertexShader: STAR_VERTEX,
    fragmentShader: STAR_FRAGMENT,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uTwinkle: { value: opts.near || opts.density ? 0 : 1 },
      uAttenuate: { value: opts.near ? 160 : 0 },
      uBoost: { value: opts.near ? 0.32 : opts.density ? 0.62 : 1 },
      uBhDir: { value: bh ? bh.dir : new THREE.Vector3(0, 1, 0) },
      uBhR: { value: bh ? bh.radius : 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = -5;
  return { points, material };
}

/**
 * The plain stars of a layer give way where a star of a stargazer shines: within `angles[i]` (radians) of
 * `dirs[i]` they fade out, so the sky does not fill up the more stars there are.
 */
export function clearStarsAround(layer: StarLayer, dirs: THREE.Vector3[], angles: number[]) {
  const attr = layer.points.geometry.getAttribute("aHide") as THREE.BufferAttribute;
  const pos = layer.points.geometry.getAttribute("position");
  const hide = attr.array as Float32Array;
  const cos = angles.map((a) => Math.cos(a));
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).normalize();
    let h = 0;
    for (let k = 0; k < dirs.length && h < 1; k++) {
      const c = p.dot(dirs[k]);
      if (c < cos[k]) continue;
      const ang = Math.acos(Math.min(1, c));
      h = Math.max(h, 1 - THREE.MathUtils.smoothstep(ang, angles[k] * 0.7, angles[k]));
    }
    hide[i] = h;
  }
  attr.needsUpdate = true;
}

// ---------- Shooting stars: now and then a thin streak across the part of the sky in view ----------

interface Meteor {
  head: THREE.Vector3;
  dir: THREE.Vector3;
  t: number;
  duration: number;
  speed: number;
  length: number;
  brightness: number;
}

const METEOR_COLOR = new THREE.Color(1.6, 1.75, 2.1);

export class ShootingStars {
  readonly group = new THREE.Group();
  private batch = new StreakBatch(4, { core: 0.6, minPx: 1.3 });
  private meteors: Meteor[] = [];
  private wait = 2.5;
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();

  constructor() {
    this.batch.mesh.renderOrder = -4;
    this.group.add(this.batch.mesh);
  }

  /** `active` false lets the running ones finish but starts no new ones. */
  update(dt: number, camera: THREE.PerspectiveCamera, active: boolean) {
    // (like the far stars, the streaks sit on a shell around the camera)
    this.group.position.copy(camera.position);
    this.wait -= dt;
    if (active && this.wait <= 0 && this.meteors.length < 2) {
      this.wait = 3 + Math.random() * 7;
      this.spawn(camera);
    }
    this.batch.begin();
    this.meteors = this.meteors.filter((m) => {
      m.t += dt;
      if (m.t >= m.duration) return false;
      const k = m.t / m.duration;
      const head = this.tmp.copy(m.head).addScaledVector(m.dir, m.speed * m.t);
      const tail = this.tmp2.copy(head).addScaledVector(m.dir, -m.length * Math.min(1, k * 3));
      const alpha = Math.sin(Math.PI * k) * m.brightness;
      this.batch.push(head.x, head.y, head.z, tail.x, tail.y, tail.z, METEOR_COLOR, alpha, 2.2, 0.6, 0);
      return true;
    });
    this.batch.finish();
  }

  private spawn(camera: THREE.PerspectiveCamera) {
    // A random point in the upper part of the view, on the star shell.
    const ndc = this.tmp.set(Math.random() * 1.6 - 0.8, Math.random() * 1.1 - 0.3, 0.5).unproject(camera);
    const toward = ndc.sub(camera.position).normalize();
    const head = toward.clone().multiplyScalar(1500);
    // Mostly downward and sideways on screen.
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
    const right = this.tmp2.set(1, 0, 0).applyQuaternion(camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    const dir = right.multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a));
    dir.addScaledVector(toward, -dir.dot(toward)).normalize();
    this.meteors.push({
      head,
      dir: dir.clone(),
      t: 0,
      duration: 0.55 + Math.random() * 0.6,
      speed: 650 + Math.random() * 500,
      length: 140 + Math.random() * 160,
      brightness: 0.6 + Math.random() * 0.6,
    });
  }
}
