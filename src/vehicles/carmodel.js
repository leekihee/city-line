// Vehicles built in code. The body is lofted through cross-sections sampled from continuous profiles
// (sill, belt line, roof, width), so it has a shoulder, a glasshouse that tapers in, wheel arches cut by
// lifting the sill over each wheel, and rounded ends. Every vertex carries aPart so one material paints
// it: body colour, glass, black trim, chrome, lamps.
// Local frame: +Z forward, +Y up, +X is the car's left; the origin is on the ground under the centre.
import * as THREE from 'three/webgpu';
import {
  attribute, vec3, float, floor, abs, select, uniform, positionLocal, smoothstep, fwidth, max, min, mix,
  normalize, positionWorld, cameraPosition, normalWorld, reflect, dot, pow, fract, vec2,
} from 'three/tsl';
import { GeoBuilder } from '../city/builder.js';
import { lin, lerp, smoothstep as ss, clamp } from '../core/math.js';

export const PART = { PAINT: 0, GLASS: 1, BLACK: 2, CHROME: 3, HEAD: 4, TAIL: 5, INTERIOR: 6, TAXI: 7, PLATE: 8, LINER: 9, DRL: 10, SCREEN: 11, CALIPER: 12, BED: 13, DISC: 14, WHITE: 15 };

/** Piecewise-smooth curve through [z, value] points (Catmull-Rom on a sorted table). */
function curve(points) {
  return (z) => {
    if (z <= points[0][0]) return points[0][1];
    const n = points.length;
    if (z >= points[n - 1][0]) return points[n - 1][1];
    let i = 0;
    while (points[i + 1][0] < z) i++;
    const p0 = points[Math.max(0, i - 1)][1], p1 = points[i][1], p2 = points[i + 1][1], p3 = points[Math.min(n - 1, i + 2)][1];
    const t = (z - points[i][0]) / (points[i + 1][0] - points[i][0]);
    return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
  };
}

// Each spec: length, half width, ride height, wheels, the side profiles, the glasshouse, and where the
// lamps, grille and plates are painted on the body (lamp: style, height, half height, x range).
const SPECS = {
  sedan: {
    // a mid-size saloon: 4.75 m on a 2.8 m wheelbase, a short deck and a cabin that runs into a fastback
    // (the 4.9 m body with a flat, low glasshouse from axle to axle read as a limousine)
    L: 4.75, hw: 0.93, clearance: 0.3, wheelR: 0.345, wheelbase: [-1.38, 1.42], track: 0.76, tumble: 0.72,
    belt: [[-2.375, 0.86], [-2.22, 0.96], [-1.8, 0.99], [-1.1, 0.98], [0.4, 0.96], [1.15, 0.92], [1.95, 0.85], [2.375, 0.7]],
    sill: [[-2.375, 0.44], [-2.22, 0.34], [-1.85, 0.3], [1.85, 0.3], [2.22, 0.32], [2.375, 0.4]],
    width: [[-2.375, 0.8], [-2.17, 0.9], [-1.55, 0.93], [1.55, 0.93], [2.12, 0.9], [2.375, 0.8]],
    cabin: { rearBase: -1.86, roofStart: -0.72, roofEnd: 0.22, wsBase: 1.1, roof: 1.47 },
    lamp: { style: 'strip', y: 0.72, h: 0.032, x0: 0.3, x1: 0.88 }, drlBar: 0.79,
    grille: { y0: 0.47, y1: 0.63, hw: 0.48 }, intake: 0.46,
    tail: { style: 'bar', y: 0.9, h: 0.03 }, plateF: 0.53, plateR: 0.62,
    pillars: { b: [0.0], c: -1.02 },
  },
  hatch: {
    L: 4.2, hw: 0.9, clearance: 0.3, wheelR: 0.325, wheelbase: [-1.27, 1.3], track: 0.725, tumble: 0.75,
    belt: [[-2.1, 0.95], [-1.9, 0.97], [-1.0, 0.96], [0.6, 0.92], [1.4, 0.86], [2.1, 0.68]],
    sill: [[-2.1, 0.38], [-1.9, 0.3], [1.7, 0.3], [2.1, 0.4]],
    width: [[-2.1, 0.84], [-1.9, 0.89], [-1.2, 0.9], [1.4, 0.9], [1.9, 0.86], [2.1, 0.78]],
    // the windscreen starts well behind the front axle: with its foot over the axle it read as a people carrier
    cabin: { rearBase: -2.0, roofStart: -1.4, roofEnd: 0.12, wsBase: 0.93, roof: 1.45, fall: 0.08 },
    lamp: { style: 'strip', y: 0.74, h: 0.026, x0: 0.4, x1: 0.83 },
    grille: { y0: 0.44, y1: 0.58, hw: 0.4 }, intake: 0.32,
    tail: { style: 'pair', y: 0.99, h: 0.045, x0: 0.42 }, plateF: 0.36, plateR: 0.7,
    pillars: { b: [0.02], c: -1.1 }, spoiler: true,
  },
  suv: {
    L: 4.8, hw: 0.965, clearance: 0.42, wheelR: 0.39, wheelbase: [-1.43, 1.43], track: 0.79, tumble: 0.8, cladding: true, rails: true,
    belt: [[-2.4, 1.1], [-2.2, 1.15], [-1.0, 1.14], [0.6, 1.11], [1.5, 1.06], [2.15, 0.97], [2.4, 0.8]],
    sill: [[-2.4, 0.5], [-2.2, 0.43], [2.1, 0.43], [2.4, 0.52]],
    width: [[-2.4, 0.88], [-2.2, 0.95], [-1.6, 0.965], [1.6, 0.965], [2.2, 0.93], [2.4, 0.84]],
    cabin: { rearBase: -2.34, roofStart: -1.86, roofEnd: 0.42, wsBase: 1.36, roof: 1.73 },
    lamp: { style: 'split', y: 0.9, h: 0.018, x0: 0.36, x1: 0.88, lowY: 0.72, lowH: 0.026 },
    grille: { y0: 0.54, y1: 0.8, hw: 0.52 }, intake: 0.44,
    tail: { style: 'bar', y: 1.14, h: 0.028 }, plateF: 0.5, plateR: 0.78,
    pillars: { b: [0.02, -1.0], black: true },
  },
  van: {
    L: 5.15, hw: 0.99, clearance: 0.36, wheelR: 0.36, wheelbase: [-1.6, 1.62], track: 0.81, tumble: 0.93,
    belt: [[-2.575, 1.1], [-2.45, 1.2], [0.8, 1.19], [1.7, 1.1], [2.3, 0.99], [2.575, 0.82]],
    sill: [[-2.575, 0.5], [-2.45, 0.42], [2.35, 0.42], [2.575, 0.5]],
    width: [[-2.575, 0.92], [-2.4, 0.99], [2.2, 0.99], [2.575, 0.88]],
    cabin: { rearBase: -2.56, roofStart: -2.48, roofEnd: 1.12, wsBase: 1.85, roof: 1.95 },
    lamp: { style: 'strip', y: 0.92, h: 0.032, x0: 0.48, x1: 0.92 }, drlBar: 0.97,
    grille: { y0: 0.56, y1: 0.78, hw: 0.5 }, intake: 0.42, slider: true,
    tail: { style: 'pillar', y: 1.15, h: 0.32, x0: 0.82 }, plateF: 0.46, plateR: 0.66,
    pillars: { b: [0.15, -1.05], black: true },
  },
  // a cab-over one-tonne truck: this is the cab only, set forward on a chassis with a drop-side bed
  truck: {
    L: 1.9, hw: 0.85, clearance: 0.45, wheelR: 0.33, wheelbase: [0.15], track: 0.72, tumble: 0.9, offset: 1.6,
    belt: [[-0.95, 1.22], [0.6, 1.2], [0.95, 1.12]],
    sill: [[-0.95, 0.44], [0.95, 0.42]],     // down to the wheel, which the arch then wraps
    width: [[-0.95, 0.84], [0.8, 0.85], [0.95, 0.8]],
    cabin: { rearBase: -0.96, roofStart: -0.93, roofEnd: 0.42, wsBase: 0.86, roof: 2.0 },
    lamp: { style: 'strip', y: 0.84, h: 0.05, x0: 0.5, x1: 0.8 },
    grille: { y0: 0.74, y1: 0.94, hw: 0.36 }, intake: 0.5,
    tail: null, plateF: null, plateR: null,
    pillars: { b: [], c: 1.1 },       // (in the truck's frame: the cab sits 1.6 m forward)
  },
};
SPECS.taxi = SPECS.sedan;
export const BODY = SPECS;

const RIGHT = 13;   // ring points on one side, bottom centre to roof centre

