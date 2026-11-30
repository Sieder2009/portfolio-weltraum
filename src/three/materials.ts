import * as THREE from "three";
import { NOISE, SURFACE_VERTEX } from "./glsl";

// One surface shader source for every planet and moon. The look is picked at compile time by the SURFACE_KIND
// define, so each kind gets its own small program (all moons share one; three.js caches programs by source and
// defines). uKind is still set for code that reads it.
export const KIND = {
  terran: 0,
  crystal: 1,
  lava: 2,
  gas: 3,
  voxel: 4,
  circuit: 5,
  ringed: 6,
  aurora: 7,
  moon: 8,
} as const;

export type SurfaceKind = keyof typeof KIND;

// Helpers shared by the surface, cloud and ring shaders (they need NOISE before them).
const HELPERS = /* glsl */ `
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 desat(vec3 c, float s) { return mix(vec3(luma(c)), c, s); }

// Rotates p around the unit axis c, more the closer it is to c: the spiral of a storm.
vec3 swirl(vec3 p, vec3 c, float radius, float strength) {
  float a = strength * smoothstep(radius, 0.0, distance(p, c));
  return p * cos(a) + cross(c, p) * sin(a) + c * dot(c, p) * (1.0 - cos(a));
}

// Ridged multifractal: sharp crests, for mountain chains and ice ridges.
float ridged(vec3 p) {
  float s = 0.0;
  float a = 0.5;
  float prev = 1.0;
  for (int i = 0; i < 4; i++) {
    float n = 1.0 - abs(snoise(p));
    n *= n;
    s += a * n * prev;
    prev = n;
    p = p * 2.13 + vec3(3.1, -1.7, 5.3);
    a *= 0.5;
  }
  return s;
}

// Optical depth across a Saturn-like ring system (0 inner edge, 1 outer edge): a faint C ring, the dense B ring,
// the Cassini division, the A ring with the Encke and Keeler gaps, and a thin F ring outside. aa is the width of
// a pixel in r, so ringlets finer than a pixel fade to their average instead of flickering.
float ringTau(float r, float aa) {
  if (r < 0.0 || r > 1.0) return 0.0;
  float e = 0.004 + aa;
  float tau = 0.06 + 0.1 * smoothstep(0.02, 0.17, r);                  // C ring
  tau = mix(tau, 1.0 + 0.9 * smoothstep(0.2, 0.45, r), smoothstep(0.17 - e, 0.17 + e, r)); // B ring
  tau = mix(tau, 0.025, smoothstep(0.555 - e, 0.555 + e, r));           // Cassini division
  tau += 0.12 * exp(-pow((r - 0.58) / 0.004, 2.0));                    // a ringlet inside the division
  tau = mix(tau, 0.55 - 0.15 * smoothstep(0.62, 0.88, r), smoothstep(0.6 - e, 0.6 + e, r)); // A ring
  tau *= 1.0 - 0.95 * smoothstep(0.0045 + aa, 0.0015, abs(r - 0.835)); // Encke gap
  tau *= 1.0 - 0.9 * smoothstep(0.0025 + aa, 0.0008, abs(r - 0.868));  // Keeler gap
  tau *= smoothstep(0.88 + e, 0.88 - e, r);                            // outer edge of the A ring
  tau += 0.35 * exp(-pow((r - 0.955) / (0.0035 + aa), 2.0));           // F ring
  tau *= smoothstep(0.0, 0.015, r);
  // ringlets on several scales; the finest only where they are bigger than a pixel
  float m = 0.0;
  m += 0.34 * snoise(vec3(r * 47.0, 1.7, 3.1));
  m += 0.26 * snoise(vec3(r * 131.0, 4.2, 1.0)) * (1.0 - smoothstep(0.1, 0.5, aa * 131.0));
  m += 0.2 * snoise(vec3(r * 353.0, 2.5, 7.7)) * (1.0 - smoothstep(0.1, 0.5, aa * 353.0));
  m += 0.16 * snoise(vec3(r * 911.0, 8.1, 0.4)) * (1.0 - smoothstep(0.1, 0.5, aa * 911.0));
  m += 0.12 * snoise(vec3(r * 2300.0, 5.3, 6.6)) * (1.0 - smoothstep(0.1, 0.5, aa * 2300.0));
  return tau * max(1.0 + m, 0.08);
}
`;

