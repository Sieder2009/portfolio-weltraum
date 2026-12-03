import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// The ship kit: the parts the ships of the background battle are built from (see fleet.ts and capitalShips.ts).
// Everything is built at length 1 along +z (nose forward) and scaled when it is finished.

/** engine light by kind: warm for the patrol, cold blue-white for the raiders, gold for the star squadron */
export const ENGINE = [new THREE.Color(3.0, 1.15, 0.8), new THREE.Color(1.45, 2.0, 3.0), new THREE.Color(3.0, 2.3, 1.0)];

// The look of a "used future": hulls of panels that don't quite match, darker underneath and sooty toward the
// engines, faded markings, canopies of dark glass; the lights (engines, windows, visors) glow.

export type Vec3 = [number, number, number];

export const rgb = (r: number, g: number, b: number) => new THREE.Color(r, g, b);
export const HALF_PI = Math.PI / 2;
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

/** the paint of each hull (sRGB) */
export const PAINT = {
  patrol: new THREE.Color(0xcdc8ba),
  raider: new THREE.Color(0x7d838d),
  star: new THREE.Color(0xe4dac6),
};
/** faded markings: red bands on the patrol, pale ones on the raiders */
export const MARK = { patrol: new THREE.Color(0xa83a2a), raider: new THREE.Color(0xb4b2a9) };
/** canopies of dark glass, and the dark metal of intakes, barrels, vents and trenches */
export const GLASS = rgb(0.018, 0.024, 0.034);
export const DARK = rgb(0.035, 0.035, 0.04);
/** lit windows: warm on the patrol's side, cold on the raiders' */
export const WINDOW = { patrol: rgb(1.35, 1.0, 0.62), raider: rgb(0.8, 1.25, 1.6) };

/** Where a point given in a part's own frame lands, for a part turned by `rot` and set at `at` (as in Shape.add). */
export function onPart(local: Vec3, rot: Vec3, at: Vec3): Vec3 {
  const v = new THREE.Vector3(...local).applyAxisAngle(AXIS_X, rot[0]).applyAxisAngle(AXIS_Y, rot[1]).applyAxisAngle(AXIS_Z, rot[2]);
  return [v.x + at[0], v.y + at[1], v.z + at[2]];
}

export class Shape {
  private hull: THREE.BufferGeometry[] = [];
  private glow: THREE.BufferGeometry[] = [];
  private shade = new THREE.Color();

  /** `paint`: the colour of the hull (every part gets a shade of its own); `seed`: how shades and details fall */
  constructor(
    private paint: THREE.Color,
    private seed: number,
  ) {}