/** Builds the body loft. Returns { geo, parts } (parts per vertex). step: metres between sections. */
function body(spec, step) {
  const belt = curve(spec.belt), sill = curve(spec.sill), width = curve(spec.width);
  const c = spec.cabin;
  const roofAt = (z, b) => {
    if (z <= c.rearBase || z >= c.wsBase) return b;
    if (z < c.roofStart) { const t = (z - c.rearBase) / (c.roofStart - c.rearBase); return lerp(b, c.roof - (c.fall ?? 0), Math.sin(t * Math.PI / 2) ** 0.8); }
    if (z > c.roofEnd) { const t = (c.wsBase - z) / (c.wsBase - c.roofEnd); return lerp(b, c.roof, Math.sin(t * Math.PI / 2) ** 0.9); }
    const t = (z - c.roofStart) / (c.roofEnd - c.roofStart);
    // (a hatch's roof falls away toward the back rather than running flat to the tail)
    return c.roof + Math.sin(t * Math.PI) * 0.02 - (1 - t) ** 1.5 * (c.fall ?? 0);
  };
  // the sill lifts into an arch over each wheel
  const archAt = (z) => {
    let y = 0;
    for (const wz of spec.wheelbase) {
      const r = spec.wheelR + 0.05, d = z - wz;
      if (Math.abs(d) < r) y = Math.max(y, spec.wheelR + Math.sqrt(r * r - d * d) * 0.98);
    }
    return y;
  };

  const half = spec.L / 2;
  const zs = [];
  for (let z = -half; z < half - 1e-6; z += step) zs.push(z);
  zs.push(half);
  // denser near the ends and arches for smooth rounding
  const pos = [], parts = [], idx = [];
  for (const z of zs) {
    const end = Math.max(0, Math.abs(z) - (half - 0.22)) / 0.22;          // 0 → 1 over the last 22 cm
    const round = Math.sqrt(Math.max(0.0, 1 - end * end));
    const b = belt(z);
    const yb0 = Math.max(sill(z), archAt(z));
    // over a wheel the arch's edge stands out to the full width, so the tyre sits under it rather than
    // outboard of a body that curls in beneath it
    const arch = ss(sill(z) + 0.02, sill(z) + 0.12, archAt(z));
    const yb = lerp(yb0, (yb0 + b) / 2, end * end * 0.3);
    const bt = lerp(b, (yb0 + b) / 2 + 0.05, end * end * 0.35);
    const roof = Math.max(bt, roofAt(z, bt));
    const hw = width(z) * Math.max(0.35, round);
    const gw = hw * 0.9, rw = hw * (spec.tumble ?? 0.73);
    const cabin = roof - bt > 0.03;
    const flatRoof = z > c.roofStart + 0.06 && z < c.roofEnd - 0.06;
    // the flank: a lower door tucked in a little, then the character line (the widest, sharpest edge, where
    // the light breaks), rising gently toward the tail, and the shoulder above it turning in to the glass
    const fl = bt - yb;
    const rise = (spec.crease ?? 0.04) * (1 - (z + half) / spec.L);
    const cy = Math.min(bt - 0.1, yb + fl * 0.6 + rise);
    const pts = [
      [0, yb, 0], [hw * lerp(0.8, 0.955, arch), yb, 0], [hw * lerp(0.975, 0.99, arch), yb + 0.07, 0], [hw * 0.978, lerp(yb + 0.07, cy, 0.5), 0],
      [hw, cy, 0], [hw * 0.978, Math.min(cy + 0.025, bt - 0.08), 0],
      [hw * 0.972, bt - 0.075, 0], [hw * 0.952, bt - 0.012, 0], [gw, bt + 0.008, cabin ? 1 : 0],
      [lerp(gw, rw, 0.55) + 0.01, lerp(bt, roof, 0.55), cabin ? 1 : 0], [rw, roof - 0.035, 0],
      [rw * 0.55, roof - 0.004, cabin && !flatRoof ? 1 : 0], [0, roof, cabin && !flatRoof ? 1 : 0],
    ];
    const ring = pts.concat(pts.slice(1, RIGHT - 1).reverse().map(([x, y, p]) => [-x, y, p]));
    for (const [x, y, p] of ring) { pos.push(x, y, z); parts.push(p); }
  }
  const R = RIGHT * 2 - 2;
  for (let i = 0; i < zs.length - 1; i++) {
    for (let k = 0; k < R; k++) {
      const a = i * R + k, b2 = i * R + ((k + 1) % R), c2 = a + R, d = b2 + R;
      idx.push(a, b2, d, a, d, c2);
    }
  }
  // end caps: their own copy of the last ring, all paint, so no glass shades across the flat end
  for (const [si, flip] of [[0, true], [zs.length - 1, false]]) {
    const first = pos.length / 3;
    let cy = 0;
    for (let k = 0; k < R; k++) {
      const v = (si * R + k) * 3;
      pos.push(pos[v], pos[v + 1], pos[v + 2]);
      parts.push(0);
      cy += pos[v + 1];
    }
    const centre = pos.length / 3;
    pos.push(0, cy / R, zs[si]);
    parts.push(0);
    for (let k = 0; k < R; k++) {
      const a = first + k, b2 = first + ((k + 1) % R);
      if (flip) idx.push(centre, b2, a); else idx.push(centre, a, b2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return { geo, parts, belt, roofAt, width };
}

const M = new THREE.Matrix4();
const box = (B, x, y, z, sx, sy, sz, part, rotY = 0) => {
  const m = new THREE.Matrix4().makeRotationY(rotY).setPosition(x, y, z);
  B.geometry(new THREE.BoxGeometry(sx, sy, sz), m, { aPart: part });
};

/** Which alloy each body wears. */
export const WHEEL_STYLE = { sedan: 'twin', taxi: 'five', hatch: 'five', suv: 'six', van: 'steel', truck: 'steel', bus: 'steel' };

/** One spoke from the hub out to the rim, on the face at x = 0 looking along +sx: it widens toward the rim
 *  and its hub end stands proud, so the face is dished and catches light along each spoke. */
function spokeGeometry(rimR, sx, hubW, rimW, dish, thick = 0.028) {
  const g = new THREE.BoxGeometry(thick, 1, 1, 1, 2, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) + 0.5;                                   // 0 at the hub, 1 at the rim
    p.setY(i, lerp(rimR * 0.2, rimR * 0.97, t));
    p.setZ(i, p.getZ(i) * lerp(hubW, rimW, t * t) * rimR);
    p.setX(i, p.getX(i) + sx * dish * (1 - t));
  }
  g.computeVertexNormals();
  return g;
}

/**
 * A wheel at the origin, axle along X: rounded tyre with a sidewall, and the alloy for its style (see
 * WHEEL_STYLE). faces: which sides carry the alloy (+1, -1); a traffic car shows only the outer face, so
 * it builds one wheel per side and leaves the inner face a dark disc. detail: the hero's, rounder, with a
 * brake disc and caliper behind the spokes. Traffic wheels do not spin, so every style reads standing still.
 */
export function wheelGeometry(r, w, detail = true, caliper = true, style = 'twin', faces = [-1, 1]) {
  const B = new GeoBuilder({ aPart: 1 });
  const prof = [];
  const sidewall = r * (style === 'steel' ? 0.36 : 0.3);
  const steps = detail ? 8 : 4;
  for (let i = 0; i <= steps; i++) {
    const a = -Math.PI / 2 + (i / steps) * Math.PI;
    prof.push(new THREE.Vector2(r - sidewall * 0.5 + Math.cos(a) * sidewall * 0.5, (Math.sin(a) * w) / 2));
  }
  const tyre = new THREE.LatheGeometry(prof, detail ? 32 : 18).rotateZ(Math.PI / 2);
  B.geometry(tyre, M.identity(), { aPart: PART.BLACK });
  const rimR = r - sidewall * 0.95;
  const seg = detail ? 28 : 16;
  const face = new THREE.CylinderGeometry(rimR, rimR, w * 0.86, seg, 1, true).rotateZ(Math.PI / 2);
  B.geometry(face, M.identity(), { aPart: PART.BLACK });
  const at = (sx, d) => M.makeTranslation(sx * w * d, 0, 0);
  for (const sx of [-1, 1]) {
    // the dark well behind the spokes (and all there is on a face that is not shown)
    const disc = new THREE.CircleGeometry(rimR * 0.98, seg).rotateY(sx * Math.PI / 2);
    B.geometry(disc, at(sx, 0.2), { aPart: PART.BLACK });
    if (!faces.includes(sx)) continue;
    // rim lip, in satin gunmetal (polished chrome caught a low sun as a glowing ring round the tyre)
    const lip = new THREE.TorusGeometry(rimR * 0.97, 0.016, 4, detail ? 32 : 18).rotateY(Math.PI / 2);
    B.geometry(lip, at(sx, 0.4), { aPart: PART.DISC });
    // brake disc behind the spokes
    if (style !== 'steel') {
      const rotor = detail
        ? new THREE.CylinderGeometry(rimR * 0.68, rimR * 0.68, 0.03, 28).rotateZ(Math.PI / 2)
        : new THREE.RingGeometry(rimR * 0.3, rimR * 0.68, 14).rotateY(sx * Math.PI / 2);
      B.geometry(rotor, at(sx, 0.24), { aPart: PART.DISC });
    }
    if (detail && caliper && style !== 'steel') {
      // a compact caliper hugging the disc's edge, rounded so it does not read as a red tile
      const cal = new THREE.CapsuleGeometry(rimR * 0.1, rimR * 0.22, 3, 8).scale(0.55, 1, 1);
      cal.translate(0, rimR * 0.66, 0).rotateX(-0.6);
      B.geometry(cal, at(sx, 0.27), { aPart: PART.CALIPER });
    }
    const spokes = (n, hubW, rimW, dish, part = PART.CHROME, twist = 0, pair = 0) => {
      for (let k = 0; k < n; k++) for (const s of pair ? [-1, 1] : [0]) {
        const g = spokeGeometry(rimR, sx, hubW, rimW, dish).rotateX((k / n) * Math.PI * 2 + twist + s * pair);
        B.geometry(g, at(sx, 0.36), { aPart: part });
      }
    };
    const hub = (rad, nuts) => {
      const cap = new THREE.CylinderGeometry(rimR * rad * 0.8, rimR * rad, 0.05, 12).rotateZ(-sx * Math.PI / 2);
      B.geometry(cap, at(sx, 0.42), { aPart: PART.CHROME });
      const badge = new THREE.CircleGeometry(rimR * rad * 0.5, 10).rotateY(sx * Math.PI / 2);
      B.geometry(badge, M.makeTranslation(sx * (w * 0.42 + 0.026), 0, 0), { aPart: PART.BLACK });
      for (let k = 0; k < nuts; k++) {
        const a = (k / nuts) * Math.PI * 2 + Math.PI / nuts;
        const nut = new THREE.CylinderGeometry(0.011, 0.011, 0.03, 6).rotateZ(Math.PI / 2).translate(0, rimR * (rad + 0.08), 0).rotateX(a);
        B.geometry(nut, at(sx, 0.43), { aPart: PART.BLACK });
      }
    };
    if (style === 'twin') {
      // five pairs of slim spokes, close at the hub and parting toward the rim
      spokes(5, 0.1, 0.15, 0.025, PART.CHROME, 0, 0.12);
      hub(0.2, detail ? 5 : 0);
    } else if (style === 'five') {
      // five broad spokes that flare out to the rim, over a darker inner face
      spokes(5, 0.12, 0.34, 0.03);
      hub(0.22, detail ? 5 : 0);
    } else if (style === 'six') {
      // six chunky spokes, each with a dark pocket down its middle
      spokes(6, 0.14, 0.24, 0.035);
      for (let k = 0; k < 6; k++) {
        const g = spokeGeometry(rimR * 0.92, sx, 0.04, 0.08, 0.035, 0.03).rotateX((k / 6) * Math.PI * 2);
        B.geometry(g, at(sx, 0.375), { aPart: PART.DISC });
      }
      hub(0.24, detail ? 6 : 0);
    } else {
      // a steel wheel: a pressed silver dish with a ring of vent holes and a plain hub with its nuts
      const dish = new THREE.CylinderGeometry(rimR * 0.74, rimR * 0.95, 0.05, seg, 1, true).rotateZ(-sx * Math.PI / 2);
      B.geometry(dish, at(sx, 0.34), { aPart: PART.BED });
      const plate = new THREE.CircleGeometry(rimR * 0.75, seg).rotateY(sx * Math.PI / 2);
      B.geometry(plate, M.makeTranslation(sx * (w * 0.34 + 0.025), 0, 0), { aPart: PART.BED });
      for (let k = 0; k < 8; k++) {
        const hole = new THREE.CircleGeometry(rimR * 0.07, 8).rotateY(sx * Math.PI / 2).translate(0, rimR * 0.55, 0).rotateX((k / 8) * Math.PI * 2);
        B.geometry(hole, M.makeTranslation(sx * (w * 0.34 + 0.027), 0, 0), { aPart: PART.BLACK });
      }
      const boss = new THREE.CylinderGeometry(rimR * 0.2, rimR * 0.24, 0.05, 10).rotateZ(-sx * Math.PI / 2);
      B.geometry(boss, at(sx, 0.4), { aPart: PART.DISC });
      for (let k = 0; k < (detail ? 8 : 6); k++) {
        const n = detail ? 8 : 6;
        const nut = new THREE.CylinderGeometry(0.014, 0.014, 0.03, 6).rotateZ(Math.PI / 2).translate(0, rimR * 0.32, 0).rotateX((k / n) * Math.PI * 2);
        B.geometry(nut, M.makeTranslation(sx * (w * 0.34 + 0.03), 0, 0), { aPart: PART.CHROME });
      }
    }
  }
  return B.build();
}

/** Geometry for one vehicle type. kind: sedan | hatch | suv | taxi | van | truck | bus. */
export function buildVehicle(kind, { hero = false, wheels = true } = {}) {
  const B = new GeoBuilder({ aPart: 1 });
  if (kind === 'bus') return buildBus(B);
  const spec = SPECS[kind];
  const off = spec.offset ?? 0;
  const lofted = body(spec, hero ? 0.05 : 0.11);
  B.geometry(lofted.geo, M.makeTranslation(0, 0, off), (i) => ({ aPart: lofted.parts[i] }));
  const c = spec.cabin;
  const hw = spec.hw;

  // Lamps, grille and plates are painted onto the body by the material; here only what stands proud.
  for (const sx of [-1, 1]) {
    // mirrors on short arms at the base of the A-pillar: a body-colour shell, a dark glass face
    const mz = c.wsBase - 0.32, my = lofted.belt(mz) + 0.13;
    // the shell is a half-egg domed forward; the glass closes its open back, so nothing pokes through
    const shell = new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).scale(0.095, 0.065, 0.11);
    B.geometry(shell, M.makeTranslation(sx * (lofted.width(mz) + 0.1), my, mz - 0.07 + off), { aPart: PART.PAINT });
    box(B, sx * (lofted.width(mz) + 0.1), my, mz - 0.074 + off, 0.172, 0.112, 0.008, PART.CHROME);
    box(B, sx * (lofted.width(mz) + 0.02), my - 0.04, mz + 0.02 + off, 0.1, 0.03, 0.06, PART.BLACK);
    // a side repeater lamp in the mirror
    box(B, sx * (lofted.width(mz) + 0.165), my - 0.035, mz - 0.03 + off, 0.03, 0.015, 0.06, PART.DRL);
    // door handles, flush
    if (kind !== 'truck') for (const dz of kind === 'van' ? [0.9, -0.9] : [0.55, -0.55]) box(B, sx * (lofted.width(dz) + 0.004), lofted.belt(dz) - 0.12, dz, 0.018, 0.022, 0.16, PART.CHROME);
    // wipers parked along the base of the windscreen
    const wz = c.wsBase - 0.02, wy = lofted.belt(wz) + 0.03;
    box(B, sx * 0.28 - 0.08, wy, wz + off, 0.62, 0.018, 0.02, PART.BLACK, 0);
  }
  // roof rails
  if (spec.rails) for (const sx of [-1, 1]) {
    const z0 = c.roofStart + 0.15, z1 = c.roofEnd - 0.1;
    box(B, sx * lofted.width((z0 + z1) / 2) * spec.tumble * 0.86, c.roof + 0.04, (z0 + z1) / 2, 0.035, 0.035, z1 - z0, PART.CHROME);
    for (const z of [z0, z1]) box(B, sx * lofted.width(z) * spec.tumble * 0.86, c.roof + 0.015, z, 0.04, 0.03, 0.1, PART.BLACK);
  }
  // shark-fin aerial at the back of the roof
  if (kind !== 'truck') {
    const fin = new THREE.ConeGeometry(0.035, 0.07, 4, 1).scale(1, 1, 3).rotateY(Math.PI / 4);
    B.geometry(fin, M.makeTranslation(0, c.roof + 0.03, c.roofStart + 0.12), { aPart: PART.PAINT });
  }
  // underbody, and twin exhaust tips under the rear bumper
  if (kind !== 'truck') {
    // (between the wheels, so it does not show as a black shelf inside the arches)
    box(B, 0, spec.clearance + 0.06, 0, (spec.track - 0.16) * 2, 0.12, spec.L - 1.2, PART.BLACK);
    for (const sx of kind === 'sedan' || kind === 'suv' ? [-1, 1] : [1]) {
      const pipe = new THREE.CylinderGeometry(0.04, 0.04, 0.16, 10).rotateX(Math.PI / 2);
      B.geometry(pipe, M.makeTranslation(sx * 0.55, spec.clearance + 0.04, -spec.L / 2 + 0.12), { aPart: PART.CHROME });
    }
  }
  // a roof spoiler over the hatch glass
  if (spec.spoiler) {
    const z = c.roofStart - 0.02;
    const lip = new THREE.BoxGeometry(lofted.width(z) * spec.tumble * 1.9, 0.03, 0.24).rotateX(0.14);
    B.geometry(lip, M.makeTranslation(0, lofted.roofAt(z, lofted.belt(z)) - 0.004, z - 0.06), { aPart: PART.PAINT });
  }
  // the sliding door's rail along the rear quarter, under the windows
  if (spec.slider) for (const sx of [-1, 1]) {
    const z0 = -1.05, z1 = -2.3, zm = (z0 + z1) / 2;
    box(B, sx * (lofted.width(zm) + 0.006), lofted.belt(zm) - 0.02, zm, 0.014, 0.025, Math.abs(z1 - z0), PART.BLACK);
  }
  if (kind === 'taxi') {
    box(B, 0, c.roof + 0.1, -0.35, 0.55, 0.17, 0.2, PART.TAXI);
    box(B, 0, c.roof + 0.015, -0.35, 0.6, 0.03, 0.24, PART.BLACK);
  }
  if (kind === 'truck') truckChassis(B, spec);

  if (wheels) {
    // one wheel per side, with the alloy only on its outer face
    const ww = kind === 'truck' ? 0.2 : 0.235;
    const wg = [-1, 1].map((sx) => wheelGeometry(spec.wheelR, ww, hero, true, WHEEL_STYLE[kind], [sx]));
    const zs = kind === 'truck' ? [1.75, -1.25] : spec.wheelbase;
    for (const z of zs) for (const sx of [-1, 1]) {
      const g = wg[(sx + 1) / 2];
      B.geometry(g, M.makeTranslation(sx * spec.track, spec.wheelR, z), (i) => ({ aPart: g.attributes.aPart.getX(i) }));
    }
  }
  return B.build();
}

/** The truck behind its cab: ladder chassis, a low flat bed with ribbed aluminium drop sides, a guard
 *  frame behind the cab, mudguards over the rear wheels and an under-run bar with the lamps. */
function truckChassis(B, spec) {
  const bedZ0 = -2.55, bedZ1 = 0.62, bw = 0.86, frameTop = 0.66, bedY = frameTop + 0.04;
  const len = bedZ1 - bedZ0, mid = (bedZ0 + bedZ1) / 2;
  // frame rails and cross members, under the bed and tucked under the cab
  for (const sx of [-1, 1]) box(B, sx * 0.4, frameTop - 0.08, -0.55, 0.1, 0.16, 4.5, PART.BLACK);
  for (let z = bedZ0 + 0.2; z < bedZ1; z += 0.8) box(B, 0, frameTop - 0.08, z, 0.8, 0.12, 0.08, PART.BLACK);
  // the bed floor sits on the frame, its edge trimmed in dark steel
  box(B, 0, bedY, mid, bw * 2, 0.08, len, PART.BED);
  box(B, 0, bedY - 0.07, mid, bw * 2 + 0.02, 0.06, len, PART.BLACK);
  // drop sides: two panels a side between posts, each pressed with ribs, a rail along the top
  const sideH = 0.4, y0 = bedY + 0.04, yc = y0 + sideH / 2;
  const panelZ = [bedZ0, (bedZ0 + bedZ1) / 2, bedZ1];
  for (const sx of [-1, 1]) {
    box(B, sx * bw, yc, mid, 0.04, sideH, len, PART.BED);
    for (const y of [y0 + 0.1, y0 + 0.2, y0 + 0.3]) box(B, sx * (bw + 0.022), y, mid, 0.012, 0.03, len - 0.06, PART.CHROME);
    box(B, sx * bw, y0 + sideH + 0.015, mid, 0.07, 0.03, len + 0.02, PART.CHROME);
    for (const z of panelZ) box(B, sx * (bw + 0.01), yc, z, 0.05, sideH + 0.04, 0.06, PART.BLACK);
    // latches and rope hooks
    for (const z of [bedZ0 + 0.7, mid + 0.3, bedZ1 - 0.5]) box(B, sx * (bw + 0.03), y0 + 0.06, z, 0.02, 0.05, 0.07, PART.BLACK);
    // a mudguard arching over the rear wheels, and the side under-run rail
    box(B, sx * spec.track, 0.72, -1.25, 0.3, 0.035, 0.84, PART.BLACK);
    box(B, sx * (spec.track + 0.12), 0.56, -1.25, 0.03, 0.3, 0.84, PART.BLACK);
    box(B, sx * 0.82, 0.48, -0.15, 0.04, 0.06, 1.6, PART.BLACK);
  }
  // tailgate, ribbed like the sides
  box(B, 0, yc, bedZ0, bw * 2, sideH, 0.04, PART.BED);
  for (const y of [y0 + 0.1, y0 + 0.2, y0 + 0.3]) box(B, 0, y, bedZ0 - 0.022, bw * 2 - 0.06, 0.03, 0.012, PART.CHROME);
  // the guard frame behind the cab: two posts, rails and a mesh of bars
  const gY = bedY + 0.04, gH = 0.95;
  for (const sx of [-1, 1]) box(B, sx * (bw - 0.04), gY + gH / 2, bedZ1, 0.06, gH, 0.06, PART.BLACK);
  for (const y of [gY + 0.02, gY + gH]) box(B, 0, y, bedZ1, bw * 2, 0.05, 0.06, PART.BLACK);
  for (let x = -bw + 0.2; x < bw - 0.1; x += 0.16) box(B, x, gY + gH / 2, bedZ1, 0.025, gH, 0.025, PART.BLACK);
  // under-run bar at the back carrying the lamps and the plate
  box(B, 0, 0.46, bedZ0 + 0.05, 1.62, 0.14, 0.1, PART.BLACK);
  for (const sx of [-1, 1]) box(B, sx * 0.62, 0.46, bedZ0 - 0.005, 0.32, 0.1, 0.03, PART.TAIL);
  box(B, 0, 0.6, bedZ0 - 0.01, 0.42, 0.1, 0.02, PART.PLATE);
  // the cab's bumper: tucked up under the face and wrapping round its corners to the front wheels, in
  // satin grey over a black lip, with a pair of fog lamps (a straight bar across stood off it like a crate)
  const bz = 2.5, by = 0.5, bh = 0.22;
  box(B, 0, by, bz, 1.22, bh, 0.14, PART.DISC);
  box(B, 0, by - bh / 2 - 0.03, bz - 0.02, 1.16, 0.06, 0.12, PART.BLACK);
  box(B, 0, by + bh / 2 + 0.004, bz - 0.03, 1.2, 0.012, 0.1, PART.BLACK);       // shadow line under the cab
  for (const sx of [-1, 1]) {
    // the corner turning back, then a short return along the side to the arch
    box(B, sx * 0.68, by, bz - 0.06, 0.2, bh, 0.14, PART.DISC, sx * 0.6);
    box(B, sx * 0.78, by, bz - 0.24, 0.1, bh, 0.24, PART.DISC);
    box(B, sx * 0.68, by - bh / 2 - 0.03, bz - 0.08, 0.18, 0.06, 0.12, PART.BLACK, sx * 0.6);
    const fog = new THREE.CylinderGeometry(0.04, 0.04, 0.02, 12).rotateX(Math.PI / 2);
    B.geometry(fog, M.makeTranslation(sx * 0.46, by - 0.02, bz + 0.072), { aPart: PART.HEAD });
  }
  box(B, 0, by + 0.01, bz + 0.075, 0.42, 0.1, 0.02, PART.PLATE);
}

/** Where the hero's mirror glasses are (car frame), for the live mirror images: matrix, size, facing -Z. */
export function mirrorPanels(kind = 'sedan') {
  const spec = SPECS[kind];
  const off = spec.offset ?? 0;
  const width = curve(spec.width), belt = curve(spec.belt);
  const mz = spec.cabin.wsBase - 0.32, my = belt(mz) + 0.13;
  const out = [];
  for (const sx of [1, -1]) {
    out.push({ side: sx, matrix: new THREE.Matrix4().makeTranslation(sx * (width(mz) + 0.1), my, mz - 0.074 - 0.0048 + off), w: 0.164, h: 0.104 });
  }
  out.push({ side: 0, matrix: rearMirrorMatrix(spec).multiply(new THREE.Matrix4().makeTranslation(0, 0, -0.0238)), w: 0.208, h: 0.045 });
  return out;
}
const rearMirrorMatrix = (spec) => new THREE.Matrix4().compose(new THREE.Vector3(0, spec.cabin.roof - 0.13, spec.cabin.roofEnd + 0.06),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(0.12, -0.22, 0)), new THREE.Vector3(1, 1, 1));