const PLANET_FRAGMENT = /* glsl */ `
uniform mat4 modelMatrix;
uniform float uTime;
uniform int uKind;
uniform vec3 uSunPos;
uniform vec3 uC0;
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;
uniform vec3 uC4;
uniform vec3 uAtmo;
uniform float uHaze;
uniform float uSeed;
uniform float uHover;
uniform float uSpin;
uniform float uCloudShadow;
uniform vec3 uCenter;
uniform vec3 uRingNormal;
uniform vec3 uRingInfo;

varying vec3 vObj;
varying vec3 vNormalW;
varying vec3 vWorld;

${NOISE}
${HELPERS}

// Bump mapping from screen-space derivatives of a height value (surface gradient method). Only used for fine grain.
vec3 perturb(vec3 N, float h, float k) {
  vec3 dpx = dFdx(vWorld);
  vec3 dpy = dFdy(vWorld);
  float dhx = dFdx(h);
  float dhy = dFdy(h);
  vec3 r1 = cross(dpy, N);
  vec3 r2 = cross(N, dpx);
  float det = dot(dpx, r1);
  vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
  return normalize(abs(det) * N - k * grad);
}

#if SURFACE_KIND == 7 || SURFACE_KIND == 8
// One layer of impact craters with an analytic slope (no derivative steps): bowl, raised rim and an ejecta
// blanket. Adds to the height, the object-space slope and a "fresh crater" brightness.
void craters(vec3 p, float scale, float density, float amount, inout float h, inout vec3 grad, inout float fresh) {
  vec3 x = p * scale + uSeed * 3.7;
  vec3 i = floor(x);
  vec3 f = fract(x);
  float best = 8.0;
  vec3 bestR = vec3(1.0);
  float id = 0.0;
  for (int z = -1; z <= 1; z++)
  for (int y = -1; y <= 1; y++)
  for (int xx = -1; xx <= 1; xx++) {
    vec3 b = vec3(float(xx), float(y), float(z));
    vec3 r = b + hash33(i + b) - f;
    float d = dot(r, r);
    if (d < best) { best = d; bestR = r; id = hash13(i + b + 0.5); }
  }
  float on = step(1.0 - density, fract(id * 7.13));
  float d = sqrt(best);
  float rad = mix(0.12, 0.45, id * id);
  float u = d / rad;
  float hh;
  float dh;
  if (u < 1.0) {
    // flat-ish floor in bigger craters, parabolic bowl in small ones
    float fl = mix(0.0, 0.45, smoothstep(0.25, 0.45, rad));
    float uu = max(u - fl, 0.0) / (1.0 - fl);
    hh = uu * uu - 1.0 + 0.25;
    dh = 2.0 * uu / (1.0 - fl);
  } else {
    float k = exp(-(u - 1.0) * 3.5);
    hh = 0.25 * k;
    dh = -0.875 * k;
  }
  h += on * amount * hh;
  // the gradient of d with respect to p points away from the feature point
  vec3 dir = -bestR / max(d, 1e-4);
  grad += on * amount * dh * dir;
  fresh += on * step(0.86, fract(id * 3.31)) * exp(-max(u - 1.0, 0.0) * 2.2) * smoothstep(0.0, 0.6, u);
}

vec3 bumpObj(vec3 p, vec3 grad) {
  vec3 g = grad - p * dot(grad, p);
  return normalize(mat3(modelMatrix) * normalize(p - g));
}

#endif

#if SURFACE_KIND == 4
// Terrace level of a block on the voxel world.
float blockLevel(vec3 cell, float res) {
  float h = fbm3(normalize((cell + 0.5) / res) * 1.7 + uSeed) + 0.1;
  return max(floor(h * 7.0), -1.0);
}

#endif

#if SURFACE_KIND == 0
// Clouds without the fine detail (cyclones on the shared field): enough for the shadow they cast.
float cloudBase(vec3 q, float t, float seed) {
  vec3 r = rotY(q, t);
  r = swirl(r, normalize(vec3(0.55, 0.42, 0.72)), 0.32, 3.4);
  r = swirl(r, normalize(vec3(-0.66, -0.48, 0.58)), 0.26, -2.8);
  return cloudDensity(r, 0.0, seed, 0.0);
}


#endif

#if SURFACE_KIND == 3
// Gas giant in the style of Juno and Cassini pictures: banded zones and belts sheared by zonal jets,
// turbulent filaments at the band edges, a great oval storm, a chain of white ovals, chaotic polar regions.
vec3 jovian(vec3 p) {
  float t = uTime * 0.004;
  vec3 s1 = normalize(vec3(0.62, -0.36, 0.7));
  vec3 s2 = normalize(vec3(-0.5, 0.42, -0.75));
  vec3 q = swirl(p, s1, 0.27, 3.4);
  q = swirl(q, s2, 0.17, -3.0);
  vec3 o1 = vec3(0.79 * cos(2.2), -0.6, 0.79 * sin(2.2));
  vec3 o2 = vec3(0.79 * cos(2.75), -0.6, 0.79 * sin(2.75));
  vec3 o3 = vec3(0.79 * cos(3.3), -0.6, 0.79 * sin(3.3));
  q = swirl(q, o1, 0.075, 3.0);
  q = swirl(q, o2, 0.06, 3.0);
  q = swirl(q, o3, 0.07, 3.0);
  float lat = q.y;
  // zonal jets: neighbouring bands turn at different speeds, which shears every feature east-west
  float jets = sin(lat * 26.0 + uSeed) * 0.22 + sin(lat * 57.0 + 1.3) * 0.07;
  vec3 z = rotY(q, jets + t * (1.0 + jets * 0.8));
  vec3 a = vec3(z.x * 2.6, z.y * 11.0, z.z * 2.6) + uSeed;
  float w1 = fbm(a);
  float w2 = fbm(a * 1.9 + vec3(w1 * 1.6, 0.0, -w1 * 1.6) + 7.3);
  // filaments: fine stretched streaks, warped by the larger eddies
  float fil = fbm(vec3(z.x * 9.0, z.y * 46.0, z.z * 9.0) + vec3(w2 * 2.2, w1, -w2 * 2.2) + 3.1);
  float calm = 0.5 + 0.5 * snoise(vec3(0.0, lat * 9.0, uSeed + 2.0));
  float b0 = snoise(vec3(lat * 6.0, uSeed, 0.3));
  float edgeT = 1.0 - smoothstep(0.0, 0.45, abs(b0));
  float y = lat + (w1 * 0.045 + w2 * 0.03) * (0.25 + 0.5 * calm + edgeT) + fil * 0.006;
  float b = snoise(vec3(y * 6.0, uSeed, 0.3)) * 0.55 + snoise(vec3(y * 14.0, uSeed + 3.1, 1.7)) * 0.3 + snoise(vec3(y * 31.0, uSeed + 7.0, 2.0)) * 0.15;
  b += 0.35 * smoothstep(0.12, 0.0, abs(lat + 0.02)); // bright equatorial zone
  float zone = smoothstep(-0.55, 0.55, b);
  vec3 belt = mix(uC0, uC4, 0.5 + 0.5 * snoise(vec3(y * 40.0, 1.0, uSeed)));
  belt = mix(belt, uC1 * 0.8, 0.6);
  vec3 zoneC = mix(uC1, uC2, 0.25 + 0.5 * smoothstep(-0.4, 0.7, snoise(vec3(y * 23.0, 5.0, uSeed))));
  zoneC = mix(zoneC, vec3(0.78, 0.72, 0.66), 0.25);
  vec3 c = mix(belt, zoneC, zone);
  // festoons: dark plumes pulled from the belts into the bright equatorial zone
  float fest = smoothstep(0.35, 0.8, w2 + 0.4 * fil) * smoothstep(0.16, 0.06, abs(lat - 0.07));
  c = mix(c, belt * 0.8, fest * 0.6);
  // polar regions: no bands, a mottled field of cyclones in muted grey-blue
  float pole = smoothstep(0.6, 0.86, abs(lat) + 0.05 * w1);
  vec3 pq = swirl(p, vec3(0.0, p.y < 0.0 ? -1.0 : 1.0, 0.0), 0.5, 2.0);
  float mott = fbm(pq * 7.0 + w1 * 1.5 + uSeed);
  vec3 polar = mix(desat(uC0, 0.4) * 1.3, desat(uC1, 0.4) * 0.9, 0.5 + 0.6 * mott);
  c = mix(c, polar, pole);
  // texture of eddies and filaments everywhere
  c *= 0.84 + 0.14 * w2 + 0.22 * fil;
  // the great storm: an oval with spiralling internal structure and a pale collar
  vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), s1));
  vec3 north = cross(s1, east);
  vec2 lp = vec2(dot(p - s1, east), dot(p - s1, north)) / vec2(0.2, 0.115);
  float e = length(lp);
  vec3 spot = mix(uC3 * 0.8, mix(uC3, uC2, 0.35), 0.5 + 0.5 * fil + 0.3 * w2);
  c = mix(c, zoneC * 1.05, smoothstep(1.35, 1.05, e) * smoothstep(0.85, 1.05, e) * 0.75);
  c = mix(c, desat(spot, 0.75), smoothstep(1.0, 0.75, e) * 0.9);
  // the smaller storm and the white ovals
  c = mix(c, zoneC * 1.08 * (0.95 + 0.1 * fil), smoothstep(0.11, 0.07, distance(p, s2)));
  c = mix(c, belt * 0.85, smoothstep(0.14, 0.11, distance(p, s2)) * smoothstep(0.08, 0.11, distance(p, s2)) * 0.5);
  float ov = smoothstep(0.042, 0.022, distance(p, o1)) + smoothstep(0.034, 0.018, distance(p, o2)) + smoothstep(0.04, 0.02, distance(p, o3));
  c = mix(c, vec3(luma(uC2)) * 1.05 * (0.95 + 0.1 * fil), clamp(ov, 0.0, 1.0) * 0.9);
  // muted, natural colours like a true-colour composite
  return desat(c, 0.5);
}

#endif

#if SURFACE_KIND == 6
// Saturn-like world: soft, low-contrast bands under haze, fine streaks, a hexagon around the north pole.
vec3 saturnian(vec3 p) {
  float t = uTime * 0.003;
  float lat = p.y;
  vec3 z = rotY(p, sin(lat * 18.0) * 0.2 + t);
  vec3 a = vec3(z.x * 2.6, z.y * 13.0, z.z * 2.6) + uSeed;
  float w = fbm(a);
  float fil = fbm3(vec3(z.x * 7.0, z.y * 60.0, z.z * 7.0) + w * 1.5);
  float y = lat + w * 0.01 + fil * 0.003;
  float b = snoise(vec3(y * 7.0, uSeed, 0.3)) * 0.6 + snoise(vec3(y * 19.0, uSeed + 3.1, 1.7)) * 0.28 + snoise(vec3(y * 47.0, uSeed + 7.0, 2.0)) * 0.12;
  vec3 c = mix(uC0, uC1, 0.5 + 0.38 * b);
  c = mix(c, uC2, smoothstep(0.2, 0.7, snoise(vec3(y * 11.0, 2.0, uSeed))) * 0.35);
  c = mix(c, uC2, smoothstep(0.2, 0.0, abs(lat)) * 0.3);
  // high latitudes turn darker and bluer
  c = mix(c, uC3, smoothstep(0.55, 0.92, abs(lat)) * 0.65);
  // the north polar hexagon
  float ang = atan(p.z, p.x);
  float hx = cos(3.14159 / 6.0) / cos(mod(ang + 0.3, 3.14159 / 3.0) - 3.14159 / 6.0);
  float rr = length(p.xz) / hx;
  float hexBand = smoothstep(0.03, 0.0, abs(rr - 0.36)) * step(0.0, p.y);
  c = mix(c, uC3 * 0.75, hexBand * 0.5);
  c *= 0.93 + 0.06 * w + 0.07 * fil;
  return desat(c, 0.7);
}

#endif

void main() {
  vec3 p = normalize(vObj);
  vec3 Ng = normalize(vNormalW);
  vec3 N = Ng;
  vec3 L = normalize(uSunPos - vWorld);
  vec3 V = normalize(cameraPosition - vWorld);
  float ndlGeo = dot(Ng, L);

  vec3 albedo = uC0;
  vec3 emissive = vec3(0.0);
  float spec = 0.0;
  float gloss = 30.0;
  float nightOnly = 0.0;
  float groundShadow = 1.0;
  // 0 = Lambert with a soft terminator, 1 = gas (limb darkened), 2 = airless regolith (flat disc, hard terminator)
  int model = 0;
  float hazeK = 1.0;

#if SURFACE_KIND == 0
  {
    // Home world: warped continents, biomes by latitude and moisture, ridged mountains with snow, polar ice.
    vec3 wq = p * 1.3 + uSeed;
    vec3 warp = vec3(snoise(wq + 1.7), snoise(wq + 9.2), snoise(wq + 4.4));
    float fine = fbm3(p * 24.0 + uSeed * 2.0);
    float h = fbm(p * 1.8 + warp * 0.45 + uSeed) + 0.16 * snoise(p * 7.0 + uSeed) + 0.035 * fine;
    float land = smoothstep(0.0, 0.01, h);
    float lat = abs(p.y);
    // oceans: deep navy, lighter over the continental shelves, turquoise right at the coasts
    vec3 ocean = mix(uC0 * 0.4, uC1 * 0.5, smoothstep(-0.07, 0.0, h) * 0.6);
    ocean = mix(ocean, vec3(0.06, 0.3, 0.36), smoothstep(-0.03, 0.0, h) * 0.45);
    float moist = snoise(p * 2.6 + 21.0 + uSeed) + (lat - 0.32) * 1.3 + 0.3 * fbm3(p * 8.0 + 4.0);
    vec3 desert = vec3(0.47, 0.38, 0.26);
    vec3 forest = desat(uC2, 0.7) * 0.4;
    vec3 ground = mix(desert, forest, smoothstep(-0.7, -0.1, moist));
    ground = mix(ground, desert * 0.75, smoothstep(0.1, -0.4, moist) * 0.4 * (0.5 + 0.5 * fine));
    ground = mix(ground, vec3(0.3, 0.31, 0.25), smoothstep(0.55, 0.72, lat + 0.05 * fine));
    float ridge = ridged(p * 7.0 + uSeed + warp * 0.3);
    float high = smoothstep(0.22, 0.5, h);
    ground = mix(ground, desat(uC3, 0.55) * 0.7, high * 0.7);
    ground *= 1.0 - 0.35 * high * (1.0 - ridge);
    ground *= 1.0 + 0.25 * high * ridge;
    float snowLine = 0.5 - lat * 0.3;
    ground = mix(ground, uC4 * 0.85, smoothstep(snowLine, snowLine + 0.05, h + 0.1 * ridge - 0.08) * ridge);
    ground *= 0.86 + 0.28 * (0.5 + 0.5 * fbm3(p * 55.0 + uSeed));
    float ice = smoothstep(0.84, 0.9, lat + 0.06 * snoise(p * 7.0 + 3.0) + 0.02 * fine);
    albedo = mix(ocean, ground, land);
    albedo = mix(albedo, uC4 * 0.92, ice);
    // sun glint off the ocean, rougher where the wind is stronger
    spec = (1.0 - land) * (1.0 - ice) * 0.55;
    gloss = 45.0 + 35.0 * snoise(p * 5.0 + 2.0);
    if (uCloudShadow > 0.0) {
      groundShadow = 1.0 - 0.55 * cloudBase(rotY(p, uSpin), uTime * 0.012, uSeed);
    }
    float city = smoothstep(0.55, 0.9, snoise(p * 60.0 + 5.0)) * smoothstep(0.1, 0.9, snoise(p * 6.0 + 11.0) + smoothstep(0.08, 0.0, h) * 0.6);
    emissive = vec3(1.0, 0.66, 0.32) * land * (1.0 - ice) * city * 0.5;
    nightOnly = 1.0;
  }
#elif SURFACE_KIND == 1
  {
    // Crystal world: a glassy mineral crust of facets, with a faint sheen and dim glowing seams.
    // big plates broken into smaller facets; every facet tilts a little, so the sun glints off a few of them
    vec3 w = worley(p * 3.4 + uSeed);
    vec3 w2 = worley(p * 11.0 + uSeed + w.z * 3.0);
    float edge = 1.0 - smoothstep(0.0, 0.04, w.y - w.x);
    float edge2 = 1.0 - smoothstep(0.0, 0.06, w2.y - w2.x);
    vec3 hc = hash33(vec3(w.z * 17.0, w.z * 41.0, w.z * 89.0));
    vec3 hc2 = hash33(vec3(w2.z * 23.0, w2.z * 59.0, w2.z * 31.0));
    float grain = fbm3(p * 30.0 + uSeed);
    float dust = smoothstep(-0.1, 0.5, fbm3(p * 2.5 + uSeed + 4.0));
    N = normalize(Ng + (hc - 0.5) * 0.25 + (hc2 - 0.5) * 0.3);
    float facing = max(dot(N, V), 0.0);
    vec3 irid = 0.5 + 0.5 * cos(6.2831 * (vec3(0.0, 0.33, 0.67) + facing * 1.2 + hc2.x * 0.5));
    albedo = mix(uC0, uC1, 0.35 + 0.3 * hc.x + 0.15 * hc2.y);
    albedo = mix(albedo, uC2, smoothstep(0.85, 1.0, hc2.y) * 0.35);
    albedo = mix(albedo, albedo * irid * 1.3, 0.08);
    // a dull, dusty regolith settles between the crystals
    albedo = mix(albedo, desat(uC0, 0.3) * 1.4, dust * 0.45);
    albedo = desat(albedo, 0.65) * (0.85 + 0.25 * grain) * (1.0 - 0.5 * edge) * (1.0 - 0.25 * edge2);
    spec = 0.8 * (1.0 - dust * 0.7);
    gloss = 220.0;
    float pulse = 0.7 + 0.3 * sin(uTime * 1.5 + hc.z * 6.2831);
    emissive = uC3 * edge * 0.16 * pulse;
    nightOnly = 0.7;
  }
#elif SURFACE_KIND == 2
  {
    // Lava world, like Io seen up close: dark basalt plains, sulphur-stained deposits, glowing cracks and lakes.
    vec3 q = p * 2.0 + uSeed;
    float f = fbm(q + vec3(0.0, uTime * 0.012, 0.0));
    vec3 w = worley(q * 1.5 + vec3(0.0, uTime * 0.01, 0.0));
    float seam = 1.0 - smoothstep(0.0, 0.07, w.y - w.x);
    float r = 1.0 - abs(snoise(q * 2.3 + f * 1.3));
    float act = smoothstep(0.05, 0.45, fbm3(p * 1.4 + uSeed + 20.0));
    float cracks = max(pow(r, 16.0), seam * 0.7) * (0.15 + 0.85 * act);
    float lake = smoothstep(0.4, 0.62, -f) * (0.3 + 0.7 * act);
    float flow = fbm3(q * 3.0 + vec3(uTime * 0.06, 0.0, uTime * 0.03));
    float pulse = 0.88 + 0.12 * sin(uTime * 1.3 + f * 9.0);
    float grain = fbm3(p * 14.0 + uSeed);
    albedo = mix(uC0, uC1, smoothstep(-0.35, 0.45, f + 0.2 * grain)) * (0.8 + 0.3 * w.z);
    albedo = mix(albedo, vec3(0.42, 0.36, 0.26), smoothstep(0.2, 0.6, fbm3(p * 4.0 + 7.0)) * 0.35);
    albedo *= (1.0 - lake * 0.85) * (1.0 - cracks * 0.6);
    // lava at ~1100 K: orange-red, a little yellow where it's hottest
    vec3 hot = mix(uC2, uC3, 0.3 + 0.5 * flow);
    emissive = mix(uC2, hot, cracks) * cracks * 1.6 * pulse;
    emissive += hot * lake * (1.0 + 0.7 * flow) * pulse;
    N = perturb(Ng, f * 0.5 + grain * 0.08 - cracks * 0.15, 0.35);
    spec = 0.12;
    gloss = 25.0;
    nightOnly = 0.55;
  }
#elif SURFACE_KIND == 3
  {
    albedo = jovian(p);
    model = 1;
    hazeK = 0.45;
    spec = 0.02;
    gloss = 8.0;
  }
#elif SURFACE_KIND == 4
  {
    // Voxel world: the sphere sampled on a block grid, with terraces that cast and catch light.
    vec3 a = abs(p);
    vec3 cube = p / max(a.x, max(a.y, a.z));
    float res = 12.0;
    vec3 U;
    vec3 W;
    if (a.x >= a.y && a.x >= a.z) { U = vec3(0.0, 1.0, 0.0); W = vec3(0.0, 0.0, 1.0); }
    else if (a.y >= a.z) { U = vec3(1.0, 0.0, 0.0); W = vec3(0.0, 0.0, 1.0); }
    else { U = vec3(1.0, 0.0, 0.0); W = vec3(0.0, 1.0, 0.0); }
    vec3 cell = floor(cube * res);
    float lv = blockLevel(cell, res);
    float lu1 = blockLevel(cell + U, res);
    float lu0 = blockLevel(cell - U, res);
    float lw1 = blockLevel(cell + W, res);
    float lw0 = blockLevel(cell - W, res);
    vec3 fr = fract(cube * res);
    float fu = dot(fr, U);
    float fw = dot(fr, W);
    float tex = fbm3(p * 70.0 + uSeed);
    vec3 c;
    if (lv < 0.0) {
      c = uC0 * 0.55 * (0.92 + 0.08 * sin(uTime * 1.2 + (cell.x + cell.y + cell.z) * 0.9));
      spec = 0.5;
      gloss = 70.0;
    } else if (lv < 1.0) {
      c = uC1 * 0.85;
    } else if (lv < 3.0) {
      c = uC2 * 0.75;
    } else if (lv < 4.0) {
      c = uC3 * 0.85;
    } else {
      c = uC4 * 0.92;
    }
    c = desat(c, 0.8);
    c *= 0.88 + 0.2 * hash13(cell + uSeed);
    c *= 0.9 + 0.12 * hash13(floor(cube * res * 4.0)) + 0.08 * tex;
    // Edges: next to a higher block it's in shadow, next to a lower one we see the block's side.
    vec3 Uw = normalize(mat3(modelMatrix) * U);
    vec3 Ww = normalize(mat3(modelMatrix) * W);
    float e1 = smoothstep(0.8, 1.0, fu);
    float e0 = smoothstep(0.2, 0.0, fu);
    float g1 = smoothstep(0.8, 1.0, fw);
    float g0 = smoothstep(0.2, 0.0, fw);
    float shade = 1.0;
    shade -= 0.45 * (step(lv + 0.5, lu1) * e1 + step(lv + 0.5, lu0) * e0 + step(lv + 0.5, lw1) * g1 + step(lv + 0.5, lw0) * g0);
    shade += 0.5 * (step(lu1 + 0.5, lv) * e1 * dot(Uw, L) + step(lu0 + 0.5, lv) * e0 * dot(-Uw, L)
                  + step(lw1 + 0.5, lv) * g1 * dot(Ww, L) + step(lw0 + 0.5, lv) * g0 * dot(-Ww, L));
    float edge = min(min(fu, 1.0 - fu), min(fw, 1.0 - fw));
    albedo = c * clamp(shade, 0.4, 1.4) * (0.88 + 0.12 * smoothstep(0.0, 0.05, edge));
    if (uCloudShadow > 0.0) {
      groundShadow = 1.0 - 0.5 * cloudDensity(rotY(p, uSpin), uTime * 0.02, uSeed, 1.0);
    }
  }
#elif SURFACE_KIND == 5
  {
    // Circuit world, seen like a city planet: board, copper traces and chips by day; the lights glow at night.
    vec3 a = abs(p);
    vec2 uv;
    float face;
    if (a.x >= a.y && a.x >= a.z) { uv = p.yz / a.x; face = p.x > 0.0 ? 1.0 : 2.0; }
    else if (a.y >= a.z) { uv = p.xz / a.y; face = p.y > 0.0 ? 3.0 : 4.0; }
    else { uv = p.xy / a.z; face = p.z > 0.0 ? 5.0 : 6.0; }
    vec2 gv = uv * 8.0;
    vec2 id = floor(gv);
    vec2 f = fract(gv) - 0.5;
    float r = hash13(vec3(id, face) + uSeed);
    float r2 = hash13(vec3(id.yx, face * 3.1) + uSeed);
    float lw = 0.045;
    float lh = 1.0 - smoothstep(lw, lw + 0.03, abs(f.y));
    float lvv = 1.0 - smoothstep(lw, lw + 0.03, abs(f.x));
    float trace;
    if (r < 0.3) trace = lh;
    else if (r < 0.6) trace = lvv;
    else if (r < 0.8) trace = max(lh * step(0.0, f.x), lvv * step(0.0, f.y));
    else trace = max(lh * step(f.x, 0.0), lvv * step(f.y, 0.0));
    trace *= step(0.12, r2);
    float pad = (1.0 - smoothstep(0.12, 0.16, length(f))) * step(0.7, r2);
    vec2 cg = uv * 2.5;
    vec2 cf = fract(cg) - 0.5;
    float chipOn = step(0.72, hash13(vec3(floor(cg), face + 11.0) + uSeed));
    float cm = max(abs(cf.x), abs(cf.y));
    float chip = chipOn * (1.0 - smoothstep(0.26, 0.28, cm));
    float along = abs(cf.x) > abs(cf.y) ? cf.y : cf.x;
    float pins = chipOn * smoothstep(0.27, 0.29, cm) * (1.0 - smoothstep(0.33, 0.35, cm)) * step(0.5, fract(along * 14.0));
    float n = fbm3(p * 3.0 + uSeed);
    float grime = fbm3(p * 40.0 + uSeed);
    float metal = max(max(trace, pad), pins) * (1.0 - chip);
    albedo = desat(uC0, 0.7) * (0.8 + 0.3 * n + 0.12 * grime);
    albedo = mix(albedo, desat(uC1, 0.8) * (0.85 + 0.2 * grime), metal);
    albedo = mix(albedo, uC2 * (0.9 + 0.15 * grime), chip);
    float pulse = pow(0.5 + 0.5 * sin((gv.x + gv.y) * 0.7 - uTime * 2.2 + r * 6.2831), 12.0);
    float led = pad * step(0.86, r2) * step(0.5, fract(uTime * (0.4 + r) + r * 7.0));
    emissive = uC3 * (trace * (0.1 + 0.9 * pulse) + pad * 0.3) * (1.0 - chip);
    emissive += uC4 * led * 1.6;
    emissive += uC3 * chipOn * smoothstep(0.235, 0.255, cm) * (1.0 - smoothstep(0.27, 0.285, cm)) * 0.3;
    nightOnly = 0.75;
    spec = 0.6 * metal + 0.4 * chip;
    gloss = 70.0;
  }
#elif SURFACE_KIND == 6
  {
    albedo = saturnian(p);
    model = 1;
    hazeK = 0.5;
    spec = 0.02;
    gloss = 8.0;
  }
#elif SURFACE_KIND == 7
  {
    // Ice world, like Europa: bright water ice crossed by long ridges and lineae, mottled chaos terrain.
    float n = fbm(p * 2.6 + uSeed);
    // lineae: long arcs along great circles that wander a little and fade in and out, crossing each other
    float lines = 0.0;
    for (int i = 0; i < 9; i++) {
      vec3 hn = normalize(hash33(vec3(float(i) * 7.3, uSeed, 3.1)) - 0.5);
      float wob = 0.025 * snoise(p * 3.0 + float(i) * 5.1);
      float dl = abs(dot(p, hn) + wob);
      float lw = 0.005 + 0.011 * hash13(vec3(float(i), uSeed, 9.0));
      float dbl = smoothstep(lw * 2.5, lw * 0.5, dl) * (0.55 + 0.45 * smoothstep(lw * 0.2, lw, dl));
      lines = max(lines, dbl * smoothstep(-0.3, 0.25, snoise(p * 1.7 + float(i) * 3.3)));
    }
    float chaos = smoothstep(0.25, 0.55, fbm3(p * 4.0 + 13.0 + uSeed));
    float grain = fbm3(p * 34.0 + uSeed);
    albedo = mix(uC0, uC1, smoothstep(-0.3, 0.5, n));
    albedo = mix(albedo, desat(mix(uC1, uC2, 0.4), 0.5) * vec3(1.05, 0.98, 0.92) * (0.8 + 0.4 * grain), chaos * 0.55);
    albedo = mix(albedo, mix(uC2, vec3(0.45, 0.3, 0.22), 0.55), lines * 0.75);
    albedo *= 0.93 + 0.12 * grain;
    float h = 0.0;
    vec3 grad = vec3(0.0);
    float fresh = 0.0;
    craters(p, 9.0, 0.25, 0.06, h, grad, fresh);
    N = bumpObj(p, grad);
    albedo *= 1.0 + fresh * 0.25;
    spec = 0.35;
    gloss = 60.0;
  }
#else
  {
    // Moon: dusty regolith with dark maria, craters on several scales and bright fresh ejecta.
    float n = fbm(p * 2.2 + uSeed);
    float maria = smoothstep(0.05, 0.3, n);
    float h = 0.0;
    vec3 grad = vec3(0.0);
    float fresh = 0.0;
    craters(p, 3.0, 0.6, 0.35, h, grad, fresh);
    craters(p, 7.5, 0.75, 0.22, h, grad, fresh);
    float grain = fbm3(p * 40.0 + uSeed);
    albedo = mix(uC1, uC0, maria * 0.75);
    albedo *= 0.88 + 0.12 * grain + 0.1 * h * (1.0 - maria);
    albedo = mix(albedo, uC1 * 1.25, clamp(fresh, 0.0, 1.0) * 0.5);
    albedo = desat(albedo, 0.7);
    N = bumpObj(p, grad * 1.6);
    N = perturb(N, grain * 0.05, 0.2);
    model = 2;
    spec = 0.0;
  }
#endif

  // Diffuse light.
  float ndl = dot(N, L);
  float nv = max(dot(Ng, V), 0.0);
  float diffuse;
  if (model == 1) {
    // Minnaert: gas giants darken towards the limb
    diffuse = pow(max(ndl, 0.0), 1.12) * pow(max(nv, 0.02), 0.12) * smoothstep(-0.06, 0.1, ndlGeo);
  } else if (model == 2) {
    // Lommel-Seeliger mixed with Lambert: an airless body looks evenly bright up to a sharp terminator
    float mu0 = max(ndl, 0.0);
    float mu = max(dot(N, V), 0.0);
    diffuse = mix(mu0, 2.0 * mu0 / (mu0 + mu + 1e-3) * 0.5, 0.55) * smoothstep(-0.02, 0.03, ndlGeo);
  } else {
    diffuse = max(ndl, 0.0) * smoothstep(-0.08, 0.14, ndlGeo);
  }

  // Shadow of the ring on the planet.
  float shadow = groundShadow;
#if SURFACE_KIND == 6
  if (uRingInfo.z > 0.5) {
    float denom = dot(L, uRingNormal);
    float tr = dot(uCenter - vWorld, uRingNormal) / (abs(denom) > 1e-3 ? denom : 1e-3);
    float rr = (length(vWorld + L * tr - uCenter) - uRingInfo.x) / (uRingInfo.y - uRingInfo.x);
    float aa = fwidth(rr);
    if (abs(denom) > 1e-3 && tr > 0.0 && rr > 0.0 && rr < 1.0) {
      shadow *= mix(1.0, exp(-ringTau(rr, aa) / max(abs(denom), 0.05)), 0.92);
    }
  }
#endif

  // Sunlight; with an atmosphere it reddens a little right at the terminator.
  float airy = clamp(uHaze, 0.0, 1.0) * step(float(model), 1.5);
  vec3 sunCol = mix(vec3(1.0, 0.97, 0.93), mix(vec3(1.0, 0.62, 0.38), vec3(1.0, 0.97, 0.93), smoothstep(0.0, 0.3, ndlGeo)), airy) * 1.25;
  vec3 col = albedo * (vec3(0.004, 0.0045, 0.006) + diffuse * shadow * sunCol);
  vec3 H = normalize(L + V);
  float fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  float glint = pow(max(dot(N, H), 0.0), gloss) * (gloss + 8.0) / 25.0;
  col += spec * fresnel * glint * diffuse * shadow * sunCol * 2.0;
  float night = 1.0 - smoothstep(-0.12, 0.2, ndlGeo);
  col += emissive * mix(1.0, night, nightOnly);

  // Atmosphere over the disc: light scattered in along the line of sight, more towards the limb where the path
  // through the air is longest, and the surface behind it dimmed a little. Thin, like a photo from orbit.
  float hz = uHaze * hazeK;
  if (hz > 0.0) {
    float path = 1.0 / (nv * 0.92 + 0.08);
    float tau = hz * 0.045 * path;
    float lit = smoothstep(-0.18, 0.35, ndlGeo);
    vec3 inscat = uAtmo * mix(vec3(1.0), sunCol, 0.5) * lit * (1.0 - exp(-tau)) * 0.85;
    col = col * exp(-tau * vec3(0.5, 0.6, 0.75)) + inscat;
    // twilight: a warm band where the terminator meets the limb
    col += vec3(1.0, 0.45, 0.2) * pow(1.0 - nv, 3.0) * exp(-pow(ndlGeo / 0.1, 2.0)) * 0.07 * hz;
  }
  col += uAtmo * pow(1.0 - nv, 3.0) * uHover * 0.6;

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const ATMO_VERTEX = /* glsl */ `
varying vec3 vNormalW;
varying vec3 vWorld;
varying vec3 vObj;
void main() {
  vObj = position;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

// Rendered on the back faces of a slightly larger sphere: a thin limb of scattered light whose density falls off
// exponentially with height above the planet, lit where the sun reaches the air (a little past the terminator),
// warm along the terminator and brighter when the planet is seen against the sun.
const ATMO_FRAGMENT = /* glsl */ `
uniform mat4 modelMatrix;
uniform vec3 uColor;
uniform vec3 uSunPos;
uniform float uStrength;
uniform float uSunset;
uniform float uHover;
uniform float uInner;
uniform float uFalloff;
varying vec3 vNormalW;
varying vec3 vWorld;
void main() {
  vec3 center = modelMatrix[3].xyz;
  vec3 dir = normalize(vWorld - cameraPosition);
  float shellR = length(vWorld - center);
  float planetR = shellR * sqrt(max(1.0 - uInner * uInner, 1e-4));
  // the point of the view ray closest to the planet's centre: how high above the ground the ray passes
  vec3 closest = cameraPosition + dir * dot(center - cameraPosition, dir);
  vec3 off = closest - center;
  float b = length(off);
  float h = clamp((b - planetR) / (shellR - planetR), 0.0, 1.0);
  float dens = exp(-h * uFalloff) * smoothstep(1.0, 0.7, h);
  // longer path through the air close to the ground
  float glow = dens * (0.6 + 0.4 * (1.0 - h));
  vec3 n = off / max(b, 1e-4);
  vec3 L = normalize(uSunPos - closest);
  float ndl = dot(n, L);
  float lit = smoothstep(-0.3, 0.35, ndl);
  // forward scattering when looking towards the sun past the planet
  float fwd = pow(max(dot(dir, L), 0.0), 6.0);
  vec3 col = uColor * glow * (lit * uStrength * (0.75 + 1.5 * fwd) + uHover * 0.5);
  col += vec3(1.0, 0.42, 0.18) * glow * exp(-pow(ndl / 0.15, 2.0)) * 0.22 * uSunset * uStrength;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// A transparent shell a little above the ground: real depth for clouds, and the shadow is cast below.
const CLOUD_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uSpeed;
uniform float uSeed;
uniform float uBlocky;
uniform vec3 uSunPos;
uniform float uOpacity;
varying vec3 vNormalW;
varying vec3 vWorld;
varying vec3 vObj;
${NOISE}
${HELPERS}
float cloudBase(vec3 q, float t, float seed) {
  vec3 r = rotY(q, t);
  r = swirl(r, normalize(vec3(0.55, 0.42, 0.72)), 0.32, 3.4);
  r = swirl(r, normalize(vec3(-0.66, -0.48, 0.58)), 0.26, -2.8);
  return cloudDensity(r, 0.0, seed, 0.0);
}
// Clouds: the shared field with cyclones, warped into streaks and curls, with fine wispy edges.
float cloudField(vec3 q, float t, float seed, float blocky) {
  if (blocky > 0.5) return cloudDensity(q, t, seed, 1.0);
  vec3 r = rotY(q, t);
  vec3 w = vec3(fbm3(r * 4.0 + seed), fbm3(r * 4.0 + seed + 11.0), fbm3(r * 4.0 + seed + 23.0));
  float base = cloudBase(q + w * 0.05, t, seed);
  float detail = fbm3(r * 13.0 + w * 2.0 + seed + 4.0) + 0.4 * snoise(r * 37.0 + w + seed);
  float d = base * 1.2 - (1.0 - base) * 0.35 * (0.5 + 0.5 * detail) + 0.18 * detail * base - 0.05;
  return smoothstep(0.0, 1.0, clamp(d * 1.15, 0.0, 1.0));
}
void main() {
  vec3 p = normalize(vObj);
  vec3 N = normalize(vNormalW);
  vec3 L = normalize(uSunPos - vWorld);
  vec3 V = normalize(cameraPosition - vWorld);
  float d = cloudField(p, uTime * uSpeed, uSeed, uBlocky);
  float ndl = dot(N, L);
  vec3 sunCol = mix(vec3(1.0, 0.6, 0.38), vec3(1.0, 0.98, 0.95), smoothstep(0.0, 0.3, ndl)) * 1.25;
  float lit = max(ndl, 0.0) * smoothstep(-0.08, 0.14, ndl) * 0.85 + 0.15 * smoothstep(-0.05, 0.2, ndl);
  // thin cloud edges are greyer, thick tops whiter
  vec3 col = vec3(0.92, 0.94, 0.97) * (0.72 + 0.28 * d) * (0.004 + lit * sunCol);
  float alpha = d * uOpacity * smoothstep(0.0, 0.12, dot(N, V));
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Auroras on a shell around the poles: curtains that move, brightest along the edge where you look through
// most of them. Drawn on both sides, so the far half shows behind the near one.
const AURORA_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uSeed;
uniform vec3 uC0;
uniform vec3 uC1;
uniform vec3 uSunPos;
varying vec3 vNormalW;
varying vec3 vWorld;
varying vec3 vObj;
${NOISE}
void main() {
  vec3 p = normalize(vObj);
  vec3 N = normalize(vNormalW);
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 L = normalize(uSunPos - vWorld);
  float lon = atan(p.z, p.x);
  float lat = abs(p.y);
  float cur = fbm3(vec3(cos(lon) * 2.0, sin(lon) * 2.0, uTime * 0.1) + uSeed);
  float ring = exp(-pow((lat - 0.74 - cur * 0.06) / 0.045, 2.0));
  float rays = 0.55 + 0.45 * snoise(vec3(cos(lon) * 40.0, sin(lon) * 40.0, uTime * 0.3 + uSeed));
  float curtains = (0.3 + 0.7 * pow(0.5 + 0.5 * sin(lon * 26.0 + cur * 9.0 + uTime * 0.5), 3.0)) * rays;
  float graze = pow(1.0 - abs(dot(N, V)), 1.5);
  float night = 1.0 - 0.7 * smoothstep(-0.2, 0.5, dot(N, L));
  vec3 col = mix(uC0, uC1, smoothstep(0.0, 0.8, cur + (lat - 0.74) * 6.0) * 0.6);
  col *= ring * curtains * (0.2 + 0.7 * graze) * night * 0.4;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const RING_VERTEX = /* glsl */ `
varying vec2 vLocal;
varying vec3 vWorld;
void main() {
  vLocal = position.xy;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

// Ring particles: reflected light on the sunlit face, diffusely transmitted light on the dark face (thin parts
// glow, the dense B ring goes dark), strong forward scattering by dust when seen against the sun, opacity growing
// towards grazing views, and the planet's shadow. Output is premultiplied.
const RING_FRAGMENT = /* glsl */ `
uniform vec3 uC0;
uniform vec3 uC1;
uniform vec3 uSunPos;
uniform vec3 uCenter;
uniform vec3 uNormal;
uniform float uRadius;
uniform float uInner;
uniform float uOuter;
uniform float uHover;
varying vec2 vLocal;
varying vec3 vWorld;
${NOISE}
${HELPERS}
void main() {
  float r = (length(vLocal) - uInner) / (uOuter - uInner);
  float aa = fwidth(r);
  float tau = ringTau(r, aa);
  vec3 L = normalize(uSunPos - vWorld);
  vec3 V = normalize(cameraPosition - vWorld);
  float sl = dot(uNormal, L);
  float sv = dot(uNormal, V);
  float mu0 = max(abs(sl), 0.04);
  float mu = max(abs(sv), 0.03);
  float alpha = 1.0 - exp(-tau / mu);
  // particle colour: brighter and warmer in the B ring, greyer in the C ring and outwards
  float hue = snoise(vec3(r * 60.0, 3.3, 9.1)) * (1.0 - smoothstep(0.1, 0.5, aa * 60.0));
  float fine = snoise(vec3(r * 240.0, 7.1, 2.9)) * (1.0 - smoothstep(0.1, 0.5, aa * 240.0));
  vec3 col = mix(uC0, uC1, smoothstep(0.15, 0.95, r) * 0.85 + 0.15 * hue);
  col = mix(col, col * vec3(1.0, 0.9, 0.78), 0.35);
  // particle brightness: the B ring brightest, the C ring dark and grey, ringlets of slightly different albedo
  col *= mix(0.45, 1.0, smoothstep(0.1, 0.25, r)) * mix(1.0, 0.8, smoothstep(0.55, 0.62, r));
  col *= 0.8 + 0.14 * hue + 0.1 * fine;
  col = desat(col, 0.6);
  float rad;
  if (sl * sv > 0.0) {
    // sunlit face: single scattering from a layer of particles
    rad = mu0 / (mu0 + mu) * (1.0 - exp(-tau * (1.0 / mu0 + 1.0 / mu))) * 1.1;
  } else {
    // unlit face: light that made it through
    rad = tau / mu * exp(-tau / mu0) * exp(-tau / mu) * 1.8;
  }
  // dust scatters forward: the thin rings and gaps light up when the sun is behind them
  float fwd = pow(max(dot(-V, L), 0.0), 8.0) * exp(-tau * 2.5) * 1.2;
  rad += fwd * (1.0 - exp(-max(tau, 0.02) * 4.0 / mu));
  // shadow of the planet
  vec3 oc = vWorld - uCenter;
  float b = dot(oc, L);
  float perp = sqrt(max(dot(oc, oc) - b * b, 0.0));
  float shadow = b < 0.0 ? mix(1.0, 0.03, smoothstep(uRadius * 1.01, uRadius * 0.985, perp)) : 1.0;
  vec3 c = col * rad * shadow * 0.85 + col * uHover * 0.2 * alpha;
  gl_FragColor = vec4(c, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export interface SurfaceOptions {
  kind: SurfaceKind;
  colors: string[];
  atmo: string;
  haze: number;
  seed: number;
  octaves: number;
}

const toColor = (hex: string | undefined) => new THREE.Color(hex ?? "#808080");

export function createSurfaceMaterial(opts: SurfaceOptions) {
  const c = opts.colors;
  return new THREE.ShaderMaterial({
    vertexShader: SURFACE_VERTEX,
    fragmentShader: PLANET_FRAGMENT,
    // each kind compiles to its own small program: one huge shader with every kind took very long to compile
    defines: { OCTAVES: opts.octaves, SURFACE_KIND: KIND[opts.kind] },
    uniforms: {
      uTime: { value: 0 },
      uKind: { value: KIND[opts.kind] },
      uSunPos: { value: new THREE.Vector3() },
      uC0: { value: toColor(c[0]) },
      uC1: { value: toColor(c[1]) },
      uC2: { value: toColor(c[2]) },
      uC3: { value: toColor(c[3]) },
      uC4: { value: toColor(c[4]) },
      uAtmo: { value: toColor(opts.atmo) },
      uHaze: { value: opts.haze },
      uSeed: { value: opts.seed },
      uHover: { value: 0 },
      uSpin: { value: 0 },
      uCloudShadow: { value: 0 },
      uCenter: { value: new THREE.Vector3() },
      uRingNormal: { value: new THREE.Vector3(0, 1, 0) },
      uRingInfo: { value: new THREE.Vector3(0, 1, 0) },
    },
  });
}

export function createAtmosphereMaterial(color: string, strength: number, scale: number, sunset: number) {
  return new THREE.ShaderMaterial({
    vertexShader: ATMO_VERTEX,
    fragmentShader: ATMO_FRAGMENT,
    uniforms: {
      uColor: { value: toColor(color) },
      uSunPos: { value: new THREE.Vector3() },
      uStrength: { value: strength },
      uSunset: { value: sunset },
      uHover: { value: 0 },
      // where the planet's edge sits on the halo sphere (as -dot(N, V))
      uInner: { value: Math.sqrt(1 - 1 / (scale * scale)) },
      // how fast the air thins out with height (in shell thicknesses): higher = thinner limb
      uFalloff: { value: 7 },
    },
    side: THREE.BackSide,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
}

export function createCloudMaterial(opts: { seed: number; speed: number; blocky: boolean; opacity: number; octaves: number }) {
  return new THREE.ShaderMaterial({
    vertexShader: ATMO_VERTEX,
    fragmentShader: CLOUD_FRAGMENT,
    defines: { OCTAVES: opts.octaves },
    uniforms: {
      uTime: { value: 0 },
      uSpeed: { value: opts.speed },
      uSeed: { value: opts.seed },
      uBlocky: { value: opts.blocky ? 1 : 0 },
      uSunPos: { value: new THREE.Vector3() },
      uOpacity: { value: opts.opacity },
    },
    transparent: true,
    depthWrite: false,
  });
}

export function createAuroraMaterial(colors: [string, string], seed: number) {
  return new THREE.ShaderMaterial({
    vertexShader: ATMO_VERTEX,
    fragmentShader: AURORA_FRAGMENT,
    defines: { OCTAVES: 3 },
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: seed },
      uC0: { value: toColor(colors[0]) },
      uC1: { value: toColor(colors[1]) },
      uSunPos: { value: new THREE.Vector3() },
    },
    side: THREE.DoubleSide,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
}

export function createRingMaterial(colors: string[], inner: number, outer: number, radius: number, octaves: number) {
  return new THREE.ShaderMaterial({
    vertexShader: RING_VERTEX,
    fragmentShader: RING_FRAGMENT,
    defines: { OCTAVES: octaves },
    uniforms: {
      uC0: { value: toColor(colors[0]) },
      uC1: { value: toColor(colors[1]) },
      uSunPos: { value: new THREE.Vector3() },
      uCenter: { value: new THREE.Vector3() },
      uNormal: { value: new THREE.Vector3(0, 1, 0) },
      uRadius: { value: radius },
      uInner: { value: inner },
      uOuter: { value: outer },
      uHover: { value: 0 },
    },
    side: THREE.DoubleSide,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
  });
}