  private rand() {
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed - 1) / 2147483646;
  }

  /** A part of the hull, in a shade of the paint or in `tint`; with `glow`, a light instead. */
  add(g: THREE.BufferGeometry, at: Vec3, opts: { rot?: Vec3; scale?: Vec3; glow?: THREE.Color; tint?: THREE.Color } = {}) {
    if (opts.scale) g.scale(...opts.scale);
    if (opts.rot) {
      g.rotateX(opts.rot[0]);
      g.rotateY(opts.rot[1]);
      g.rotateZ(opts.rot[2]);
    }
    g.translate(...at);
    const n = g.index ? g.toNonIndexed() : g;
    if (n !== g) g.dispose();
    n.deleteAttribute("uv");
    n.deleteAttribute("normal");
    const color = opts.glow ?? opts.tint ?? this.shade.copy(this.paint).multiplyScalar(0.8 + this.rand() * 0.32);
    const count = n.getAttribute("position").count;
    const c = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) c.set([color.r, color.g, color.b], i * 3);
    n.setAttribute("color", new THREE.BufferAttribute(c, 3));
    (opts.glow ? this.glow : this.hull).push(n);
    return this;
  }

  /** Small boxes on a hull of w × h between z0 and z1: surface detail. */
  greebles(count: number, w: number, h: number, z0: number, z1: number) {
    for (let i = 0; i < count; i++) {
      const side = Math.floor(this.rand() * 4);
      const z = z0 + (z1 - z0) * this.rand();
      const sx = 0.015 + this.rand() * 0.035;
      const sy = 0.008 + this.rand() * 0.02;
      const sz = 0.02 + this.rand() * 0.07;
      const u = (this.rand() - 0.5) * 0.8;
      if (side === 0) this.add(new THREE.BoxGeometry(sx, sy, sz), [u * w, h / 2 + sy / 2, z]);
      else if (side === 1) this.add(new THREE.BoxGeometry(sx, sy, sz), [u * w, -h / 2 - sy / 2, z]);
      else this.add(new THREE.BoxGeometry(sy, sx, sz), [(side === 2 ? 1 : -1) * (w / 2 + sy / 2), u * h, z]);
    }
    return this;
  }

  /** Thin plates over a hull of w × h, each a shade of its own: the patchwork of a ship patched up many times. */
  plates(count: number, w: number, h: number, z0: number, z1: number) {
    const t = 0.004;
    for (let i = 0; i < count; i++) {
      const side = Math.floor(this.rand() * 4);
      const face = side < 2 ? w : h;
      const across = (0.2 + this.rand() * 0.4) * face;
      const along = 0.04 + this.rand() * 0.12;
      const z = z0 + (z1 - z0) * this.rand();
      const u = (this.rand() - 0.5) * (face - across);
      if (side < 2) this.add(new THREE.BoxGeometry(across, t, along), [u, (side ? -1 : 1) * (h / 2 + t / 2), z]);
      else this.add(new THREE.BoxGeometry(t, across, along), [(side === 2 ? 1 : -1) * (w / 2 + t / 2), u, z]);
    }
    return this;
  }

  /**
   * A trench along the hull: a dark channel of `width` between two raised ridges, `length` long, centred at `at`, on
   * a side wall (face "x") or on the deck (face "y").
   */
  trench(at: Vec3, length: number, width: number, face: "x" | "y") {
    const [x, y, z] = at;
    const r = 0.005;
    if (face === "x") {
      this.add(new THREE.BoxGeometry(0.004, width, length), at, { tint: DARK });
      for (const d of [-1, 1]) this.add(new THREE.BoxGeometry(0.009, r, length), [x, y + d * (width + r) / 2, z]);
    } else {
      this.add(new THREE.BoxGeometry(width, 0.004, length), at, { tint: DARK });
      for (const d of [-1, 1]) this.add(new THREE.BoxGeometry(r, 0.009, length), [x + d * (width + r) / 2, y, z]);
    }
    return this;
  }

  /** A row of `count` small lit windows, `length` long, centred at `at`, on a side wall (face "x") or the deck ("y"). */
  windows(at: Vec3, length: number, count: number, glow: THREE.Color, face: "x" | "y" = "x") {
    const step = length / count;
    for (let i = 0; i < count; i++) {
      // (some are dark)
      if (this.rand() < 0.22) continue;
      const z = at[2] - length / 2 + step * (i + 0.5);
      const size: Vec3 = face === "x" ? [0.0045, 0.0055, step * 0.55] : [0.0055, 0.0045, step * 0.55];
      this.add(new THREE.BoxGeometry(...size), [at[0], at[1], z], { glow });
    }
    return this;
  }

  build(length: number) {
    const finish = (parts: THREE.BufferGeometry[], worn: boolean) => {
      const g = mergeGeometries(parts, false)!;
      parts.forEach((p) => p.dispose());
      if (worn) wear(g);
      g.scale(length, length, length);
      g.computeVertexNormals(); // (not indexed: flat facets)
      return g;
    };
    return { hull: finish(this.hull, true), glow: finish(this.glow, false) };
  }
}

/** Wear on a hull (length 1, nose at +z): soot toward the engines, grime, darker undersides. */
export function wear(g: THREE.BufferGeometry) {
  const pos = g.getAttribute("position");
  const col = g.getAttribute("color");
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const soot = THREE.MathUtils.smoothstep(-z, 0.18, 0.5);
    const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
    const grime = h - Math.floor(h);
    const k = (1 - 0.4 * soot) * (0.8 + 0.24 * grime) * (y < -0.015 ? 0.82 : 1);
    col.setXYZ(i, col.getX(i) * k, col.getY(i) * k, col.getZ(i) * k);
  }
}