/** The cabin as seen from the driver's seat: the inside of the body shell, dash, wheel, seats. */
export function buildInterior(kind = 'sedan') {
  const spec = SPECS[kind];
  const lofted = body(spec, 0.06);
  const B = new GeoBuilder({ aPart: 1 });
  // the shell turned inside out, without its glass: headliner, pillars and door cards
  const g = lofted.geo;
  const pos = g.attributes.position, nrm = g.attributes.normal, index = g.index;
  const keep = [];
  for (let t = 0; t < index.count; t += 3) {
    const a = index.getX(t), b = index.getX(t + 1), c = index.getX(t + 2);
    if (lofted.parts[a] === 1 || lofted.parts[b] === 1 || lofted.parts[c] === 1) continue;
    keep.push(a, c, b);
  }
  const map = new Map();
  const vi = (i) => {
    if (map.has(i)) return map.get(i);
    const y = pos.getY(i);
    const part = y > lofted.belt(pos.getZ(i)) + 0.05 ? PART.LINER : PART.INTERIOR;
    const v = B.vertex(pos.getX(i) * 0.985, y - 0.01, pos.getZ(i) * 0.99, -nrm.getX(i), -nrm.getY(i), -nrm.getZ(i), { aPart: part });
    map.set(i, v);
    return v;
  };
  for (let t = 0; t < keep.length; t += 3) B.tri(vi(keep[t]), vi(keep[t + 1]), vi(keep[t + 2]));
  // dashboard: a long padded shelf under the windscreen, with an instrument hood and a screen
  const ws = spec.cabin.wsBase;
  box(B, 0, spec.belt[4][1] - 0.1, ws - 0.42, spec.hw * 1.84, 0.14, 0.5, PART.INTERIOR);
  box(B, 0.38, spec.belt[4][1] - 0.01, ws - 0.62, 0.34, 0.08, 0.14, PART.INTERIOR);
  box(B, -0.06, spec.belt[4][1] + 0.0, ws - 0.66, 0.3, 0.12, 0.02, PART.SCREEN);
  box(B, 0, 0.62, ws - 0.95, 0.24, 0.34, 0.6, PART.INTERIOR);     // centre console
  const rim = new THREE.TorusGeometry(0.185, 0.02, 8, 32).rotateX(-0.36);
  B.geometry(rim, M.makeTranslation(0.38, spec.belt[4][1] + 0.08, ws - 0.72), { aPart: PART.INTERIOR });
  const hubG = new THREE.CylinderGeometry(0.05, 0.06, 0.08, 12).rotateX(Math.PI / 2 - 0.36);
  B.geometry(hubG, M.makeTranslation(0.38, spec.belt[4][1] + 0.08, ws - 0.72), { aPart: PART.INTERIOR });
  for (const sx of [-1, 1]) {
    box(B, sx * 0.4, 0.55, -0.35, 0.5, 0.14, 0.52, PART.INTERIOR);    // seat cushions
    box(B, sx * 0.4, 0.9, -0.62, 0.5, 0.62, 0.12, PART.INTERIOR);     // backs
    box(B, sx * 0.4, 1.28, -0.66, 0.26, 0.18, 0.1, PART.INTERIOR);    // head restraints
    // rear-view mirror
  }
  // rear-view mirror: a rounded housing on a stem from the roof, its glass turned a little towards the driver
  {
    const at = rearMirrorMatrix(spec);
    const housing = new THREE.CapsuleGeometry(0.034, 0.17, 4, 12).rotateZ(Math.PI / 2).scale(1, 1, 0.62);
    B.geometry(housing, at, { aPart: PART.BLACK });
    B.geometry(new THREE.BoxGeometry(0.215, 0.05, 0.004).translate(0, 0, -0.021), at, { aPart: PART.CHROME });
    B.geometry(new THREE.CylinderGeometry(0.011, 0.014, 0.08, 8).translate(0, 0.07, 0.012), at, { aPart: PART.BLACK });
  }
  // pillars: A from the cowl up to the front of the roof, B between the doors, C down to the boot
  const c = spec.cabin;
  // Pillars are swept along a path with a rounded trim section that faces the cabin (flat against the
  // glass behind), tapering from base to top, so from the seat they read as moulded trim, not beams.
  const sweep = (path, inward, w0, w1, d0, d1) => {
    const SEG = 12, pos = [], idx = [];
    const T = new THREE.Vector3(), In = new THREE.Vector3(), S = new THREE.Vector3();
    for (let i = 0; i < path.length; i++) {
      const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)];
      T.subVectors(b, a).normalize();
      In.copy(inward(path[i], i / (path.length - 1)));
      In.addScaledVector(T, -In.dot(T)).normalize();
      S.crossVectors(T, In).normalize();
      const f = i / (path.length - 1);
      const w = lerp(w0, w1, f) / 2, d = lerp(d0, d1, f);
      for (let k = 0; k < SEG; k++) {
        const th = (k / SEG) * Math.PI * 2;
        const c = Math.cos(th), sn = Math.sin(th);
        // the front half a soft rounded bulge, the back half nearly flat against the shell
        const depth = sn > 0 ? Math.pow(sn, 0.7) * d : sn * 0.012;
        const across = Math.sign(c) * Math.pow(Math.abs(c), 0.8) * w;
        pos.push(path[i].x + S.x * across + In.x * depth, path[i].y + S.y * across + In.y * depth, path[i].z + S.z * across + In.z * depth);
      }
    }
    for (let i = 0; i < path.length - 1; i++) for (let k = 0; k < SEG; k++) {
      const a = i * SEG + k, b2 = i * SEG + ((k + 1) % SEG), c2 = a + SEG, d2 = b2 + SEG;
      idx.push(a, d2, b2, a, c2, d2);
    }
    const g2 = new THREE.BufferGeometry();
    g2.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g2.setIndex(idx);
    g2.computeVertexNormals();
    // keep the winding facing out of the tube whichever way the frame turned
    const n = g2.attributes.normal, p0 = new THREE.Vector3(pos[0], pos[1], pos[2]);
    const mid = path[0];
    if (n.count && new THREE.Vector3(n.getX(0), n.getY(0), n.getZ(0)).dot(p0.sub(mid)) < 0) {
      for (let t = 0; t < idx.length; t += 3) { const q = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = q; }
      g2.setIndex(idx);
      g2.computeVertexNormals();
    }
    B.geometry(g2, M.identity(), { aPart: PART.LINER });
  };
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  // the line where the windscreen meets the side glass on the shell, pulled just inside the trim
  const edge = (z, sx) => {
    const bt = lofted.belt(z);
    const y = lofted.roofAt(z, bt) - 0.035;
    return V(sx * lofted.width(z) * (spec.tumble ?? 0.73) * 0.985 - sx * 0.025, y - 0.02, z * 0.99);
  };
  for (const sx of [-1, 1]) {
    // A: follows the curve of the screen from the dash to the roof
    const pathA = [];
    const z0 = c.wsBase - 0.06, z1 = c.roofEnd - 0.03;
    for (let i = 0; i <= 14; i++) {
      const z = lerp(z0, z1, i / 14);
      const e = edge(Math.max(z, c.roofEnd + 0.005), sx);
      if (z < c.roofEnd) e.z = z * 0.99;
      pathA.push(e);
    }
    // its base drops into the dash top
    pathA.unshift(V(pathA[0].x - sx * 0.01, pathA[0].y - 0.08, pathA[0].z + 0.03));
    sweep(pathA, () => V(-sx, -0.55, -0.25), 0.085, 0.065, 0.045, 0.035);
    // a little triangular cover where the pillar meets the dash (the tweeter)
    const tb = pathA[1];
    const tri = new THREE.CylinderGeometry(0.06, 0.06, 0.03, 3).rotateZ(Math.PI / 2).scale(1, 0.75, 1.4);
    B.geometry(tri, M.makeTranslation(tb.x - sx * 0.06, tb.y - 0.02, tb.z - 0.1), { aPart: PART.INTERIOR });
    // B: between the doors, a broad pillar with a seat-belt anchor
    const bz = -0.22;
    const bBot = V(sx * lofted.width(bz) * 0.86, lofted.belt(bz) - 0.02, bz), bTop = V(sx * lofted.width(bz) * 0.72, c.roof - 0.06, bz - 0.04);
    sweep([bBot, bBot.clone().lerp(bTop, 0.5).add(V(sx * 0.01, 0, 0)), bTop], () => V(-sx, 0, 0), 0.17, 0.13, 0.05, 0.04);
    box(B, bTop.x * 0.97 - sx * 0.03, bTop.y - 0.16, bz - 0.04, 0.02, 0.06, 0.05, PART.BLACK);
    // C: down to the boot, wide and sloping
    const cBot = V(sx * lofted.width(c.rearBase) * 0.86, lofted.belt(c.rearBase) + 0.02, c.rearBase + 0.06);
    const cTop = V(sx * lofted.width(c.roofStart) * 0.73, c.roof - 0.06, c.roofStart);
    sweep([cBot, cBot.clone().lerp(cTop, 0.5).add(V(sx * 0.015, 0.02, 0)), cTop], () => V(-sx, -0.2, 0.3), 0.3, 0.22, 0.06, 0.04);
  }
  // the header rail across the top of the windscreen
  const head = [];
  for (let i = 0; i <= 10; i++) {
    const e = edge(c.roofEnd + 0.005, 1);
    head.push(V(lerp(-e.x, e.x, i / 10), c.roof - 0.055 - 0.012 * Math.cos((i / 10 - 0.5) * Math.PI) * -1, (c.roofEnd - 0.02) * 0.99));
  }
  sweep(head, () => V(0, -1, -0.4), 0.09, 0.09, 0.03, 0.03);
  return B.build();
}

