// Vehicles built in code: a lofted body (rounded cross-sections strung along the length), a glass
// greenhouse, wheels and lamps. Every vertex carries aPart so one material can paint it.
// Local frame: +Z forward, +Y up, +X to the car's left; the origin is on the ground under the centre.
import * as THREE from 'three/webgpu';
import {
  attribute, vec3, float, floor, abs, select, uniform, positionLocal, smoothstep, step,
} from 'three/tsl';
import { GeoBuilder } from '../city/builder.js';
import { lin, lerp } from '../core/math.js';

export const PART = { PAINT: 0, GLASS: 1, BLACK: 2, CHROME: 3, HEAD: 4, TAIL: 5, INTERIOR: 6, TAXI: 7, WHEEL: 8 };

const RING = 20;

/** Loft through stations { z, yb, yt, hw, hwTop }. part(sinPhi, station) picks each vertex's part. */
function loft(stations, part, n = 4.5) {
  const pos = [], parts = [], idx = [];
  for (const st of stations) {
    for (let k = 0; k < RING; k++) {
      const phi = (k / RING) * Math.PI * 2;
      const c = Math.cos(phi), s = Math.sin(phi);
      const ex = Math.sign(c) * Math.abs(c) ** (2 / n), ey = Math.sign(s) * Math.abs(s) ** (2 / n);
      const ym = (st.yb + st.yt) / 2, hh = (st.yt - st.yb) / 2;
      const w = s > 0 ? lerp(st.hw, st.hwTop ?? st.hw, s * s) : st.hw;
      pos.push(ex * w, ym + ey * hh, st.z);
      parts.push(part(s, st));
    }
  }
  for (let i = 0; i < stations.length - 1; i++) {
    for (let k = 0; k < RING; k++) {
      const a = i * RING + k, b = i * RING + ((k + 1) % RING), c = a + RING, d = b + RING;
      idx.push(a, b, d, a, d, c);
    }
  }
  // caps
  for (const [si, flip] of [[0, true], [stations.length - 1, false]]) {
    const st = stations[si];
    const centre = pos.length / 3;
    pos.push(0, (st.yb + st.yt) / 2, st.z);
    parts.push(part(0, st));
    for (let k = 0; k < RING; k++) {
      const a = si * RING + k, b = si * RING + ((k + 1) % RING);
      if (flip) idx.push(centre, b, a); else idx.push(centre, a, b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return { geo, parts };
}

function addLoft(B, l, extra = {}) {
  B.geometry(l.geo, new THREE.Matrix4(), (i) => ({ aPart: l.parts[i], ...extra }));
}

const M = new THREE.Matrix4();
function box(B, x, y, z, sx, sy, sz, part) {
  B.geometry(new THREE.BoxGeometry(sx, sy, sz), M.makeTranslation(x, y, z), { aPart: part });
}

function wheels(B, wb, track, r, w) {
  const tyre = new THREE.CylinderGeometry(r, r, w, 18).rotateZ(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(r * 0.62, r * 0.62, w + 0.02, 14).rotateZ(Math.PI / 2);
  for (const z of wb) for (const x of [-track, track]) {
    B.geometry(tyre, M.makeTranslation(x, r, z), { aPart: PART.BLACK });
    B.geometry(hub, M.makeTranslation(x, r, z), { aPart: PART.CHROME });
  }
}

const BODIES = {
  sedan: {
    length: 4.85, width: 1.86,
    lower: [
      { z: -2.42, yb: 0.44, yt: 0.84, hw: 0.78 }, { z: -2.3, yb: 0.33, yt: 0.99, hw: 0.88 }, { z: -1.6, yb: 0.3, yt: 1.03, hw: 0.92 },
      { z: 0, yb: 0.3, yt: 0.99, hw: 0.93 }, { z: 1.4, yb: 0.3, yt: 0.93, hw: 0.92 }, { z: 2.1, yb: 0.32, yt: 0.83, hw: 0.88 },
      { z: 2.42, yb: 0.4, yt: 0.66, hw: 0.78 },
    ],
    cabin: [
      { z: -1.6, yb: 0.93, yt: 0.99, hw: 0.84, hwTop: 0.8 }, { z: -0.95, yb: 0.93, yt: 1.43, hw: 0.84, hwTop: 0.66 },
      { z: 0.3, yb: 0.93, yt: 1.46, hw: 0.84, hwTop: 0.66 }, { z: 1.3, yb: 0.9, yt: 0.98, hw: 0.84, hwTop: 0.8 },
    ],
    wheelbase: [-1.45, 1.45], track: 0.8, wheelR: 0.34, lights: { head: [2.36, 0.74, 0.62], tail: [-2.38, 0.88, 0.64] },
  },
  hatch: {
    length: 4.15, width: 1.8,
    lower: [
      { z: -2.06, yb: 0.36, yt: 0.96, hw: 0.84 }, { z: -1.9, yb: 0.3, yt: 1.0, hw: 0.89 }, { z: 0, yb: 0.3, yt: 0.97, hw: 0.9 },
      { z: 1.3, yb: 0.3, yt: 0.9, hw: 0.89 }, { z: 1.85, yb: 0.33, yt: 0.8, hw: 0.84 }, { z: 2.07, yb: 0.42, yt: 0.66, hw: 0.76 },
    ],
    cabin: [
      { z: -1.98, yb: 0.92, yt: 1.3, hw: 0.84, hwTop: 0.7 }, { z: -1.55, yb: 0.92, yt: 1.45, hw: 0.84, hwTop: 0.66 },
      { z: 0.4, yb: 0.92, yt: 1.47, hw: 0.84, hwTop: 0.66 }, { z: 1.2, yb: 0.88, yt: 0.96, hw: 0.84, hwTop: 0.8 },
    ],
    wheelbase: [-1.25, 1.3], track: 0.78, wheelR: 0.32, lights: { head: [2.02, 0.74, 0.6], tail: [-2.05, 1.0, 0.66] },
  },
  suv: {
    length: 4.75, width: 1.92,
    lower: [
      { z: -2.37, yb: 0.5, yt: 1.08, hw: 0.86 }, { z: -2.25, yb: 0.42, yt: 1.15, hw: 0.93 }, { z: 0, yb: 0.4, yt: 1.16, hw: 0.96 },
      { z: 1.6, yb: 0.4, yt: 1.1, hw: 0.95 }, { z: 2.2, yb: 0.44, yt: 1.0, hw: 0.9 }, { z: 2.38, yb: 0.52, yt: 0.86, hw: 0.82 },
    ],
    cabin: [
      { z: -2.28, yb: 1.08, yt: 1.62, hw: 0.9, hwTop: 0.78 }, { z: -2.0, yb: 1.08, yt: 1.74, hw: 0.9, hwTop: 0.76 },
      { z: 0.55, yb: 1.08, yt: 1.76, hw: 0.9, hwTop: 0.76 }, { z: 1.45, yb: 1.06, yt: 1.14, hw: 0.9, hwTop: 0.84 },
    ],
    wheelbase: [-1.45, 1.45], track: 0.83, wheelR: 0.39, lights: { head: [2.33, 0.95, 0.66], tail: [-2.33, 1.1, 0.7] },
  },
};

/** Geometry for one vehicle type. kind: sedan | hatch | suv | taxi | bus. */
export function buildVehicle(kind, { interior = false } = {}) {
  const B = new GeoBuilder({ aPart: 1 });
  if (kind === 'bus') {
    const L = 11, W = 2.5, H = 3.15;
    box(B, 0, 0.35 + (H - 0.35) / 2, 0, W, H - 0.35, L, PART.PAINT);
    // glass band down both sides and the windscreen
    box(B, 0, 1.95, -0.3, W + 0.03, 1.25, L - 1.6, PART.GLASS);
    box(B, 0, 1.75, L / 2 + 0.01, W - 0.2, 1.75, 0.04, PART.GLASS);
    box(B, 0, 2.95, L / 2 + 0.02, W - 0.4, 0.25, 0.05, PART.TAXI);    // destination board
    box(B, 0, H + 0.12, -1, W - 0.5, 0.24, 3.5, PART.PAINT);           // roof pod
    for (const x of [-0.95, 0.95]) {
      box(B, x, 0.75, L / 2 + 0.01, 0.32, 0.16, 0.05, PART.HEAD);
      box(B, x, 0.9, -L / 2 - 0.01, 0.22, 0.32, 0.05, PART.TAIL);
    }
    box(B, 0, 0.6, L / 2 + 0.02, W - 0.1, 0.35, 0.04, PART.BLACK);
    wheels(B, [-3.6, 3.2], 1.06, 0.5, 0.32);
    return B.build();
  }
  const body = BODIES[kind === 'taxi' ? 'sedan' : kind];
  addLoft(B, loft(body.lower, () => PART.PAINT));
  addLoft(B, loft(body.cabin, (s) => (s > 0.86 ? PART.PAINT : PART.GLASS), 6));
  const [hz, hy, hx] = body.lights.head;
  const [tz, ty, tx] = body.lights.tail;
  for (const sx of [-1, 1]) {
    box(B, sx * hx, hy, hz, 0.36, 0.11, 0.08, PART.HEAD);
    box(B, sx * tx, ty, tz, 0.42, 0.1, 0.06, PART.TAIL);
    // mirrors
    box(B, sx * (body.width / 2 + 0.06), body.cabin[0].yb + 0.12, body.cabin[3].z - 0.25, 0.16, 0.1, 0.12, PART.PAINT);
  }
  box(B, 0, hy - 0.12, hz + 0.02, 0.8, 0.16, 0.05, PART.BLACK);       // grille
  box(B, 0, 0.36, 0, body.width - 0.08, 0.1, body.length - 1.2, PART.BLACK);   // sills
  if (kind === 'taxi') box(B, 0, body.cabin[2].yt + 0.11, -0.3, 0.5, 0.2, 0.18, PART.TAXI);
  if (interior) {
    // what the driver sees: the dash, the wheel and the pillars (left-hand drive)
    box(B, 0, 0.98, 1.02, body.width - 0.25, 0.14, 0.5, PART.INTERIOR);
    box(B, 0.38, 0.97, 0.72, 0.34, 0.2, 0.12, PART.INTERIOR);
    const rim = new THREE.TorusGeometry(0.19, 0.022, 8, 28);
    rim.rotateX(-0.38);
    B.geometry(rim, M.makeTranslation(0.38, 1.04, 0.55), { aPart: PART.INTERIOR });
    box(B, 0, 0.6, -0.1, body.width - 0.3, 0.5, 1.6, PART.INTERIOR);   // seats & floor mass
  }
  if (!interior) wheels(B, body.wheelbase, body.track, body.wheelR, 0.24);
  return B.build();
}

export const BODY = BODIES;

/** One physical material for every vehicle; paint comes from iPaint (instanced) or a uniform. */
export function vehicleMaterial({ atmosphere, instanced, paint = 0x1c2c44, brake = null, paintNode: paintIn = null }) {
  const m = new THREE.MeshPhysicalNodeMaterial();
  const u = atmosphere.uniforms;
  const part = floor(attribute('aPart', 'float').add(0.5));
  const is = (p) => abs(part.sub(p)).lessThan(0.5);
  const paintNode = paintIn ?? (instanced ? attribute('iPaint', 'vec4').rgb : uniform(new THREE.Color(paint)));
  const brakeNode = brake ?? (instanced ? attribute('iPaint', 'vec4').w : float(0));
  const C = (hex) => vec3(...lin(hex));
  m.colorNode = select(is(0), paintNode,
    select(is(1), C(0x0b0f12),
      select(is(2), C(0x121314),
        select(is(3), C(0x9a9ea2),
          select(is(4), C(0xf4f2ea),
            select(is(5), C(0x7a0a0a),
              select(is(7), C(0xffb238), C(0x161718))))))));
  m.metalnessNode = select(is(0), float(0.45), select(is(1), float(0.4), select(is(3), float(1), float(0))));
  m.roughnessNode = select(is(0), float(0.32), select(is(1), float(0.03), select(is(3), float(0.22), float(0.8))));
  m.clearcoatNode = select(is(0), float(1), float(0));
  m.clearcoatRoughnessNode = float(0.05);
  // lamps: always faintly lit, full after dark; brake lights flare
  const night = u.lamps;
  const head = vec3(1.0, 0.96, 0.88).mul(night.mul(26).add(0.5));
  const tail = vec3(1.0, 0.05, 0.03).mul(night.mul(6).add(0.35).add(brakeNode.mul(9)));
  const taxi = vec3(1.0, 0.55, 0.12).mul(night.mul(5).add(0.4));
  m.emissiveNode = select(is(4), head, select(is(5), tail, select(is(7), taxi, vec3(0))));
  return m;
}
