import * as THREE from "three";
import { DARK, ENGINE, GLASS, HALF_PI, MARK, Shape, WINDOW, rgb, type Vec3 } from "./shipKit";

// The two big ships of the background battle (see fleet.ts), built from the ship kit in the look of a "used future":
// hulls lofted through cross-sections, every panel a shade of its own, plated over in greys that don't quite match
// and covered in small machinery; dark trenches with rows of lit windows, twin turrets along the decks, glowing
// hangars and a bank of bright engines at the back. The designs are our own.
// Both are built at length 1 along +z (nose forward) and scaled when finished; the turrets (their muzzles, where the
// heavy bolts leave) and the nozzles (the glowing discs at the back) are given at length 1.

export interface Nozzle {
  /** the centre of the glowing disc, on the back face */
  at: Vec3;
  r: number;
}

export interface CapitalShip {
  hull: THREE.BufferGeometry;
  glow: THREE.BufferGeometry;
  /** the muzzles of the turrets on the side that faces the enemy (length 1) */
  turrets: Vec3[];
  /** the engines (length 1) */
  nozzles: Nozzle[];
}

/** the hulls (sRGB): a light cold grey for the raiders' destroyer, an off-white for the patrol's cruiser */
const HULL = { raider: new THREE.Color(0x9ea3ab), patrol: new THREE.Color(0xc9c3b4) };
/** hangar openings: cold light on the raider, warm on the patrol */
const HANGAR = { raider: rgb(0.8, 1.15, 1.55), patrol: rgb(1.6, 1.2, 0.78) };

const lerp = THREE.MathUtils.lerp;
const clamp = THREE.MathUtils.clamp;
const UP = new THREE.Vector3(0, 1, 0);

type Rand = () => number;