// A low-floor city bus, as they run on Korean streets: route colour with a pale roof and skirt, a deep
// windscreen under an amber LED destination board, "rabbit ear" mirrors, two glass doors on the kerb
// side, big side windows on slim black pillars, a gas tank pod on the roof and the engine at the back.
export const BUS = { L: 11.2, W: 2.5, H: 3.12, axles: [-3.55, 3.35], wheelR: 0.5 };
function buildBus(B) {
  const { L, W, H, axles, wheelR } = BUS;
  const bev = 0.1;
  // the side profile (z along, y up) with the wheel arches cut out of it, pushed across the width and
  // rounded on every edge by the bevel (which also grows the outline by `bev`, so it is drawn that much in)
  const z0 = -L / 2 + bev, z1 = L / 2 - bev, yb = 0.32 + bev, yt = H - bev;
  const ra = 0.6 + bev;                     // arch radius once the bevel has grown into it: 0.6
  const sh = new THREE.Shape();
  sh.moveTo(z0, yb + 0.12);
  sh.lineTo(z0 + 0.12, yb);
  for (const za of axles) {
    sh.lineTo(za - ra, yb);
    sh.lineTo(za - ra, wheelR);
    sh.absarc(za, wheelR, ra, Math.PI, 0, true);
    sh.lineTo(za + ra, yb);
  }
  sh.lineTo(z1 - 0.14, yb);
  sh.lineTo(z1, yb + 0.16);
  sh.lineTo(z1, 1.0);
  sh.lineTo(z1 - 0.07, yt - 0.3);
  sh.quadraticCurveTo(z1 - 0.1, yt, z1 - 0.42, yt);
  sh.lineTo(z0 + 0.32, yt);
  sh.quadraticCurveTo(z0 + 0.02, yt, z0, yt - 0.28);
  sh.lineTo(z0, yb + 0.12);
  const depth = W - 2 * bev;
  const shell = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: 3, curveSegments: 14 });
  shell.rotateY(-Math.PI / 2).translate(depth / 2, 0, 0);
  B.geometry(shell, M.identity(), { aPart: PART.PAINT });

  const side = W / 2;
  // side windows: a black band, glass panes on slim pillars; on the kerb side (-X, the bus's right) two doors
  const winY0 = 1.18, winY1 = 2.7;
  const frontDoor = [L / 2 - 1.5, L / 2 - 0.42], midDoor = [-0.95, 0.25];
  for (const sx of [-1, 1]) {
    const zA = -L / 2 + 0.55, zB = L / 2 - 0.42;
    box(B, sx * (side + 0.004), (winY0 + winY1) / 2, (zA + zB) / 2, 0.02, winY1 - winY0, zB - zA, PART.BLACK);
    const doors = sx < 0 ? [frontDoor, midDoor] : [];
    const panes = [];
    for (let z = zA + 0.08; z < zB - 0.2; ) {
      let z2 = Math.min(z + 1.32, zB - 0.08);
      const d = doors.find(([a, b]) => z2 > a - 0.06 && z < b + 0.06);
      if (d) { if (d[0] - 0.08 - z > 0.4) panes.push([z, d[0] - 0.08]); z = d[1] + 0.08; continue; }
      panes.push([z, z2]);
      z = z2 + 0.09;
    }
    for (const [a, b] of panes) box(B, sx * (side + 0.012), (winY0 + winY1) / 2 + 0.02, (a + b) / 2, 0.02, winY1 - winY0 - 0.12, b - a, PART.GLASS);
    for (const [a, b] of doors) {
      // a full-height glass door in two leaves, framed in black
      box(B, sx * (side + 0.006), 1.55, (a + b) / 2, 0.022, 2.42, b - a, PART.BLACK);
      const mid = (a + b) / 2;
      for (const [c, e] of [[a + 0.05, mid - 0.025], [mid + 0.025, b - 0.05]]) {
        box(B, sx * (side + 0.016), 1.56, (c + e) / 2, 0.02, 2.26, e - c, PART.GLASS);
        box(B, sx * (side + 0.02), 1.15, (c + e) / 2, 0.012, 0.035, e - c - 0.06, PART.CHROME);   // push rail
      }
    }
    // the route number in amber beside the front door (or the matching place on the far side)
    box(B, sx * (side + 0.016), 2.5, L / 2 - 1.92, 0.02, 0.24, 0.62, PART.TAXI);
    // side marker lamps along the skirt and a repeater by the front axle
    for (const z of [-3.0, -0.3, 2.4]) box(B, sx * (side + 0.008), 0.62, z, 0.02, 0.05, 0.12, PART.HEAD);
    box(B, sx * (side + 0.01), 0.95, axles[1] + 0.75, 0.02, 0.05, 0.14, PART.DRL);
  }

  // the front: a deep windscreen leaning back with the face, the destination board above it
  const lean = Math.atan2(0.07, yt - 0.3 - 1.0);
  const front = (y, dz) => new THREE.Matrix4().makeRotationX(-lean).setPosition(0, y, L / 2 - (y - 1.0) * Math.tan(lean) + dz);
  // (framed narrower than the face, so the corner pillars and the nose below stay in the livery)
  B.geometry(new THREE.BoxGeometry(W - 0.3, 1.86, 0.02), front(1.98, 0.005), { aPart: PART.BLACK });
  B.geometry(new THREE.BoxGeometry(W - 0.42, 1.52, 0.02), front(1.88, 0.015), { aPart: PART.GLASS });
  B.geometry(new THREE.BoxGeometry(W - 0.62, 0.2, 0.02), front(2.8, 0.018), { aPart: PART.TAXI });
  for (const sx of [-1, 1]) {
    // wipers parked at the foot of the glass
    const wiper = new THREE.BoxGeometry(0.8, 0.025, 0.02).rotateZ(sx * 0.12);
    B.geometry(wiper, front(1.16, 0.03).multiply(new THREE.Matrix4().makeTranslation(sx * 0.48, 0, 0)), { aPart: PART.BLACK });
    // rabbit-ear mirrors: an arm from the roof corner reaching forward, the glass hanging beside the windscreen
    box(B, sx * (side - 0.02), 2.86, L / 2 + 0.08, 0.05, 0.05, 0.5, PART.BLACK);
    const drop = new THREE.BoxGeometry(0.035, 0.42, 0.035).rotateX(-0.25);
    B.geometry(drop, M.makeTranslation(sx * (side - 0.02), 2.66, L / 2 + 0.38), { aPart: PART.BLACK });
    box(B, sx * (side + 0.02), 2.3, L / 2 + 0.42, 0.2, 0.36, 0.08, PART.BLACK);
    box(B, sx * (side + 0.02), 2.3, L / 2 + 0.375, 0.17, 0.32, 0.01, PART.CHROME);
    // lamps in the lower corners, with a running light over each
    box(B, sx * 0.86, 0.66, L / 2 + 0.005, 0.42, 0.13, 0.03, PART.HEAD);
    box(B, sx * 0.86, 0.77, L / 2 + 0.005, 0.42, 0.025, 0.03, PART.DRL);
    // tail lamps, tall at the rear corners
    box(B, sx * 1.0, 1.05, -L / 2 - 0.005, 0.2, 0.6, 0.03, PART.TAIL);
  }
  box(B, 0, 0.48, L / 2 + 0.02, W - 0.1, 0.26, 0.06, PART.BLACK);       // bumpers
  box(B, 0, 0.48, -L / 2 - 0.02, W - 0.1, 0.26, 0.06, PART.BLACK);
  box(B, 0, 0.66, L / 2 + 0.03, 0.52, 0.11, 0.02, PART.PLATE);
  // the back: a small window up high, the engine grille below it, the plate
  box(B, 0, 2.38, -L / 2 - 0.005, W - 0.5, 0.6, 0.02, PART.BLACK);
  box(B, 0, 2.38, -L / 2 - 0.012, W - 0.62, 0.5, 0.02, PART.GLASS);
  for (let y = 0.72; y < 1.5; y += 0.09) box(B, 0, y, -L / 2 - 0.008, 1.3, 0.035, 0.02, PART.BLACK);
  box(B, 0, 1.68, -L / 2 - 0.012, 0.52, 0.11, 0.02, PART.PLATE);
  box(B, 0, 2.82, -L / 2 - 0.012, 1.1, 0.16, 0.02, PART.TAXI);          // route number at the back
  // on the roof: the gas tank pod forward, the air conditioning behind, both with rounded ends
  const pod = (z, len, w, h) => {
    const g = new THREE.CapsuleGeometry(h / 2, len - h, 4, 12).rotateX(Math.PI / 2).scale(w / h, 1, 1);
    B.geometry(g, M.makeTranslation(0, H + h / 2 - 0.04, z), { aPart: PART.WHITE });
  };
  pod(1.0, 4.6, W - 0.5, 0.34);
  pod(-2.9, 1.9, W - 0.9, 0.3);

  // wheels: singles at the front, doubled at the back
  const wg = [-1, 1].map((sx) => wheelGeometry(wheelR, 0.3, false, false, 'steel', [sx]));
  const put = (sx, x, z) => {
    const g = wg[(sx + 1) / 2];
    B.geometry(g, M.makeTranslation(sx * x, wheelR, z), (i) => ({ aPart: g.attributes.aPart.getX(i) }));
  };
  for (const sx of [-1, 1]) {
    put(sx, side - 0.17, axles[1]);
    put(sx, side - 0.17, axles[0]);
    put(sx, side - 0.48, axles[0]);
  }
  return B.build();
}


