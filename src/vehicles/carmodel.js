// Vehicles built in code. The body is lofted through cross-sections sampled from continuous profiles
// (sill, belt line, roof, width), so it has a shoulder, a glasshouse that tapers in, wheel arches cut by
// lifting the sill over each wheel, and rounded ends. Every vertex carries aPart so one material paints
// it: body colour, glass, black trim, chrome, lamps.
// Local frame: +Z forward, +Y up, +X is the car's left; the origin is on the ground under the centre.
import * as THREE from 'three/webgpu';
import {
  attribute, vec3, float, floor, abs, select, uniform, positionLocal, smoothstep, fwidth, max, min, mix,
  normalize, positionWorld, cameraPosition, normalWorld, reflect, dot, pow,
} from 'three/tsl';
import { GeoBuilder } from '../city/builder.js';
import { lin, lerp, smoothstep as ss, clamp } from '../core/math.js';

export const PART = { PAINT: 0, GLASS: 1, BLACK: 2, CHROME: 3, HEAD: 4, TAIL: 5, INTERIOR: 6, TAXI: 7, PLATE: 8, LINER: 9, DRL: 10, SCREEN: 11 };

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

const SPECS = {
  sedan: {
    L: 4.92, hw: 0.935, clearance: 0.3, wheelR: 0.345, wheelbase: [-1.42, 1.46], track: 0.81,
    belt: [[-2.46, 0.86], [-2.3, 0.97], [-1.9, 1.0], [-1.2, 0.99], [0.4, 0.97], [1.2, 0.93], [2.0, 0.86], [2.46, 0.7]],
    sill: [[-2.46, 0.44], [-2.3, 0.34], [-1.9, 0.3], [1.9, 0.3], [2.3, 0.32], [2.46, 0.4]],
    width: [[-2.46, 0.8], [-2.25, 0.9], [-1.6, 0.935], [1.6, 0.935], [2.2, 0.9], [2.46, 0.8]],
    cabin: { rearBase: -1.72, roofStart: -0.95, roofEnd: 0.28, wsBase: 1.22, roof: 1.45 },
    head: { z: 2.36, y: 0.77, x: 0.6, w: 0.38 }, tail: { z: -2.42, y: 0.9 }, bar: true,
  },
  hatch: {
    L: 4.2, hw: 0.9, clearance: 0.3, wheelR: 0.325, wheelbase: [-1.27, 1.3], track: 0.78,
    belt: [[-2.1, 0.98], [-1.9, 1.0], [-1.0, 0.99], [0.6, 0.95], [1.4, 0.88], [2.1, 0.7]],
    sill: [[-2.1, 0.38], [-1.9, 0.3], [1.7, 0.3], [2.1, 0.4]],
    width: [[-2.1, 0.84], [-1.9, 0.89], [-1.2, 0.9], [1.4, 0.9], [1.9, 0.86], [2.1, 0.78]],
    cabin: { rearBase: -2.06, roofStart: -1.75, roofEnd: 0.4, wsBase: 1.28, roof: 1.47 },
    head: { z: 2.02, y: 0.76, x: 0.58, w: 0.34 }, tail: { z: -2.08, y: 1.05 }, bar: false,
  },
  suv: {
    L: 4.8, hw: 0.965, clearance: 0.42, wheelR: 0.39, wheelbase: [-1.43, 1.43], track: 0.84,
    belt: [[-2.4, 1.1], [-2.2, 1.16], [-1.0, 1.15], [0.6, 1.12], [1.5, 1.08], [2.2, 1.0], [2.4, 0.86]],
    sill: [[-2.4, 0.5], [-2.2, 0.43], [2.1, 0.43], [2.4, 0.52]],
    width: [[-2.4, 0.88], [-2.2, 0.95], [-1.6, 0.965], [1.6, 0.965], [2.2, 0.93], [2.4, 0.84]],
    cabin: { rearBase: -2.3, roofStart: -2.05, roofEnd: 0.55, wsBase: 1.45, roof: 1.75 },
    head: { z: 2.33, y: 0.98, x: 0.64, w: 0.4 }, tail: { z: -2.38, y: 1.18 }, bar: true,
  },
};
SPECS.taxi = SPECS.sedan;
export const BODY = SPECS;