/** A seeded random stream (the generator of the ship kit). */
function random(seed: number): Rand {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

// ---------- lofted hulls ----------

/** a point of an outline (x, y) */
type P2 = [number, number];

/** A cross-section of a lofted hull: its outline at z, counter-clockwise seen from the nose (+z). */
interface Section {
  z: number;
  pts: P2[];
}

/** A place on a hull: the point, and the axes there (y out of the surface, z along it toward the nose, x = y × z). */
interface Spot {
  p: THREE.Vector3;
  x: THREE.Vector3;
  y: THREE.Vector3;
  z: THREE.Vector3;
}

type Look = { glow?: THREE.Color; tint?: THREE.Color };

/** A spot at p, its surface facing `out`; z runs along `along` (as far as that lies in the surface). */
function frame(p: THREE.Vector3, out: THREE.Vector3, along: THREE.Vector3): Spot {
  const y = out.clone().normalize();
  const z = along.clone().addScaledVector(y, -along.dot(y)).normalize();
  return { p, y, z, x: new THREE.Vector3().crossVectors(y, z) };
}

/** A spot given by its point, the way its surface faces and which way is "along" (the nose, unless it faces it). */
function spotAt(p: Vec3, out: Vec3, along: Vec3 = [0, 0, 1]): Spot {
  return frame(new THREE.Vector3(...p), new THREE.Vector3(...out), new THREE.Vector3(...along));
}

/**
 * The same spot on the other side of the ship (axis 0: x → −x) or upside down (axis 1: y → −y). Still a right-handed
 * frame, so across it offsets turn round.
 */
function mirror(f: Spot, axis: 0 | 1 = 0): Spot {
  const flip = (v: THREE.Vector3) => (axis === 0 ? v.clone().setX(-v.x) : v.clone().setY(-v.y));
  return frame(flip(f.p), flip(f.y), flip(f.z));
}

/** Triangles (three corners each) as a geometry of positions only; slivers without area are left out. */
function triangles(corners: Vec3[]) {
  const pos: number[] = [];
  for (let i = 0; i + 2 < corners.length; i += 3) {
    const [a, b, c] = [corners[i], corners[i + 1], corners[i + 2]];
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz < 1e-16) continue;
    pos.push(...a, ...b, ...c);
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

/** Closes a hull at a section: facing +z at the front, −z at the back. */
function cap(s: Shape, sec: Section, front: boolean, tint?: THREE.Color) {
  const outline = sec.pts.map(([x, y]) => new THREE.Vector2(x, y));
  const corners: Vec3[] = [];
  for (const tri of THREE.ShapeUtils.triangulateShape(outline, [])) {
    const [a, b, c] = tri.map((i) => sec.pts[i]);
    const ccw = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
    for (const p of ccw === front ? [a, b, c] : [a, c, b]) corners.push([p[0], p[1], sec.z]);
  }
  const g = triangles(corners);
  if (g) s.add(g, [0, 0, 0], { tint });
}

/** A hull lofted through cross-sections (from the stern to the nose, all with the same number of points). */
class Hull {
  /** `flipped`: mirrored from another hull, its outline running the other way round (see mirrored) */
  constructor(
    readonly sections: Section[],
    private flipped = false,
  ) {}

  /**
   * Adds the hull to a shape. Every panel (an edge of the outline between two sections) is a part of its own, in
   * `tint(edge, span)` (undefined: a shade of the paint); `ends` colours the closed back and front.
   */
  addTo(s: Shape, tint: (edge: number, span: number) => THREE.Color | undefined, ends: { back?: THREE.Color; front?: THREE.Color } = {}) {
    const S = this.sections;
    const n = S[0].pts.length;
    for (let i = 0; i + 1 < S.length; i++) {
      const A = S[i];
      const B = S[i + 1];
      for (let j = 0; j < n; j++) {
        const k = (j + 1) % n;
        const a: Vec3 = [A.pts[j][0], A.pts[j][1], A.z];
        const b: Vec3 = [A.pts[k][0], A.pts[k][1], A.z];
        const c: Vec3 = [B.pts[k][0], B.pts[k][1], B.z];
        const d: Vec3 = [B.pts[j][0], B.pts[j][1], B.z];
        const g = triangles([a, b, c, a, c, d]);
        if (g) s.add(g, [0, 0, 0], { tint: tint(this.flipped ? (2 * n - 2 - j) % n : j, i) });
      }
    }
    cap(s, S[0], false, ends.back);
    cap(s, S[S.length - 1], true, ends.front);
    return this;
  }

  /** The hull mirrored across x = 0 (axis 0) or y = 0 (axis 1); in addTo its edges keep the numbers of this one. */
  mirrored(axis: 0 | 1 = 0) {
    const flip = ([x, y]: P2): P2 => (axis === 0 ? [-x, y] : [x, -y]);
    return new Hull(
      this.sections.map((sec) => ({ z: sec.z, pts: sec.pts.map(flip).reverse() })),
      true,
    );
  }

  /** the two sections around z, and how far between them z lies */
  private around(z: number) {
    const S = this.sections;
    let i = 0;
    while (i < S.length - 2 && S[i + 1].z <= z) i++;
    return { A: S[i], B: S[i + 1], w: clamp((z - S[i].z) / (S[i + 1].z - S[i].z), 0, 1) };
  }

  /** The length of an edge of the outline at z. */
  width(edge: number, z: number) {
    const { A, B, w } = this.around(z);
    const k = (edge + 1) % A.pts.length;
    return Math.hypot(lerp(A.pts[k][0] - A.pts[edge][0], B.pts[k][0] - B.pts[edge][0], w), lerp(A.pts[k][1] - A.pts[edge][1], B.pts[k][1] - B.pts[edge][1], w));
  }

  /** The spot on an edge of the outline (u: 0 → 1 along it, the way the outline runs) at z. */
  spot(edge: number, u: number, z: number): Spot {
    const { A, B, w } = this.around(z);
    const k = (edge + 1) % A.pts.length;
    const ax = lerp(A.pts[edge][0], A.pts[k][0], u);
    const ay = lerp(A.pts[edge][1], A.pts[k][1], u);
    const bx = lerp(B.pts[edge][0], B.pts[k][0], u);
    const by = lerp(B.pts[edge][1], B.pts[k][1], u);
    const dz = B.z - A.z;
    const along = new THREE.Vector3((bx - ax) / dz, (by - ay) / dz, 1);
    const e = new THREE.Vector3(lerp(A.pts[k][0] - A.pts[edge][0], B.pts[k][0] - B.pts[edge][0], w), lerp(A.pts[k][1] - A.pts[edge][1], B.pts[k][1] - B.pts[edge][1], w), 0);
    // (outward: the outline runs counter-clockwise, the sections toward the nose)
    return frame(new THREE.Vector3(lerp(ax, bx, w), lerp(ay, by, w), z), e.cross(along), along);
  }
}

/** A rectangle with cut corners at z, centred on y = cy (8 points, counter-clockwise from the lower end of the +x side). */
function octagon(z: number, hw: number, hh: number, c: number, cy = 0): Section {
  return {
    z,
    pts: [
      [hw, cy - hh + c],
      [hw, cy + hh - c],
      [hw - c, cy + hh],
      [c - hw, cy + hh],
      [-hw, cy + hh - c],
      [-hw, cy - hh + c],
      [c - hw, cy - hh],
      [hw - c, cy - hh],
    ],
  };
}

/** A block standing on y0 with sloping sides (4 points: the +x side, the top, the −x side, the bottom). */
function block(z: number, y0: number, h: number, wb: number, wt: number): Section {
  return { z, pts: [[wb, y0], [wt, y0 + h], [-wt, y0 + h], [-wb, y0]] };
}

// ---------- parts on a hull ----------

/** Adds a part built in a spot's frame (x across, y out of the surface, z along it). */
function place(s: Shape, f: Spot, g: THREE.BufferGeometry, look: Look = {}) {
  g.applyMatrix4(new THREE.Matrix4().makeBasis(f.x, f.y, f.z).setPosition(f.p));
  s.add(g, [0, 0, 0], look);
}

/** A box standing on a spot, without the underside nobody sees: `at` the middle of its foot (across, out, along). */
function slabAt(s: Shape, f: Spot, at: Vec3, size: Vec3, look: Look = {}) {
  const g = new THREE.BoxGeometry(...size);
  // (the faces come as +x, −x, +y, −y, +z, −z, two triangles each)
  const index = Array.from(g.getIndex()!.array);
  g.setIndex([...index.slice(0, 18), ...index.slice(24)]);
  place(s, f, g.translate(at[0], at[1] + size[1] / 2, at[2]), look);
}

/** A flat light just above a spot (across × along), `at` its middle in the spot's frame. */
function lamp(s: Shape, f: Spot, across: number, along: number, light: THREE.Color, at: Vec3 = [0, 0.0012, 0]) {
  place(s, f, new THREE.PlaneGeometry(across, along).rotateX(-HALF_PI).translate(...at), { glow: light });
}

/** A point given in a spot's frame (across, out, along), in the ship's frame. */
function pointAt(f: Spot, local: Vec3): Vec3 {
  const v = f.p.clone().addScaledVector(f.x, local[0]).addScaledVector(f.y, local[1]).addScaledVector(f.z, local[2]);
  return [v.x, v.y, v.z];
}

/** where across an edge (u0…u1) a part of size `across` fits, at random */
function fit(rand: Rand, span: number, across: number, u0: number, u1: number) {
  return u0 + ((across / 2 + rand() * Math.max(span - across, 0)) / Math.max(span, 1e-6)) * (u1 - u0);
}

/**
 * Thin plates over an edge of a hull (z0…z1 along it, u0…u1 across it), on either side of the ship, each a shade of
 * its own and a little thicker or thinner than its neighbours: the patchwork of a hull patched up many times.
 */
function plating(s: Shape, rand: Rand, hull: Hull, edge: number, count: number, z0: number, z1: number, u0 = 0, u1 = 1) {
  for (let i = 0; i < count; i++) {
    const along = 0.02 + rand() * 0.075;
    const z = z0 + along / 2 + Math.max(z1 - z0 - along, 0) * rand();
    const span = hull.width(edge, z) * (u1 - u0);
    const across = span * (0.22 + rand() * 0.5);
    const t = 0.0011 + rand() * 0.0014;
    const spot = hull.spot(edge, fit(rand, span, across, u0, u1), z);
    slabAt(s, rand() < 0.5 ? spot : mirror(spot), [0, -0.0005, 0], [across, t, Math.min(along, span * 2.5)]);
  }
}

/**
 * Bands of panels in one shade, each walking along an edge of a hull from z0 to z1 (u0…u1 across it) and edging
 * across at every step, on either side of the ship: the stepped patterns of darker and lighter plating on a big hull.
 */
function steps(s: Shape, rand: Rand, hull: Hull, edge: number, count: number, z0: number, z1: number, u0: number, u1: number, tints: THREE.Color[]) {
  const span = u1 - u0;
  for (let i = 0; i < count; i++) {
    const tint = tints[i % tints.length];
    const other = rand() < 0.5;
    const start = z0 + rand() * (z1 - z0) * 0.8;
    const end = Math.min(start + 0.08 + rand() * 0.22, z1);
    let w = span * (0.18 + rand() * 0.25);
    let a = u0 + rand() * (span - w);
    for (let z = start; z < end - 0.005; ) {
      const len = Math.min(0.018 + rand() * 0.04, end - z);
      const spot = hull.spot(edge, a + w / 2, z + len / 2);
      slabAt(s, other ? mirror(spot) : spot, [0, -0.0005, 0], [hull.width(edge, z + len / 2) * w, 0.0029, len], { tint });
      z += len;
      w = clamp(w + (rand() - 0.5) * 0.12 * span, 0.12 * span, 0.5 * span);
      a = clamp(a + (rand() - 0.5) * 0.24 * span, u0, u1 - w);
    }
  }
}

/** Small machinery over an edge of a hull (z0…z1 along it, u0…u1 across it), on either side of the ship. */
function greebling(s: Shape, rand: Rand, hull: Hull, edge: number, count: number, z0: number, z1: number, u0 = 0, u1 = 1, size = 1) {
  for (let i = 0; i < count; i++) {
    const z = z0 + (z1 - z0) * rand();
    const span = hull.width(edge, z) * (u1 - u0);
    const across = Math.min((0.005 + rand() * 0.013) * size, span * 0.8);
    const spot = hull.spot(edge, fit(rand, span, across, u0, u1), z);
    machinery(s, rand, rand() < 0.5 ? spot : mirror(spot), across, size);
  }
}

/** One piece of machinery at a spot: a box, a box with a smaller one on top, or a pipe lying along the hull. */
function machinery(s: Shape, rand: Rand, f: Spot, across: number, size: number) {
  const out = (0.0025 + rand() * 0.006) * size;
  const along = (0.006 + rand() * 0.026) * size;
  const look: Look = rand() < 0.2 ? { tint: DARK } : {};
  const kind = rand();
  if (kind < 0.15) {
    const r = out * 0.5;
    place(s, f, new THREE.CylinderGeometry(r, r, along * 1.6, 5).rotateX(HALF_PI).translate(0, r * 0.8, 0), look);
    return;
  }
  slabAt(s, f, [0, -0.0005, 0], [across, out, along], look);
  if (kind > 0.75) slabAt(s, f, [0, out - 0.0008, 0], [across * 0.6, out * 0.6, along * 0.6]);
}

/**
 * A row of lit windows along an edge of a hull (at u across it) from z0 to z1, one every `step`, on both sides of the
 * ship; some are dark. `size`: across and along (or a function of z).
 */
function windowRow(
  s: Shape,
  rand: Rand,
  hull: Hull,
  edge: number,
  u: number,
  z0: number,
  z1: number,
  step: number,
  size: [number, number] | ((z: number) => [number, number]),
  light: THREE.Color,
  lit = 0.75,
) {
  for (let z = z0; z <= z1 + 1e-6; z += step) {
    const [across, along] = typeof size === "function" ? size(z) : size;
    const spot = hull.spot(edge, u, z);
    for (const f of [spot, mirror(spot)]) if (rand() < lit) lamp(s, f, across, along, light);
  }
}

/**
 * A twin turret at a spot: a round base, a head turned by `aim` (from straight ahead toward +x of the spot) and two
 * barrels; `size` across. Returns the muzzle, between the barrel tips.
 */
function turret(s: Shape, f: Spot, size: number, aim: number): Vec3 {
  const k = size;
  place(s, f, new THREE.CylinderGeometry(k * 0.46, k * 0.56, k * 0.3, 8, 1, true).translate(0, k * 0.13, 0));
  place(s, f, new THREE.BoxGeometry(k * 0.74, k * 0.36, k * 0.84).translate(0, k * 0.44, -k * 0.06).rotateY(aim));
  place(s, f, new THREE.BoxGeometry(k * 0.5, k * 0.14, k * 0.4).translate(0, k * 0.66, -k * 0.2).rotateY(aim));
  for (const d of [-1, 1]) {
    place(s, f, new THREE.BoxGeometry(k * 0.11, k * 0.11, k * 1.2).translate(d * k * 0.19, k * 0.46, k * 0.9).rotateY(aim), { tint: DARK });
  }
  const tip = new THREE.Vector3(0, k * 0.46, k * 1.5).applyAxisAngle(UP, aim);
  return pointAt(f, [tip.x, tip.y, tip.z]);
}

/** the white-hot middle of an engine's light */
const hot = (c: THREE.Color) => c.clone().lerp(new THREE.Color(3, 3, 3), 0.45).multiplyScalar(1.25);

/**
 * An engine on a back face at z (facing −z): a dark bell standing `bell` out of it, a glowing disc at its end and a
 * hotter core; recorded in `nozzles`.
 */
function engine(s: Shape, nozzles: Nozzle[], x: number, y: number, z: number, r: number, bell: number, light: THREE.Color) {
  const rim = 0.0015 + r * 0.15;
  const len = bell + 0.01;
  s.add(new THREE.CylinderGeometry(r + rim * 0.75, r + rim, len, 12), [x, y, z + 0.01 - len / 2], { rot: [HALF_PI, 0, 0], tint: DARK });
  const back = z - bell;
  // (discs facing back)
  s.add(new THREE.CircleGeometry(r, 12).rotateY(Math.PI), [x, y, back - 0.0012], { glow: light });
  s.add(new THREE.CircleGeometry(r * 0.55, 10).rotateY(Math.PI), [x, y, back - 0.0022], { glow: hot(light) });
  nozzles.push({ at: [x, y, back - 0.0022], r });
}

// ---------- the raiders' destroyer ----------

/**
 * Raider destroyer: a long dagger of a hull, a flat diamond in cross-section narrowing to a point, a dark trench full of
 * cold windows along both edges and barbs drawn back from its stern corners. A stepped superstructure rises toward
 * the stern to a swept-back command fin with a narrow bridge reaching forward like a visor, aerials and a dish; twin
 * turrets in rows along the deck, hangars glowing in the trenches and under the belly, a bank of cold engines.
 */
export function raiderCapital(length: number): CapitalShip {
  const grey = HULL.raider;
  const s = new Shape(grey, 97);
  const rand = random(131);
  const light = WINDOW.raider;
  const turrets: Vec3[] = [];
  const nozzles: Nozzle[] = [];
  const shade = (k: number) => grey.clone().multiplyScalar(k * (0.95 + rand() * 0.1));

  // The blade (k: 1 at the stern face, 0 at the nose): the deck, the upper hull sloping down to the trench, the lower
  // hull below it.
  const k = (z: number) => (0.5 - z) / 0.9;
  const deckY = (z: number) => 0.052 * k(z);
  const deckW = (z: number) => 0.0875 * k(z);
  const trenchT = (z: number) => Math.min(0.0085 * Math.pow(k(z), 0.4), 0.018 * k(z));
  const blade = new Hull(
    [-0.4, -0.3, -0.18, -0.06, 0.06, 0.18, 0.28, 0.36, 0.43, 0.5].map((z): Section => {
      const W = 0.175 * k(z);
      const t = trenchT(z);
      const d = 0.012 * Math.sqrt(k(z)) * clamp((0.4 - z) / 0.1, 0, 1);
      const Wd = deckW(z);
      const Hu = deckY(z);
      const Wb = 0.8 * W;
      const Hl = 0.04 * k(z);
      return {
        z,
        pts: [[W, -t], [W - d, -t], [W - d, t], [W, t], [Wd, Hu], [-Wd, Hu], [-W, t], [d - W, t], [d - W, -t], [-W, -t], [-Wb, -Hl], [Wb, -Hl]],
      };
    }),
  );
  // (edges: 0–2 and 6–8 the trenches, 3 and 5 the upper hull, 4 the deck, 9 and 11 the lower hull, 10 the belly)
  const TRENCH = [0, 1, 2, 6, 7, 8];
  blade.addTo(s, (e) => (TRENCH.includes(e) ? DARK : e === 4 ? shade(1.03) : e === 3 || e === 5 ? shade(1) : shade(0.9)), { back: shade(0.7) });

  // The barbs: the stern corners drawn back into points, the trench running on along them, a small engine in each.
  const barb = new Hull(
    [-0.495, -0.465, -0.43, -0.398].map((z): Section => {
      const b = -0.4 - z;
      const xo = 0.175 + b * 0.27;
      const xi = 0.125 + b * 0.55;
      const e = (xo - xi) * 0.3;
      const up = 0.017 - b * 0.09;
      const dn = 0.015 - b * 0.08;
      const t = 0.006 - b * 0.025;
      const d = 0.006 - b * 0.03;
      return { z, pts: [[xo, -t], [xo - d, -t], [xo - d, t], [xo, t], [xo - e, up], [xi + e, up], [xi, 0], [xi + e, -dn], [xo - e, -dn]] };
    }),
  );
  const barbTint = (e: number) => (e < 3 ? DARK : e === 4 ? shade(1.02) : shade(0.92));
  barb.addTo(s, barbTint, { back: shade(0.6) });
  barb.mirrored().addTo(s, barbTint, { back: shade(0.6) });
  for (const side of [-1, 1]) engine(s, nozzles, side * 0.188, 0.0005, -0.495, 0.0055, 0.004, ENGINE[1]);

  // The engine block behind the stern face, a band round it; four big engines over a row of five small ones.
  const thrust = new Hull([octagon(-0.48, 0.11, 0.052, 0.018, 0.03), octagon(-0.455, 0.114, 0.055, 0.02, 0.03), octagon(-0.37, 0.114, 0.055, 0.02, 0.03)]);
  thrust.addTo(s, () => shade(0.88), { back: shade(0.5) });
  new Hull([octagon(-0.438, 0.117, 0.058, 0.021, 0.03), octagon(-0.43, 0.117, 0.058, 0.021, 0.03)]).addTo(s, () => shade(0.8), {
    back: shade(0.8),
    front: shade(0.8),
  });
  for (const x of [-0.078, -0.026, 0.026, 0.078]) engine(s, nozzles, x, 0.048, -0.48, 0.021, 0.02, ENGINE[1]);
  for (const x of [-0.08, -0.04, 0, 0.04, 0.08]) engine(s, nozzles, x, 0.006, -0.48, 0.009, 0.006, ENGINE[1]);
  // vents and machinery on the stern face beside and below the engine block
  for (const [x, y, w, h] of [[0.14, 0.024, 0.03, 0.006], [0.15, -0.022, 0.03, 0.007], [0.05, -0.031, 0.05, 0.005], [0.12, 0.034, 0.02, 0.005]]) {
    for (const side of [-1, 1]) slabAt(s, spotAt([side * x, y, -0.4], [0, 0, -1], [0, 1, 0]), [0, -0.0005, 0], [w, 0.004, h], { tint: DARK });
  }

  // The superstructure: three blocks stepping up toward the stern, their fronts sloping down to a point.
  const wA = (z: number) => 0.6 * deckW(z);
  const wB = (z: number) => 0.75 * (wA(z) - 0.006);
  const wC = (z: number) => 0.8 * (wB(z) - 0.005);
  const yA = (z: number) => deckY(z) - 0.0015;
  const yB = (z: number) => yA(z) + 0.0155;
  const yC = (z: number) => yB(z) + 0.0135;
  const yTop = (z: number) => yC(z) + 0.013;
  const level = (zs: number[], tip: number, y: (z: number) => number, h: number, w: (z: number) => number, inset: number) =>
    new Hull([...zs.map((z) => block(z, y(z), h, w(z), w(z) - inset)), block(tip, y(tip), 0.002, 0.003, 0.002)]);
  const A = level([-0.4, -0.2, 0, 0.09], 0.16, yA, 0.017, wA, 0.006);
  const B = level([-0.4, -0.2, -0.08], -0.03, yB, 0.015, wB, 0.005);
  const C = level([-0.4, -0.22], -0.18, yC, 0.013, wC, 0.004);
  for (const h of [A, B, C]) h.addTo(s, (e) => (e === 1 ? shade(1.04) : shade(0.97)), { back: shade(0.65) });

  // The command fin, swept back, with rows of windows; on top of it a narrow bridge reaching forward like a visor,
  // a band of windows round it; aerials, and a dish on an arm.
  const fin = new Hull(
    [-0.376, -0.322, -0.236].map((z, i): Section => {
      const y0 = yTop(z) - 0.002;
      const wb = 0.02 - i * 0.002;
      return block(z, y0, i < 2 ? 0.152 - y0 : 0.002, wb, i < 2 ? wb - 0.008 : wb - 0.001);
    }),
  );
  fin.addTo(s, () => shade(0.98), { back: shade(0.72) });
  const visor = (z: number, w: number): Section => {
    const top = Math.max(w - 0.008, 0.002);
    const bottom = Math.max(w - 0.006, 0.002);
    return { z, pts: [[w, 0.153], [w, 0.161], [top, 0.169], [-top, 0.169], [-w, 0.161], [-w, 0.153], [-bottom, 0.147], [bottom, 0.147]] };
  };
  const bridge = new Hull([visor(-0.379, 0.02), visor(-0.335, 0.026), visor(-0.3, 0.021), visor(-0.256, 0.004)]);
  bridge.addTo(s, (e) => (e === 0 || e === 4 ? GLASS : e === 2 ? shade(1.06) : shade(0.95)), { back: shade(0.8) });
  windowRow(s, rand, bridge, 0, 0.5, -0.374, -0.262, 0.0062, [0.0048, 0.0036], light, 0.85);
  for (const u of [0.22, 0.42, 0.62, 0.82]) windowRow(s, rand, fin, 0, u, -0.37, -0.332, 0.0075, [0.0042, 0.0036], light, 0.55);
  const mast = (x: number, z: number, h: number, w: number) => s.add(new THREE.BoxGeometry(w, h, w), [x, 0.168 + h / 2, z], { tint: DARK });
  mast(0.006, -0.366, 0.058, 0.0028);
  mast(-0.012, -0.36, 0.036, 0.0024);
  mast(0.014, -0.35, 0.022, 0.002);
  s.add(new THREE.BoxGeometry(0.03, 0.0018, 0.0018), [0.006, 0.212, -0.366], { tint: DARK });
  s.add(new THREE.BoxGeometry(0.024, 0.003, 0.003), [0.022, 0.128, -0.356]);
  s.add(new THREE.CylinderGeometry(0.013, 0.003, 0.005, 10), [0.036, 0.133, -0.356], { rot: [-0.3, 0, -0.7] });

  // Twin turrets in rows along both edges of the deck, two heavy ones on the superstructure.
  for (const z of [-0.33, -0.25, -0.17, -0.09, -0.01, 0.07, 0.15]) {
    const size = 0.0105 + 0.0045 * k(z);
    const spot = blade.spot(4, 0.1, z);
    turrets.push(turret(s, spot, size, 0.55));
    turret(s, mirror(spot), size, -0.55);
  }
  turrets.push(turret(s, A.spot(1, 0.5, -0.02), 0.017, 0.35));
  turrets.push(turret(s, A.spot(1, 0.5, 0.045), 0.015, 0.35));

  // Windows in the trenches along both edges, hangars glowing between them; rows along the upper hull and the
  // superstructure.
  windowRow(s, rand, blade, 1, 0.5, -0.392, 0.33, 0.0105, (z) => [trenchT(z) * 1.1, 0.0045], light, 0.7);
  for (const z of [-0.25, -0.14, -0.03]) {
    const spot = blade.spot(1, 0.5, z);
    for (const f of [spot, mirror(spot)]) lamp(s, f, trenchT(z) * 1.5, 0.036, HANGAR.raider, [0, 0.0016, 0]);
  }
  windowRow(s, rand, blade, 3, 0.07, -0.385, 0.2, 0.0125, [0.0045, 0.0045], light, 0.35);
  windowRow(s, rand, A, 0, 0.55, -0.392, 0.075, 0.0095, [0.0065, 0.004], light, 0.45);
  windowRow(s, rand, B, 0, 0.55, -0.392, -0.095, 0.0095, [0.006, 0.004], light, 0.45);
  windowRow(s, rand, C, 0, 0.55, -0.392, -0.235, 0.0095, [0.0055, 0.004], light, 0.5);

  // A narrow trench along the middle of the deck, ahead of the superstructure.
  for (let z = 0.1875; z < 0.4; z += 0.025) {
    const spot = blade.spot(4, 0.5, z);
    const w = 0.32 * deckW(z);
    slabAt(s, spot, [0, -0.0005, 0], [w, 0.0015, 0.026], { tint: DARK });
    for (const d of [-1, 1]) slabAt(s, spot, [d * (w / 2 + 0.0015), -0.0005, 0], [0.003, 0.0036, 0.026]);
    if (rand() < 0.8) lamp(s, spot, w * 0.4, 0.005, light, [0, 0.0014, 0]);
  }

  // Radiator fins on the upper hull, a hangar under the belly.
  for (const [z0, u] of [[-0.37, 0.45], [-0.22, 0.55], [-0.08, 0.5]]) {
    for (let i = 0; i < 6; i++) {
      const spot = blade.spot(3, u, z0 + i * 0.0075);
      for (const f of [spot, mirror(spot)]) slabAt(s, f, [0, -0.0005, 0], [0.032 * k(z0), 0.0065, 0.0028]);
    }
  }
  const belly = blade.spot(10, 0.5, -0.09);
  slabAt(s, belly, [0, -0.0005, 0], [0.07, 0.0026, 0.12], { tint: DARK });
  lamp(s, belly, 0.056, 0.1, HANGAR.raider, [0, 0.0024, 0]);

  // Plating all over, stepped bands of darker and lighter panels over the upper hull, machinery.
  plating(s, rand, blade, 3, 110, -0.395, 0.43, 0.1, 0.98);
  plating(s, rand, blade, 4, 50, -0.395, 0.4, 0, 0.2);
  plating(s, rand, blade, 11, 30, -0.395, 0.38);
  plating(s, rand, A, 1, 24, -0.395, 0.08);
  plating(s, rand, A, 0, 24, -0.395, 0.08);
  plating(s, rand, B, 1, 14, -0.395, -0.09);
  plating(s, rand, B, 0, 14, -0.395, -0.09);
  plating(s, rand, thrust, 0, 10, -0.475, -0.405);
  plating(s, rand, thrust, 2, 8, -0.475, -0.405);
  const dark = grey.clone().multiplyScalar(0.78);
  const pale = grey.clone().multiplyScalar(1.12);
  steps(s, rand, blade, 3, 16, -0.395, 0.3, 0.12, 0.98, [dark, pale, dark.clone().multiplyScalar(1.08)]);
  steps(s, rand, A, 1, 4, -0.395, 0.05, 0, 1, [dark, pale]);
  greebling(s, rand, blade, 3, 120, -0.39, 0.38, 0.12, 0.95);
  greebling(s, rand, blade, 4, 60, -0.39, 0.3, 0, 0.18);
  greebling(s, rand, blade, 11, 30, -0.39, 0.3);
  greebling(s, rand, A, 1, 44, -0.39, 0.06);
  greebling(s, rand, A, 0, 26, -0.39, 0.06);
  greebling(s, rand, B, 1, 28, -0.39, -0.1);
  greebling(s, rand, C, 1, 14, -0.39, -0.24);
  greebling(s, rand, thrust, 0, 14, -0.475, -0.405);
  greebling(s, rand, thrust, 2, 18, -0.475, -0.405);
  greebling(s, rand, barb, 4, 14, -0.49, -0.405);

  return { ...s.build(length), turrets, nozzles };
}

// ---------- the patrol's cruiser ----------

/**
 * Patrol cruiser: a wide, flat hammerhead of a bow with a band of warm windows round its ends and a faded red band,
 * a ribbed neck, a long eight-sided hull with a trench of windows along each side, a deckhouse above, a keel below and
 * sponsons with glowing hangars along its sides, twin turrets above and below, and a tall engine section with a red
 * band, grilles in its sides, swept fins above and below (red at the tips) and a wall of thirteen warm engines.
 */
export function patrolCapital(length: number): CapitalShip {
  const white = HULL.patrol;
  const s = new Shape(white, 61);
  const rand = random(277);
  const red = MARK.patrol;
  const light = WINDOW.patrol;
  const turrets: Vec3[] = [];
  const nozzles: Nozzle[] = [];
  const shade = (k: number) => white.clone().multiplyScalar(k * (0.95 + rand() * 0.1));

  // The main hull: eight-sided, a trench cut along each side, narrowing into the neck at the front.
  const mainAt = (z: number, hw: number, hh: number): Section => {
    const c = hh * 0.42;
    const yT = hh * 0.3;
    const tw = hh * 0.1;
    const d = hh * 0.13;
    return {
      z,
      pts: [
        [hw, c - hh], [hw, yT - tw], [hw - d, yT - tw], [hw - d, yT + tw], [hw, yT + tw], [hw, hh - c], [hw - c, hh], [c - hw, hh],
        [-hw, hh - c], [-hw, yT + tw], [d - hw, yT + tw], [d - hw, yT - tw], [-hw, yT - tw], [-hw, c - hh], [c - hw, -hh], [hw - c, -hh],
      ],
    };
  };
  // (edges: 0 and 12 the lower sides, 1–3 and 9–11 the trenches, 4 and 8 the upper sides, 5 and 7 the upper
  // chamfers, 6 the top, 13 and 15 the lower chamfers, 14 the bottom)
  const main = new Hull([
    mainAt(-0.27, 0.078, 0.062),
    mainAt(-0.12, 0.078, 0.062),
    mainAt(0.04, 0.078, 0.062),
    mainAt(0.14, 0.073, 0.058),
    mainAt(0.19, 0.062, 0.05),
    mainAt(0.225, 0.046, 0.038),
  ]);
  const MAIN_TRENCH = [1, 2, 3, 9, 10, 11];
  main.addTo(s, (e, i) => (MAIN_TRENCH.includes(e) ? DARK : (e === 4 || e === 8) && i < 3 ? red : shade(e === 6 ? 1.03 : 0.98)), {
    back: shade(0.8),
    front: shade(0.85),
  });

  // A deckhouse along the top of the hull and a keel below it, both with rows of windows.
  const house = new Hull([block(-0.245, 0.0605, 0.016, 0.04, 0.032), block(-0.05, 0.0605, 0.016, 0.04, 0.032), block(-0.01, 0.0605, 0.003, 0.03, 0.026)]);
  house.addTo(s, (e) => (e === 1 ? shade(1.04) : shade(0.96)), { back: shade(0.8) });
  house.mirrored(1).addTo(s, () => shade(0.92), { back: shade(0.8) });
  for (const u of [0.35, 0.72]) {
    for (let z = -0.24; z <= -0.055; z += 0.0085) {
      const spot = house.spot(0, u, z);
      for (const f of [spot, mirror(spot), mirror(spot, 1), mirror(mirror(spot), 1)]) if (rand() < 0.5) lamp(s, f, 0.0045, 0.004, light);
    }
  }

  // The engine section, taller and wider than the hull, with a red band; a wall of engines in three rows.
  const aft = new Hull([octagon(-0.495, 0.118, 0.093, 0.033), octagon(-0.47, 0.126, 0.1, 0.036), octagon(-0.29, 0.122, 0.096, 0.034), octagon(-0.235, 0.07, 0.055, 0.02)]);
  aft.addTo(s, () => shade(0.97), { back: shade(0.45), front: shade(0.8) });
  new Hull([octagon(-0.335, 0.1255, 0.0995, 0.035), octagon(-0.31, 0.1255, 0.0995, 0.035)]).addTo(s, () => red, { back: red, front: red });
  const rows: [number, number[]][] = [
    [0.047, [-0.069, -0.023, 0.023, 0.069]],
    [0, [-0.092, -0.046, 0, 0.046, 0.092]],
    [-0.047, [-0.069, -0.023, 0.023, 0.069]],
  ];
  for (const [y, xs] of rows) for (const x of xs) engine(s, nozzles, x, y, -0.495, 0.018, 0.012, ENGINE[0]);
  // grilles in the sides (dark recesses crossed by ribs), vents, windows near the corners
  for (const z of [-0.442, -0.378]) {
    const f = aft.spot(0, 0.5, z);
    for (const g of [f, mirror(f)]) {
      slabAt(s, g, [0, -0.0005, 0], [0.074, 0.0016, 0.046], { tint: DARK });
      for (let i = -3; i <= 3; i++) slabAt(s, g, [i * 0.0098, -0.0005, 0], [0.0032, 0.0042, 0.043]);
    }
  }
  for (const u of [0.1, 0.9]) windowRow(s, rand, aft, 0, u, -0.462, -0.345, 0.0095, [0.0065, 0.0042], light, 0.5);
  for (const z of [-0.41, -0.35]) {
    const f = aft.spot(1, 0.5, z);
    for (const g of [f, mirror(f), mirror(f, 1), mirror(mirror(f), 1)]) slabAt(s, g, [0, -0.0005, 0], [0.03, 0.0025, 0.008], { tint: DARK });
  }

  // Swept fins above and below the engine section, a spar along each leading edge, red at the tips.
  const finAt = (z: number, yb: number, yt: number, hb: number): Section => ({ z, pts: [[hb, yb], [0.0026, yt], [-0.0026, yt], [-hb, yb]] });
  const dorsal = new Hull([finAt(-0.5, 0.168, 0.168, 0.0026), finAt(-0.468, 0.09, 0.168, 0.0055), finAt(-0.41, 0.09, 0.168, 0.0055), finAt(-0.255, 0.09, 0.09, 0.0055)]);
  dorsal.addTo(s, () => shade(0.97));
  dorsal.mirrored(1).addTo(s, () => shade(0.9));
  const sweep = Math.atan2(0.078, 0.155);
  for (const d of [-1, 1]) {
    s.add(new THREE.BoxGeometry(0.0075, 0.0055, 0.172), [0, d * 0.129, -0.333], { rot: [d * sweep, 0, 0] });
    s.add(new THREE.BoxGeometry(0.0068, 0.012, 0.084), [0, d * 0.161, -0.454], { tint: red });
  }

  // The neck: a spine between the hull and the bow, ribbed, with pipes running along it.
  new Hull([octagon(0.17, 0.034, 0.032, 0.012), octagon(0.35, 0.034, 0.032, 0.012)]).addTo(s, () => shade(0.9));
  for (const z of [0.205, 0.232, 0.259, 0.286, 0.313]) {
    new Hull([octagon(z - 0.0045, 0.045, 0.043, 0.016), octagon(z + 0.0045, 0.045, 0.043, 0.016)]).addTo(s, () => shade(1), { back: shade(0.85), front: shade(1) });
  }
  for (const [x, y] of [[0.04, 0.022], [-0.04, 0.022], [0.04, -0.022], [-0.04, -0.022]]) {
    s.add(new THREE.CylinderGeometry(0.0035, 0.0035, 0.16, 6), [x, y, 0.27], { rot: [HALF_PI, 0, 0] });
  }

  // The bow: a wide, flat hammerhead with cut corners, a red band along its front; a band of dark glass with warm
  // windows round each end, a red stripe on top of each end; the bridge on top, a sensor chin below.
  const bow = new Hull([octagon(0.33, 0.12, 0.03, 0.012), octagon(0.365, 0.158, 0.038, 0.015), octagon(0.465, 0.158, 0.038, 0.015), octagon(0.5, 0.118, 0.03, 0.012)]);
  bow.addTo(s, (e, i) => (i === 2 && e >= 1 && e <= 3 ? red : shade(e === 2 ? 1.04 : 0.98)), { back: shade(0.85), front: shade(0.92) });
  for (const [z, along] of [[0.415, 0.096], [0.4825, 0.046]]) {
    const end = bow.spot(0, 0.5, z);
    for (const f of [end, mirror(end)]) slabAt(s, f, [0, -0.0005, 0], [0.018, 0.0012, along], { tint: GLASS });
  }
  windowRow(s, rand, bow, 0, 0.5, 0.37, 0.495, 0.0068, [0.009, 0.004], light, 0.8);
  const stripe = bow.spot(2, 0.06, 0.415);
  for (const f of [stripe, mirror(stripe)]) slabAt(s, f, [0, -0.0005, 0], [0.018, 0.0018, 0.09], { tint: red });
  const bridge = new Hull([block(0.37, 0.036, 0.016, 0.046, 0.036), block(0.445, 0.036, 0.016, 0.046, 0.036), block(0.47, 0.036, 0.004, 0.03, 0.026)]);
  bridge.addTo(s, (e, i) => (e === 1 && i === 1 ? GLASS : e === 1 ? shade(1.05) : shade(0.97)), { back: shade(0.8), front: GLASS });
  windowRow(s, rand, bridge, 0, 0.5, 0.375, 0.44, 0.0075, [0.0055, 0.004], light, 0.75);
  for (let u = 0.12; u < 0.9; u += 0.095) if (rand() < 0.85) lamp(s, bridge.spot(1, u, 0.457), 0.005, 0.011, light);
  new Hull([block(0.372, 0.0365, 0.012, 0.05, 0.04), block(0.452, 0.0365, 0.012, 0.05, 0.04), block(0.468, 0.0365, 0.003, 0.04, 0.034)])
    .mirrored(1)
    .addTo(s, () => shade(0.9), { back: shade(0.8) });
  s.add(new THREE.BoxGeometry(0.0026, 0.045, 0.0026), [0.015, 0.0745, 0.38], { tint: DARK });
  s.add(new THREE.BoxGeometry(0.0022, 0.03, 0.0022), [-0.02, 0.067, 0.385], { tint: DARK });

  // Sponsons along both sides of the hull, each with two glowing hangars and windows above and below them.
  const sponsonAt = (z: number, k: number): Section => {
    const out = (x: number) => 0.07 + (x - 0.07) * k;
    return { z, pts: [[0.07, -0.044], [out(0.112), -0.044], [out(0.124), -0.032], [out(0.124), 0], [out(0.114), 0.008], [0.07, 0.008]] };
  };
  const sponson = new Hull([sponsonAt(-0.215, 0.55), sponsonAt(-0.19, 1), sponsonAt(0.06, 1), sponsonAt(0.095, 0.4)]);
  sponson.addTo(s, () => shade(0.96), { back: shade(0.7), front: shade(0.9) });
  sponson.mirrored().addTo(s, () => shade(0.96), { back: shade(0.7), front: shade(0.9) });
  for (const z of [-0.12, -0.02]) {
    const spot = sponson.spot(2, 0.5, z);
    for (const f of [spot, mirror(spot)]) {
      slabAt(s, f, [0, -0.0005, 0], [0.026, 0.0016, 0.074], { tint: DARK });
      lamp(s, f, 0.019, 0.062, HANGAR.patrol, [0, 0.0016, 0]);
      for (const d of [-1, 1]) slabAt(s, f, [0, -0.0005, d * 0.012], [0.019, 0.0034, 0.0025], { tint: DARK });
    }
  }
  windowRow(s, rand, sponson, 3, 0.5, -0.185, 0.05, 0.009, [0.0055, 0.004], light, 0.6);
  windowRow(s, rand, sponson, 1, 0.5, -0.185, 0.05, 0.009, [0.006, 0.004], light, 0.45);

  // Windows in the trenches, along the upper chamfers and on the lower sides ahead of the sponsons.
  windowRow(s, rand, main, 2, 0.5, -0.262, 0.215, 0.0095, (z) => [main.width(2, z) * 0.6, 0.0042], light, 0.7);
  for (const u of [0.35, 0.7]) windowRow(s, rand, main, 5, u, -0.255, 0.18, 0.011, [0.0055, 0.0042], light, 0.45);
  windowRow(s, rand, main, 0, 0.5, 0.105, 0.2, 0.0095, [0.007, 0.0045], light, 0.6);

  // Twin turrets above and below the hull, small ones on the bow; a dish.
  turrets.push(turret(s, main.spot(6, 0.5, 0.1), 0.026, -0.7));
  turrets.push(turret(s, house.spot(1, 0.5, -0.17), 0.026, -0.7));
  turrets.push(turret(s, main.spot(14, 0.5, 0.03), 0.024, 0.7));
  turrets.push(turret(s, mirror(house.spot(1, 0.5, -0.15), 1), 0.024, 0.7));
  const bowGun = bow.spot(2, 0.14, 0.4);
  turret(s, bowGun, 0.014, 0.5);
  turrets.push(turret(s, mirror(bowGun), 0.014, -0.5));
  const dish = main.spot(6, 0.5, 0.17);
  place(s, dish, new THREE.CylinderGeometry(0.003, 0.004, 0.014, 6).translate(0, 0.007, 0));
  place(s, dish, new THREE.CylinderGeometry(0.016, 0.004, 0.006, 12).rotateX(0.5).rotateZ(0.5).translate(0, 0.017, 0));

  // Plating and machinery all over.
  plating(s, rand, main, 5, 44, -0.26, 0.2);
  plating(s, rand, main, 6, 30, -0.26, 0.2);
  plating(s, rand, main, 0, 16, 0.1, 0.2);
  plating(s, rand, main, 15, 36, -0.26, 0.2);
  plating(s, rand, main, 14, 24, -0.26, 0.2);
  plating(s, rand, aft, 0, 26, -0.468, -0.34, 0, 0.18);
  plating(s, rand, aft, 0, 26, -0.468, -0.34, 0.82, 1);
  plating(s, rand, aft, 1, 26, -0.468, -0.34);
  plating(s, rand, aft, 2, 24, -0.468, -0.34);
  plating(s, rand, aft, 7, 26, -0.468, -0.34);
  plating(s, rand, aft, 6, 24, -0.468, -0.34);
  plating(s, rand, bow, 2, 26, 0.37, 0.46);
  plating(s, rand, bow, 6, 16, 0.37, 0.46);
  greebling(s, rand, main, 5, 56, -0.26, 0.2);
  greebling(s, rand, main, 6, 36, -0.04, 0.2, 0.1, 0.9);
  greebling(s, rand, house, 1, 30, -0.24, -0.06);
  greebling(s, rand, main, 15, 36, -0.26, 0.2);
  greebling(s, rand, main, 14, 26, -0.26, 0.2);
  greebling(s, rand, aft, 0, 24, -0.468, -0.3, 0, 0.16);
  greebling(s, rand, aft, 0, 24, -0.468, -0.3, 0.84, 1);
  greebling(s, rand, aft, 1, 30, -0.468, -0.3);
  greebling(s, rand, aft, 2, 28, -0.468, -0.3, 0.08, 0.4);
  greebling(s, rand, aft, 7, 28, -0.468, -0.3);
  greebling(s, rand, aft, 6, 20, -0.468, -0.3, 0.08, 0.4);
  greebling(s, rand, bow, 2, 26, 0.37, 0.46, 0.1, 0.9);
  greebling(s, rand, sponson, 4, 18, -0.18, 0.05);

  return { ...s.build(length), turrets, nozzles };
}