/**
 * One physical material per vehicle type; paint comes from iPaint (instanced) or a uniform node. The lamps,
 * grille, intakes, plates and window trim are painted onto the body here from the local position, so they
 * follow its surface exactly (no boxes floating proud of a curved nose).
 */
export function vehicleMaterial({ atmosphere, instanced, paint = 0x1c2c44, brake = null, paintNode: paintIn = null, kind = 'sedan' }) {
  const m = new THREE.MeshPhysicalNodeMaterial();
  const u = atmosphere.uniforms;
  const rawPart = attribute('aPart', 'float');
  const part0 = floor(rawPart.add(0.5));
  const paintNode = paintIn ?? (instanced ? attribute('iPaint', 'vec4').rgb : uniform(new THREE.Color(paint)));
  const brakeNode = brake ?? (instanced ? attribute('iPaint', 'vec4').w : float(0));
  const C = (hex) => vec3(...lin(hex));
  const spec = SPECS[kind];

  // the untransformed vertex position and normal (positionLocal is already instanced)
  const p = attribute('position', 'vec3');
  const nl = attribute('normal', 'vec3');
  const ax = abs(p.x);
  const aa = (v) => fwidth(v).mul(0.8).add(0.001);
  const band = (v, a, b) => smoothstep(float(a).sub(aa(v)), float(a).add(aa(v)), v).mul(smoothstep(float(b).add(aa(v)), float(b).sub(aa(v)), v));

  let part = part0;
  let gaps = float(0);
  if (spec) {
    const off = spec.offset ?? 0;
    const zf = spec.L / 2 + off, zr = -spec.L / 2 + off;
    const onPaint = abs(part0).lessThan(0.5);
    const front = smoothstep(zf - 0.42, zf - 0.34, p.z).mul(smoothstep(-0.2, 0.1, nl.z));
    const rear = smoothstep(zr + 0.42, zr + 0.34, p.z).mul(smoothstep(-0.2, 0.1, nl.z.negate()));
    const L = spec.lamp;
    let head;
    if (L.style === 'oval') {
      const d = vec3(ax.sub((L.x0 + L.x1) / 2).div((L.x1 - L.x0) / 2), p.y.sub(L.y).div(L.h), 0);
      head = smoothstep(1.05, 0.95, d.x.mul(d.x).add(d.y.mul(d.y)).sqrt());
    } else {
      head = band(p.y, L.y - L.h, L.y + L.h).mul(band(ax, L.x0, L.x1));
    }
    if (L.style === 'split') head = head.add(band(p.y, L.lowY - L.lowH, L.lowY + L.lowH).mul(band(ax, L.x0 + 0.16, L.x1 - 0.1)));
    head = head.mul(front);
    // a thin daylight bar across the whole nose
    const drl = spec.drlBar ? band(p.y, spec.drlBar - 0.008, spec.drlBar + 0.008).mul(band(ax, 0, L.x1)).mul(front) : float(0);
    const G = spec.grille;
    const inGrille = band(p.y, G.y0, G.y1).mul(band(ax, 0, G.hw)).mul(front);
    const mesh = band(fract(p.x.mul(22).add(p.y.mul(11))), 0.15, 0.85).mul(band(fract(p.y.mul(18)), 0.2, 0.8));
    const grilleRim = inGrille.mul(float(1).sub(band(p.y, G.y0 + 0.018, G.y1 - 0.018).mul(band(ax, 0, G.hw - 0.018))));
    const intake = band(p.y, spec.clearance + 0.04, spec.intake).mul(band(ax, 0, spec.hw * 0.82)).mul(front.add(rear).min(1));
    // plates: white with a row of dark glyphs
    const plate = (y) => band(p.y, y - 0.055, y + 0.055).mul(band(ax, 0, 0.26));
    const glyph = band(fract(p.x.add(0.26).mul(15.4)), 0.22, 0.78).mul(band(ax, 0, 0.21));
    const plateF = spec.plateF ? plate(spec.plateF).mul(front) : float(0);
    const plateR = spec.plateR ? plate(spec.plateR).mul(rear) : float(0);
    const plateAll = plateF.add(plateR).min(1);
    const rowF = spec.plateF ? band(p.y, spec.plateF - 0.03, spec.plateF + 0.03).mul(front) : float(0);
    const rowR = spec.plateR ? band(p.y, spec.plateR - 0.03, spec.plateR + 0.03).mul(rear) : float(0);
    const ink = plateAll.mul(glyph).mul(rowF.add(rowR).min(1));
    // tail lamps
    let tail = float(0);
    const T = spec.tail;
    if (T) {
      if (T.style === 'bar') tail = band(p.y, T.y - T.h, T.y + T.h).mul(rear)
        .add(band(p.y, T.y - T.h - 0.06, T.y - T.h - 0.005).mul(band(ax, spec.hw * 0.62, spec.hw)).mul(rear));
      else if (T.style === 'pair') tail = band(p.y, T.y - T.h, T.y + T.h).mul(band(ax, T.x0, spec.hw)).mul(rear);
      else tail = band(p.y, T.y - T.h, T.y + T.h).mul(band(ax, T.x0, spec.hw)).mul(smoothstep(zr + 0.3, zr + 0.2, p.z));
    }
    // cladding on the sills and arches of the SUV
    const clad = spec.cladding ? smoothstep(spec.clearance + 0.22, spec.clearance + 0.2, p.y).mul(smoothstep(0.4, 0.6, abs(nl.x))) : float(0);
    // panel gaps where the doors, bonnet and boot lid meet
    const seam = (v, at) => smoothstep(aa(v).add(0.004), float(0.004), abs(v.sub(at)));
    const side = smoothstep(0.55, 0.75, ax);
    const lowSide = side.mul(smoothstep(spec.clearance + 0.1, spec.clearance + 0.16, p.y)).mul(smoothstep(spec.cabin.roof - 0.4, spec.cabin.roof - 0.5, p.y));
    const doors = kind === 'truck' ? [off + 0.55, off - 0.88] : kind === 'van' ? [1.4, 0.15, -1.05] : [1.02, 0.02, -1.0];
    let cuts = float(0);
    for (const dz of doors) cuts = max(cuts, seam(p.z, dz));
    cuts = cuts.mul(lowSide);
    // the bonnet's shut lines along the tops of the wings, a saloon's boot lid, a tailgate's edges
    const c = spec.cabin, hwS = spec.hw;
    const top = smoothstep(0.45, 0.65, nl.y);
    if (kind !== 'truck') {
      const bonnet = smoothstep(c.wsBase + 0.06 + off, c.wsBase + 0.1 + off, p.z).mul(top).mul(smoothstep(zf - 0.12, zf - 0.2, p.z));
      cuts = max(cuts, seam(ax, hwS * 0.76).mul(bonnet));
    }
    if (kind === 'sedan' || kind === 'taxi') {
      const deck = smoothstep(c.rearBase - 0.02, c.rearBase - 0.06, p.z).mul(top).mul(smoothstep(zr + 0.1, zr + 0.18, p.z));
      cuts = max(cuts, seam(ax, hwS * 0.74).mul(deck));
      cuts = max(cuts, seam(p.z, c.rearBase - 0.05).mul(top).mul(smoothstep(hwS * 0.76, hwS * 0.72, ax)));
    } else if (kind !== 'truck') {
      const gate = rear.mul(smoothstep(spec.intake + 0.08, spec.intake + 0.12, p.y));
      cuts = max(cuts, seam(ax, hwS * 0.8).mul(gate));
    }
    // a fuel filler flap on the right-hand rear wing
    if (kind !== 'truck' && kind !== 'van') {
      const fz = Math.min(spec.wheelbase[0] + 0.02, -1.12), fy = curve(spec.belt)(fz) - 0.13, h = 0.055;
      const outer = band(p.z, fz - h, fz + h).mul(band(p.y, fy - h, fy + h));
      const inner = band(p.z, fz - h + 0.006, fz + h - 0.006).mul(band(p.y, fy - h + 0.006, fy + h - 0.006));
      cuts = max(cuts, outer.sub(inner).max(0).mul(smoothstep(-0.5, -0.7, p.x)).mul(side));
    }
    gaps = cuts.mul(onPaint.select(float(1), float(0)));

    // decide what each paint pixel really is (ids as in PART)
    const pick = (mask, id, base) => select(onPaint.and(mask.greaterThan(0.5)), float(id), base);
    // what faces the road under the sills and inside the wheel arches is black, not paint
    part = pick(smoothstep(-0.5, -0.6, nl.y), PART.BLACK, part0);
    part = pick(clad, PART.BLACK, part);
    // the side glass split into windows: a pillar between the doors, and (on a saloon) a broad C-pillar
    // in paint behind the rear door
    const PL = spec.pillars;
    if (PL) {
      const sideGlass = abs(part0.sub(1)).lessThan(0.5).and(abs(nl.x).greaterThan(0.45));
      let pill = float(0);
      for (const z of PL.b) pill = max(pill, band(p.z, z - 0.045, z + 0.045));
      if (PL.c !== undefined) pill = max(pill, smoothstep(PL.c + 0.006, PL.c - 0.006, p.z));
      part = select(sideGlass.and(pill.greaterThan(0.5)), float(PL.black ? PART.BLACK : PART.PAINT), part);
    }
    part = pick(intake, PART.BLACK, part);
    part = pick(inGrille, PART.BLACK, part);
    part = pick(grilleRim, PART.CHROME, part);
    part = select(onPaint.and(inGrille.greaterThan(0.5)).and(grilleRim.lessThan(0.5)).and(mesh.greaterThan(0.5)), float(PART.LINER), part);
    part = pick(plateAll, PART.PLATE, part);
    part = select(onPaint.and(ink.greaterThan(0.5)), float(PART.BLACK), part);
    part = pick(drl, PART.DRL, part);
    part = pick(head, PART.HEAD, part);
    part = pick(tail, PART.TAIL, part);
    // a third brake light along the top of the rear window
    if (T) {
      const third = band(p.y, spec.cabin.roof - 0.09, spec.cabin.roof - 0.05).mul(band(ax, 0, 0.32)).mul(smoothstep(spec.cabin.roofStart - 0.1, spec.cabin.roofStart - 0.2, p.z));
      part = select(abs(part0.sub(1)).lessThan(0.5).and(third.greaterThan(0.5)), float(PART.TAIL), part);
    }
    // bright trim round the side glass where paint meets glass
    const trim = smoothstep(0.3, 0.38, rawPart).mul(smoothstep(0.7, 0.62, rawPart)).mul(smoothstep(0.6, 0.8, abs(nl.x)));
    part = select(trim.greaterThan(0.5).and(rawPart.lessThan(1.0)), float(kind === 'taxi' ? PART.BLACK : PART.CHROME), part);
  }
  if (kind === 'bus') {
    // the livery: route colour between a pale roof and skirt; what faces down (the arch wells) is black
    const onPaint = abs(part0).lessThan(0.5);
    const pale = p.y.greaterThan(BUS.H - 0.3).or(p.y.lessThan(0.86));
    part = select(onPaint.and(pale), float(PART.WHITE), part0);
    part = select(onPaint.and(nl.y.lessThan(-0.35)), float(PART.BLACK), part);
  }
  const is = (q) => abs(part.sub(q)).lessThan(0.5);
  const paintCol = mix(paintNode, paintNode.mul(0.15), gaps);

  m.colorNode = select(is(0), paintCol,
    select(is(1), C(0x0a0d10),
      select(is(2), C(0x121314),
        select(is(3), C(0xc2c6ca),
          select(is(4), C(0xdfe3e6),
            select(is(5), C(0x6a0a0a),
              select(is(7), C(0xffb238),
                select(is(8), C(0xe8e8e4),
                  select(is(9), C(0x2a2a29),
                    select(is(10), C(0xe8eef2),
                      select(is(12), C(0x7e1517),
                        select(is(13), C(0xa9b0b6),
                          select(is(14), C(0x4a4b4d), select(is(15), C(0xd6d9da), C(0x1b1c1f)))))))))))))));
  m.metalnessNode = select(is(15), float(0.1), select(is(0), float(0.55), select(is(1), float(0), select(is(3), float(1), select(is(4), float(0.6), select(is(13), float(0.7), select(is(14), float(0.9), float(0))))))));
  m.roughnessNode = select(is(0).or(is(15)), float(0.3).sub(u.wet.mul(0.18)), select(is(1), float(0.02), select(is(3), float(0.16), select(is(4), float(0.08), select(is(14), float(0.35), float(0.7))))));
  m.clearcoatNode = select(is(0).or(is(15)).or(is(4)).or(is(5)), float(1), float(0));
  m.clearcoatRoughnessNode = float(0.03);
  // lamps: lenses faintly lit by day, full after dark; brake lights flare; the DRL always on
  const night = u.lamps;
  const inner = spec ? smoothstep(0.0, 0.6, fract(ax.mul(9))).mul(0.4).add(0.8) : float(1);   // LED segments
  const head = vec3(1.0, 0.97, 0.92).mul(night.mul(13).add(0.18)).mul(inner);
  const drl = vec3(0.92, 0.96, 1.0).mul(night.mul(3).add(2.4));
  const tail = vec3(1.0, 0.025, 0.02).mul(night.mul(1.5).add(0.2).add(brakeNode.mul(3.5)));
  const taxi = vec3(1.0, 0.55, 0.12).mul(night.mul(4).add(0.4));
  const plate = C(0xe8e8e4).mul(night.mul(0.3));
  // the centre screen in dark mode: a night map, grey streets and a blue route
  const sp = p.xy.mul(vec2(60, 60));
  const streets = band(fract(sp.x.add(sp.y.mul(0.35))), 0.0, 0.08).add(band(fract(sp.y.mul(0.8).sub(sp.x.mul(0.2))), 0.0, 0.1)).min(1);
  const route = band(fract(sp.x.mul(0.25).add(0.2)), 0.0, 0.04).mul(smoothstep(0.75, 0.7, fract(sp.y.mul(0.1))));
  const screen = mix(mix(vec3(0.008, 0.012, 0.02), vec3(0.045, 0.05, 0.058), streets), vec3(0.05, 0.22, 0.6), route).mul(night.mul(0.4).add(0.6));
  // glass and paint mirror the sky directly (the environment map alone leaves them dull at a low sun)
  const view = normalize(positionWorld.sub(cameraPosition));
  const n = normalWorld;
  const r0 = reflect(view, n);
  const rd = vec3(r0.x, abs(r0.y).mul(0.85).add(0.03), r0.z);
  // a reflection that points down sees the dark road, not the sky: without this the lower flanks, sills and
  // arch edges mirrored the bright sky and looked frosted
  // and down a street of towers, a reflection near the horizontal meets buildings, darker than the open sky
  const above = smoothstep(-0.08, 0.14, r0.y).mul(mix(float(0.4), float(1), smoothstep(0.05, 0.45, r0.y)));
  const fres = float(0.04).add(float(0.96).mul(pow(float(1).sub(max(dot(view.negate(), n), 0)), 5)));
  const skyR = atmosphere.skyReflect(rd);
  const mirror = select(is(1), fres.mul(0.9).add(0.06), select(is(0).or(is(15)), fres.mul(u.wet.mul(0.25).add(0.55)), select(is(4).or(is(5)), fres.mul(0.6), float(0)))).mul(above);
  m.envMapIntensity = 1.4;
  const lit = select(is(4), head, select(is(5), tail, select(is(7), taxi, select(is(10), drl, select(is(8), plate, select(is(11), screen, vec3(0)))))));
  // a bus's saloon is lit after dark, and its windows glow with it
  // (brightest under the ceiling lights, dimmer down where the seats and standing people are)
  // By day the saloon shows faintly through the glass: light from the far windows above the seat backs,
  // the rows of seats darker below (the glass alone read as a black band)
  let saloon = vec3(0);
  if (kind === 'bus') {
    const seats = smoothstep(1.62, 1.56, p.y).mul(band(fract(p.z.mul(1.25)), 0.12, 0.5)).mul(smoothstep(0.9, 1.0, p.y));
    const day = float(1).sub(night).mul(smoothstep(1.4, 2.0, p.y).mul(0.028).add(0.006).mul(float(1).sub(seats.mul(0.85))));
    const lamps = night.mul(smoothstep(1.3, 2.5, p.y).mul(0.3).add(0.08));
    saloon = select(is(1), vec3(0.78, 0.86, 0.95).mul(lamps).add(vec3(0.62, 0.64, 0.62).mul(day)), vec3(0));
  }
  m.emissiveNode = lit.add(saloon).add(skyR.mul(mirror));
  return m;
}