const RIGHT = 11;   // ring points on one side, bottom centre to roof centre

/** Builds the body loft. Returns { geo, parts } (parts per vertex). step: metres between sections. */
function body(spec, step) {
  const belt = curve(spec.belt), sill = curve(spec.sill), width = curve(spec.width);
  const c = spec.cabin;
  const roofAt = (z, b) => {
    if (z <= c.rearBase || z >= c.wsBase) return b;
    if (z < c.roofStart) { const t = (z - c.rearBase) / (c.roofStart - c.rearBase); return lerp(b, c.roof, Math.sin(t * Math.PI / 2) ** 0.8); }
    if (z > c.roofEnd) { const t = (c.wsBase - z) / (c.wsBase - c.roofEnd); return lerp(b, c.roof, Math.sin(t * Math.PI / 2) ** 0.9); }
    const t = (z - c.roofStart) / (c.roofEnd - c.roofStart);
    return c.roof + Math.sin(t * Math.PI) * 0.02;
  };
  // the sill lifts into an arch over each wheel
  const archAt = (z) => {
    let y = 0;
    for (const wz of spec.wheelbase) {
      const r = spec.wheelR + 0.075, d = z - wz;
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
    const yb = lerp(yb0, (yb0 + b) / 2, end * end * 0.6);
    const bt = lerp(b, (yb0 + b) / 2 + 0.05, end * end * 0.35);
    const roof = Math.max(bt, roofAt(z, bt));
    const hw = width(z) * Math.max(0.35, round);
    const gw = hw * 0.9, rw = hw * 0.73;
    const cabin = roof - bt > 0.03;
    const flatRoof = z > c.roofStart + 0.06 && z < c.roofEnd - 0.06;
    const pts = [
      [0, yb, 2], [hw * 0.8, yb, 2], [hw * 0.975, yb + 0.07, 0], [hw, yb + (bt - yb) * 0.42, 0],
      [hw * 0.997, bt - 0.075, 0], [hw * 0.955, bt - 0.012, 0], [gw, bt + 0.008, cabin ? 1 : 0],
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
  for (const [si, flip] of [[0, true], [zs.length - 1, false]]) {
    const centre = pos.length / 3;
    let cy = 0;
    for (let k = 0; k < R; k++) cy += pos[(si * R + k) * 3 + 1];
    pos.push(0, cy / R, zs[si]);
    parts.push(0);
    for (let k = 0; k < R; k++) {
      const a = si * R + k, b2 = si * R + ((k + 1) % R);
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

/** A wheel at the origin, axle along X: rounded tyre, five-spoke alloy, hub. */
export function wheelGeometry(r, w, detail = true) {
  const B = new GeoBuilder({ aPart: 1 });
  const prof = [];
  const sidewall = r * 0.32;
  // tyre cross-section (radius, axial) traced round its outside
  const steps = detail ? 6 : 3;
  for (let i = 0; i <= steps; i++) {
    const a = -Math.PI / 2 + (i / steps) * Math.PI;
    prof.push(new THREE.Vector2(r - sidewall * 0.5 + Math.cos(a) * sidewall * 0.5, (Math.sin(a) * w) / 2));
  }
  const tyre = new THREE.LatheGeometry(prof, detail ? 28 : 16).rotateZ(Math.PI / 2);
  B.geometry(tyre, M.identity(), { aPart: PART.BLACK });
  const rimR = r - sidewall * 0.95;
  // dished face and barrel
  const face = new THREE.CylinderGeometry(rimR, rimR, w * 0.86, detail ? 24 : 12, 1, true).rotateZ(Math.PI / 2);
  B.geometry(face, M.identity(), { aPart: PART.BLACK });
  for (const sx of [-1, 1]) {
    const disc = new THREE.CircleGeometry(rimR * 0.98, detail ? 24 : 12).rotateY(sx * Math.PI / 2);
    B.geometry(disc, M.makeTranslation(sx * w * 0.36, 0, 0), { aPart: PART.BLACK });
    const hub = new THREE.CylinderGeometry(rimR * 0.2, rimR * 0.24, 0.05, 10).rotateZ(Math.PI / 2);
    B.geometry(hub, M.makeTranslation(sx * w * 0.42, 0, 0), { aPart: PART.CHROME });
    if (!detail) continue;
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      const spoke = new THREE.BoxGeometry(0.035, rimR * 0.82, rimR * 0.2);
      spoke.translate(0, rimR * 0.48, 0).rotateX(a);
      B.geometry(spoke, M.makeTranslation(sx * w * 0.4, 0, 0), { aPart: PART.CHROME });
    }
    const lip = new THREE.TorusGeometry(rimR * 0.97, 0.014, 4, detail ? 28 : 14).rotateY(Math.PI / 2);
    B.geometry(lip, M.makeTranslation(sx * w * 0.4, 0, 0), { aPart: PART.CHROME });
  }
  return B.build();
}

/** Geometry for one vehicle type. kind: sedan | hatch | suv | taxi | bus. */
export function buildVehicle(kind, { hero = false, wheels = true } = {}) {
  const B = new GeoBuilder({ aPart: 1 });
  if (kind === 'bus') return buildBus(B);
  const spec = SPECS[kind];
  const lofted = body(spec, hero ? 0.05 : 0.11);
  B.geometry(lofted.geo, M.identity(), (i) => ({ aPart: lofted.parts[i] }));

  const { head, tail } = spec;
  const hw = spec.hw;
  for (const sx of [-1, 1]) {
    // headlamp: a slim unit with a daytime running light strip above it
    box(B, sx * head.x, head.y, head.z, head.w, 0.1, 0.12, PART.HEAD, sx * 0.25);
    box(B, sx * (head.x + 0.02), head.y + 0.075, head.z - 0.02, head.w * 1.05, 0.02, 0.1, PART.DRL, sx * 0.25);
    // mirrors on short arms at the base of the A-pillar
    const mz = spec.cabin.wsBase - 0.32, my = lofted.belt(mz) + 0.13;
    const shell = new THREE.SphereGeometry(1, 12, 8).scale(0.09, 0.065, 0.12);
    B.geometry(shell, M.makeTranslation(sx * (lofted.width(mz) + 0.1), my, mz), { aPart: PART.PAINT });
    box(B, sx * (lofted.width(mz) + 0.1), my, mz - 0.1, 0.15, 0.1, 0.012, PART.GLASS);
    box(B, sx * (lofted.width(mz) + 0.02), my - 0.04, mz + 0.02, 0.1, 0.03, 0.06, PART.BLACK);
    // door handles
    for (const dz of [0.55, -0.55]) box(B, sx * (lofted.width(dz) + 0.005), lofted.belt(dz) - 0.12, dz, 0.02, 0.025, 0.16, PART.CHROME);
    if (!spec.bar) box(B, sx * 0.62, tail.y, tail.z + 0.03, 0.32, 0.12, 0.08, PART.TAIL);
  }
  if (spec.bar) {
    // a full-width tail lamp bar across the boot lid
    box(B, 0, tail.y, tail.z + 0.04, hw * 1.68, 0.055, 0.08, PART.TAIL);
    for (const sx of [-1, 1]) box(B, sx * hw * 0.74, tail.y - 0.05, tail.z + 0.08, 0.28, 0.08, 0.08, PART.TAIL);
  }
  // grille, plates, lower valance
  box(B, 0, head.y - 0.13, head.z + 0.03, 0.95, 0.2, 0.06, PART.BLACK);
  box(B, 0, head.y - 0.32, head.z - 0.02, 0.52, 0.11, 0.03, PART.PLATE);
  box(B, 0, tail.y - 0.33, tail.z + 0.1, 0.52, 0.11, 0.03, PART.PLATE);
  box(B, 0, spec.clearance + 0.06, 0, hw * 1.9, 0.12, spec.L - 1.2, PART.BLACK);
  if (kind === 'taxi') {
    box(B, 0, spec.cabin.roof + 0.1, -0.35, 0.55, 0.17, 0.2, PART.TAXI);
    box(B, 0, spec.cabin.roof + 0.015, -0.35, 0.6, 0.03, 0.24, PART.BLACK);
  }
  if (wheels) {
    const wg = wheelGeometry(spec.wheelR, 0.235, hero);
    for (const z of spec.wheelbase) for (const x of [-spec.track, spec.track]) B.geometry(wg, M.makeTranslation(x, spec.wheelR, z), (i) => ({ aPart: wg.attributes.aPart.getX(i) }));
  }
  return B.build();
}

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
  box(B, 0, spec.cabin.roof - 0.12, spec.cabin.roofEnd + 0.08, 0.2, 0.055, 0.025, PART.BLACK);
  // pillars: A from the cowl up to the front of the roof, B between the doors, C down to the boot
  const c = spec.cabin;
  const beam = (x0, y0, z0, x1, y1, z1, w, d) => {
    const a = new THREE.Vector3(x0, y0, z0), b = new THREE.Vector3(x1, y1, z1);
    const len = a.distanceTo(b);
    const geo = new THREE.BoxGeometry(w, len, d);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    B.geometry(geo, new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)), { aPart: PART.LINER });
  };
  for (const sx of [-1, 1]) {
    const wb = lofted.width(c.wsBase - 0.05) * 0.88, wr = lofted.width(c.roofEnd) * 0.74;
    beam(sx * wb, lofted.belt(c.wsBase) + 0.02, c.wsBase - 0.05, sx * wr, c.roof - 0.05, c.roofEnd + 0.02, 0.07, 0.11);
    beam(sx * lofted.width(-0.2) * 0.84, lofted.belt(-0.2), -0.2, sx * lofted.width(-0.2) * 0.73, c.roof - 0.05, -0.25, 0.06, 0.16);
    beam(sx * lofted.width(c.rearBase) * 0.86, lofted.belt(c.rearBase) + 0.02, c.rearBase + 0.05, sx * lofted.width(c.roofStart) * 0.74, c.roof - 0.05, c.roofStart, 0.06, 0.3);
  }
  return B.build();
}

function buildBus(B) {
  const L = 11.2, W = 2.5, H = 3.2;
  // a low-floor city bus: slab sides with a rounded roof edge, a big curved windscreen and a dark glass band
  const body = loft([
    { z: -L / 2, yb: 0.36, yt: H - 0.05, hw: W / 2 - 0.05, hwTop: W / 2 - 0.25 },
    { z: -L / 2 + 0.15, yb: 0.32, yt: H, hw: W / 2, hwTop: W / 2 - 0.12 },
    { z: L / 2 - 0.35, yb: 0.32, yt: H, hw: W / 2, hwTop: W / 2 - 0.12 },
    { z: L / 2 - 0.05, yb: 0.36, yt: H - 0.12, hw: W / 2 - 0.04, hwTop: W / 2 - 0.3 },
  ], 9);
  B.geometry(body, M.identity(), { aPart: PART.PAINT });
  box(B, 0, 1.98, -0.4, W + 0.025, 1.22, L - 2.1, PART.GLASS);
  for (let z = -L / 2 + 1.2; z < L / 2 - 1.8; z += 1.45) box(B, 0, 1.98, z, W + 0.035, 1.22, 0.06, PART.BLACK);
  box(B, 0, 1.85, L / 2 - 0.02, W - 0.12, 2.0, 0.04, PART.GLASS);   // windscreen
  box(B, 0, 2.98, L / 2, W - 0.45, 0.22, 0.05, PART.TAXI);           // destination board
  box(B, 0, H + 0.12, -1.2, W - 0.7, 0.26, 3.2, PART.CHROME);        // roof air-conditioning pod
  box(B, 0, 0.6, L / 2 + 0.02, W - 0.05, 0.38, 0.08, PART.BLACK);   // bumpers
  box(B, 0, 0.6, -L / 2 - 0.02, W - 0.05, 0.38, 0.08, PART.BLACK);
  box(B, 0, 2.1, -L / 2 - 0.01, W - 0.5, 0.9, 0.03, PART.GLASS);
  box(B, 0, 0.85, 0, W + 0.02, 0.06, L - 1.0, PART.CHROME);          // rub strip
  for (const sx of [-1, 1]) {
    box(B, sx * (W / 2 + 0.005), 1.35, 2.5, 0.02, 2.0, 1.15, PART.GLASS);       // doors
    box(B, sx * (W / 2 + 0.005), 1.35, -0.6, 0.02, 2.0, 1.15, PART.GLASS);
    box(B, sx * 0.95, 0.95, L / 2 + 0.03, 0.34, 0.14, 0.05, PART.HEAD);
    box(B, sx * 0.95, 1.05, -L / 2 - 0.03, 0.22, 0.42, 0.05, PART.TAIL);
    box(B, sx * (W / 2 + 0.28), 2.35, L / 2 - 0.25, 0.05, 0.45, 0.14, PART.BLACK);
    for (const z of [-3.7, 3.3]) box(B, sx * (W / 2 + 0.004), 0.55, z, 0.02, 0.5, 1.25, PART.BLACK);   // arches
  }
  const wg = wheelGeometry(0.5, 0.3, false);
  for (const z of [-3.7, 3.3]) for (const x of [-1.05, 1.05]) B.geometry(wg, M.makeTranslation(x, 0.5, z), (i) => ({ aPart: wg.attributes.aPart.getX(i) }));
  return B.build();
}

/** Simple loft through explicit stations (superellipse sections), for the bus. */
function loft(stations, n = 6) {
  const RING = 24, pos = [], idx = [];
  for (const st of stations) {
    for (let k = 0; k < RING; k++) {
      const phi = (k / RING) * Math.PI * 2 - Math.PI / 2;
      const c = Math.cos(phi), s = Math.sin(phi);
      const ex = Math.sign(c) * Math.abs(c) ** (2 / n), ey = Math.sign(s) * Math.abs(s) ** (2 / n);
      const w = s > 0 ? lerp(st.hw, st.hwTop, s * s) : st.hw;
      pos.push(ex * w, (st.yb + st.yt) / 2 + ey * (st.yt - st.yb) / 2, st.z);
    }
  }
  for (let i = 0; i < stations.length - 1; i++) for (let k = 0; k < RING; k++) {
    const a = i * RING + k, b = i * RING + ((k + 1) % RING);
    idx.push(a, b, b + RING, a, b + RING, a + RING);
  }
  for (const [si, flip] of [[0, true], [stations.length - 1, false]]) {
    const centre = pos.length / 3;
    const st = stations[si];
    pos.push(0, (st.yb + st.yt) / 2, st.z);
    for (let k = 0; k < RING; k++) {
      const a = si * RING + k, b = si * RING + ((k + 1) % RING);
      if (flip) idx.push(centre, b, a); else idx.push(centre, a, b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** One physical material for every vehicle; paint comes from iPaint (instanced) or a uniform node. */
export function vehicleMaterial({ atmosphere, instanced, paint = 0x1c2c44, brake = null, paintNode: paintIn = null }) {
  const m = new THREE.MeshPhysicalNodeMaterial();
  const u = atmosphere.uniforms;
  const part = floor(attribute('aPart', 'float').add(0.5));
  const is = (p) => abs(part.sub(p)).lessThan(0.5);
  const paintNode = paintIn ?? (instanced ? attribute('iPaint', 'vec4').rgb : uniform(new THREE.Color(paint)));
  const brakeNode = brake ?? (instanced ? attribute('iPaint', 'vec4').w : float(0));
  const C = (hex) => vec3(...lin(hex));

  // Panel gaps: thin dark lines where the doors, bonnet and boot lid meet (body sides and top).
  const p = positionLocal;
  const seam = (v, at) => {
    const w = fwidth(v).mul(0.9).add(0.0015);
    return smoothstep(w.add(0.004), float(0.004), abs(v.sub(at)));
  };
  const side = smoothstep(0.55, 0.75, abs(p.x));
  const lowSide = side.mul(smoothstep(0.38, 0.45, p.y)).mul(smoothstep(1.05, 0.95, p.y));
  const doorCuts = max(max(seam(p.z, 1.02), seam(p.z, 0.02)), seam(p.z, -1.0)).mul(lowSide);
  const gaps = select(is(0), doorCuts, float(0));
  const paintCol = mix(paintNode, paintNode.mul(0.15), gaps);

  m.colorNode = select(is(0), paintCol,
    select(is(1), C(0x0a0d10),
      select(is(2), C(0x101112),
        select(is(3), C(0xb8bcc0),
          select(is(4), C(0xdfe3e6),
            select(is(5), C(0x5a0808),
              select(is(7), C(0xffb238),
                select(is(8), C(0xe8e8e4),
                  select(is(9), C(0x34332f),
                    select(is(10), C(0xe8eef2), C(0x1b1c1f)))))))))));
  m.metalnessNode = select(is(0), float(0.55), select(is(1), float(0.2), select(is(3), float(1), select(is(4), float(0.6), float(0)))));
  m.roughnessNode = select(is(0), float(0.3), select(is(1), float(0.02), select(is(3), float(0.18), select(is(4), float(0.08), float(0.75)))));
  m.clearcoatNode = select(is(0).or(is(1)), float(1), float(0));
  m.clearcoatRoughnessNode = float(0.03);
  // lamps: lenses faintly lit by day, full after dark; brake lights flare; the DRL strip always on
  const night = u.lamps;
  const head = vec3(1.0, 0.97, 0.9).mul(night.mul(30).add(0.15));
  const drl = vec3(0.92, 0.96, 1.0).mul(night.mul(6).add(3.2));
  const tail = vec3(1.0, 0.04, 0.03).mul(night.mul(3.2).add(0.22).add(brakeNode.mul(5)));
  const taxi = vec3(1.0, 0.55, 0.12).mul(night.mul(5).add(0.4));
  const plate = C(0xe8e8e4).mul(night.mul(0.35));
  const screen = vec3(0.12, 0.2, 0.32).mul(night.mul(0.6).add(0.25));
  // Glass and paint mirror the sky directly (the environment map alone leaves them dull at a low sun).
  const view = normalize(positionWorld.sub(cameraPosition));
  const n = normalWorld;
  const r0 = reflect(view, n);
  const rd = vec3(r0.x, abs(r0.y).mul(0.85).add(0.03), r0.z);
  const fres = float(0.04).add(float(0.96).mul(pow(float(1).sub(max(dot(view.negate(), n), 0)), 5)));
  const skyR = atmosphere.skyReflect(rd);
  const mirror = select(is(1), fres.mul(0.9).add(0.06), select(is(0), fres.mul(0.55), float(0)));
  m.envMapIntensity = 1.4;
  const lit = select(is(4), head, select(is(5), tail, select(is(7), taxi, select(is(10), drl, select(is(8), plate, select(is(11), screen, vec3(0)))))));
  m.emissiveNode = lit.add(skyR.mul(mirror));
  return m;
}
