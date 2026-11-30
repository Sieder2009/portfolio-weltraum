import * as THREE from "three";
import { NOISE, SURFACE_VERTEX } from "./glsl";

// The photosphere as a solar telescope sees it in white light: a fine carpet of granules
// (bright convection cells in dark lanes), a few sunspots with umbra and penumbra, faculae that
// show up near the edge, and limb darkening that turns the edge darker and redder.
// The disk is brighter than white, so the bloom pass gives it its glow.
const SUN_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uHover;
varying vec3 vObj;
varying vec3 vNormalW;
varying vec3 vWorld;
${NOISE}

// granulation: 1 in the middle of a granule, 0 in the dark lanes between them
float granules(vec3 q, float t) {
  vec3 w = vec3(snoise(q * 0.35 + vec3(0.0, t, 0.0)), snoise(q * 0.35 + vec3(t, 5.2, 0.0)), snoise(q * 0.35 + vec3(1.7, 0.0, t)));
  vec3 c = worley(q + w * 0.55);
  float lane = smoothstep(0.0, 0.55, c.y - c.x);
  return lane * (0.7 + 0.3 * c.z) * (0.85 + 0.15 * smoothstep(0.7, 0.0, c.x));
}

void main() {
  vec3 p = normalize(vObj);
  vec3 V = normalize(cameraPosition - vWorld);
  float mu = clamp(dot(normalize(vNormalW), V), 0.0, 1.0);
  float t = uTime;
  // the sun turns slowly; the convection pattern drifts within it
  vec3 q = rotY(p, t * 0.006);

  // how many granules fall on one pixel: from far away they blur into an even surface
  float freq = 58.0;
  float foot = length(fwidth(q)) * freq;
  float detail = 1.0 - smoothstep(0.35, 1.1, foot);

  // mesogranulation / supergranulation: a soft large-scale mottle
  float meso = fbm(q * 7.0 + vec3(0.0, t * 0.01, 0.0));
  float g = 0.5;
#if DETAIL > 0
  if (detail > 0.001) g = granules(q * freq, t * 0.05);
#else
  if (detail > 0.001) g = 0.5 + 0.5 * snoise(q * freq * 0.9 + vec3(0.0, t * 0.05, 0.0));
#endif
  float gran = mix(0.5, g, detail);

  // sunspots: a few, in the two active latitude bands (left out on low power)
  float umbra = 0.0;
  float penumbra = 0.0;
  float plage = 0.0;
  float fil = 1.0;
#if DETAIL > 0
  vec3 s = worley(q * 3.2 + vec3(4.1, 0.0, 7.3));
  float band = smoothstep(0.06, 0.16, abs(q.y)) * smoothstep(0.55, 0.38, abs(q.y));
  float spotty = step(s.z, 0.16) * band;
  float sd = s.x + 0.04 * snoise(q * 40.0);
  umbra = (1.0 - smoothstep(0.055, 0.075, sd)) * spotty;
  fil = 0.78 + 0.22 * snoise(q * 150.0);
  penumbra = (1.0 - smoothstep(0.11, 0.15, sd)) * spotty;
  // faculae: bright plage around the spots, only seen towards the limb
  plage = (1.0 - smoothstep(0.16, 0.42, s.x + 0.15 * meso)) * spotty;
#endif

  // intensity: granules ~±12 %, a soft mottle, spots
  float I = 1.0 + 0.3 * (gran - 0.5) + 0.05 * meso;
  I *= mix(1.0, 0.6 * fil, penumbra);
  I *= mix(1.0, 0.16, umbra);
  I += plage * 0.35 * pow(1.0 - mu, 1.5) * (1.0 - penumbra);

  // limb darkening, stronger in blue than in red (so the edge turns orange-red)
  float m = 1.0 - mu;
  vec3 u = vec3(0.5, 0.66, 0.82);
  vec3 limb = 1.0 - u * m - vec3(0.06, 0.1, 0.14) * m * m;
  // (the very edge fades to a dim orange-brown, not to black)
  limb = max(limb, vec3(0.25, 0.12, 0.05));

  vec3 base = vec3(1.0, 0.74, 0.42);
  vec3 col = base * limb * I;
  // (the coolest spots look reddish brown)
  col *= mix(vec3(1.0), vec3(1.0, 0.72, 0.5), umbra);
  gl_FragColor = vec4(col * (0.95 + uHover * 0.25), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const CORONA_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// A camera-facing quad around the disk: the thin chromosphere at the limb, a few prominences,
// the corona with its streamers, and the soft light scattered around a bright star.
const CORONA_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uCore;
uniform float uIntensity;
uniform float uGlare;
varying vec2 vUv;
${NOISE}
void main() {
  vec2 c = vUv - 0.5;
  float r = length(c) * 2.0;
  float x = r / uCore;              // 1 at the limb
  vec2 dir = c / max(length(c), 1e-5);
  float a = atan(c.y, c.x);
  float h = max(x - 1.0, 0.0);      // height above the limb, in sun radii
  float t = uTime;
  float outside = smoothstep(0.985, 1.005, x);

  // chromosphere: a thin rim right at the edge
  float chromo = exp(-pow(h / 0.018, 2.0)) * outside;

  // prominences: flame-like tufts and loops in a few places along the limb
  float where = smoothstep(0.5, 0.85, snoise(vec3(dir * 1.7, 11.0 + t * 0.004)));
  float tuft = snoise(vec3(dir * 26.0 + vec2(0.0, h * 9.0), t * 0.03 + h * 3.0));
  float prom = where * smoothstep(0.0, 0.6, tuft) * exp(-h / 0.05) * outside;

  // corona: falls off steeply, with radial streamers and a few large helmet streamers
  float fine = 0.5 + 0.5 * snoise(vec3(dir * 9.0, h * 0.6 + t * 0.01));
  float helm = pow(0.5 + 0.5 * snoise(vec3(dir * 1.3, 3.0 + t * 0.003)), 2.5);
  float streamer = 0.45 + 0.8 * helm + 0.2 * fine;
  float corona = pow(max(x, 1.0), -3.2) * streamer * outside;
  float inner = exp(-h * 9.0) * outside;

  // scattered light (the glare a bright star leaves on a lens), soft and even
  float glare = pow(uCore / max(r, uCore), 2.6) * 0.2 + exp(-h * 1.6) * 0.06;

  vec3 col = vec3(1.0, 0.78, 0.55) * inner * 0.25
           + vec3(1.0, 0.82, 0.6) * corona * 0.35
           + vec3(1.0, 0.72, 0.48) * glare * uGlare
           + vec3(1.0, 0.42, 0.25) * chromo * 0.6
           + vec3(1.0, 0.38, 0.22) * prom * 0.7;
  col *= smoothstep(1.0, 0.3, r) * uIntensity;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class Sun {
  readonly group = new THREE.Group();
  readonly radius: number;
  private surface: THREE.ShaderMaterial;
  private corona: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private hover = 0;
  private baseCore: number;
  private hoverTarget = 0;

  constructor(radius: number, octaves: number) {
    this.radius = radius;
    this.surface = new THREE.ShaderMaterial({
      vertexShader: SURFACE_VERTEX,
      fragmentShader: SUN_FRAGMENT,
      // (low power: granules from plain noise instead of cells)
      defines: { OCTAVES: Math.min(octaves, 3), DETAIL: octaves >= 5 ? 1 : 0 },
      uniforms: { uTime: { value: 0 }, uHover: { value: 0 } },
    });
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(radius, 128, 96), this.surface);
    this.group.add(sphere);

    const size = radius * 12;
    this.baseCore = (radius * 2) / size;
    this.corona = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.ShaderMaterial({
        vertexShader: CORONA_VERTEX,
        fragmentShader: CORONA_FRAGMENT,
        defines: { OCTAVES: 1 },
        uniforms: { uTime: { value: 0 }, uCore: { value: this.baseCore }, uIntensity: { value: 1 }, uGlare: { value: 1 } },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.corona.renderOrder = 2;
    this.group.add(this.corona);
  }

  setHover(on: boolean) {
    this.hoverTarget = on ? 1 : 0;
  }

  update(time: number, dt: number, camera: THREE.Camera) {
    this.hover += (this.hoverTarget - this.hover) * (1 - Math.exp(-dt * 8));
    this.surface.uniforms.uTime.value = time;
    this.surface.uniforms.uHover.value = this.hover;
    this.corona.material.uniforms.uTime.value = time;
    // Close by, the glare would cover the whole view in a haze: it fades as the camera comes near
    // (the rim, prominences and inner corona stay, they hug the disk).
    const d = camera.position.distanceTo(this.group.position);
    const near = THREE.MathUtils.smoothstep(d, this.radius * 4, this.radius * 14);
    // The quad lies in the plane through the centre; seen in perspective the disk's outline lands a bit
    // further out on that plane, so the rim is moved with it (or it would hide behind the disk up close).
    const k = 1 / Math.sqrt(Math.max(1 - (this.radius / d) ** 2, 1e-4));
    this.corona.material.uniforms.uCore.value = this.baseCore * k;
    this.corona.material.uniforms.uIntensity.value = 1 + this.hover * 0.35;
    this.corona.material.uniforms.uGlare.value = near;
    this.corona.quaternion.copy(camera.quaternion);
  }
}