/** The cabin seen from the driver's seat: plain trim colours, the screen lit. It fills half the frame in
 *  that view, so it skips everything the body paint needs (clearcoat, painted masks, sky reflections). */
export function interiorMaterial({ atmosphere }) {
  const m = new THREE.MeshStandardNodeMaterial();
  const u = atmosphere.uniforms;
  const part = floor(attribute('aPart', 'float').add(0.5));
  const is = (q) => abs(part.sub(q)).lessThan(0.5);
  const C = (hex) => vec3(...lin(hex));
  m.colorNode = select(is(PART.LINER), C(0x2a2a29), select(is(PART.BLACK), C(0x121314), select(is(PART.CHROME), C(0xc2c6ca), C(0x1b1c1f))));
  m.metalnessNode = select(is(PART.CHROME), float(1), float(0));
  m.roughnessNode = select(is(PART.CHROME), float(0.16), float(0.75));
  // the centre screen in dark mode: a night map, grey streets and a blue route
  const p = attribute('position', 'vec3');
  const aa = (v) => fwidth(v).mul(0.8).add(0.001);
  const band = (v, a, b) => smoothstep(float(a).sub(aa(v)), float(a).add(aa(v)), v).mul(smoothstep(float(b).add(aa(v)), float(b).sub(aa(v)), v));
  const sp = p.xy.mul(vec2(60, 60));
  const streets = band(fract(sp.x.add(sp.y.mul(0.35))), 0.0, 0.08).add(band(fract(sp.y.mul(0.8).sub(sp.x.mul(0.2))), 0.0, 0.1)).min(1);
  const route = band(fract(sp.x.mul(0.25).add(0.2)), 0.0, 0.04).mul(smoothstep(0.75, 0.7, fract(sp.y.mul(0.1))));
  const screen = mix(mix(vec3(0.008, 0.012, 0.02), vec3(0.045, 0.05, 0.058), streets), vec3(0.05, 0.22, 0.6), route).mul(u.lamps.mul(0.4).add(0.6));
  m.emissiveNode = select(is(PART.SCREEN), screen, vec3(0));
  return m;
}
