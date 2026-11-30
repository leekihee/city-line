// The hero's windscreen seen from the driver's seat in the rain: beads of water that gather between
// sweeps, two wiper arms that clear them, and the drops catching the street light. Seen only in the cockpit.
//
// The screen is a quad in the car's frame. Points on it are measured in metres as (x across, s up the slant
// from the bottom edge); each wiper turns about a pivot on the bottom edge, sweeping from flat (pointing +x)
// up to SWEEP radians and back, then resting, so a pixel's "time since last wiped" is known exactly.
import * as THREE from 'three/webgpu';
import {
  Fn, uv, vec2, vec3, vec4, float, floor, fract, sin, dot, smoothstep, length, atan, acos, select, min, max, mix,
  uniform, clamp, mod, abs, step,
} from 'three/tsl';
import { lin } from '../core/math.js';

const BOTTOM = { z: 1.15, y: 0.955, hw: 0.8 };
const TOP = { z: 0.36, y: 1.39, hw: 0.66 };
const SLANT = Math.hypot(BOTTOM.z - TOP.z, TOP.y - BOTTOM.y);
const ARM = 0.66;
const SWEEP = 1.95;          // radians
const SWEEP_TIME = 1.15;     // seconds up and back
const CYCLE = 2.3;           // including the rest
const PIVOTS = [-0.62, 0.12];

const hash21 = (p) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453));

export function createWindscreen({ atmosphere }) {
  const u = atmosphere.uniforms;
  const group = new THREE.Group();
  group.name = 'windscreen';
  group.visible = false;
  const wipeT = uniform(0);

  // ---- the glass: a trapezoid just inside the real one
  const geo = new THREE.BufferGeometry();
  const inset = 0.03;
  const P = [
    [-BOTTOM.hw, BOTTOM.y - inset, BOTTOM.z - inset], [BOTTOM.hw, BOTTOM.y - inset, BOTTOM.z - inset],
    [TOP.hw, TOP.y - inset, TOP.z - inset], [-TOP.hw, TOP.y - inset, TOP.z - inset],
  ];
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P.flat(), 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.computeVertexNormals();

  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const q = uv();
  // metric position on the screen: x across (car +X), s up the slant
  const halfW = mix(float(BOTTOM.hw), float(TOP.hw), q.y);
  const mx = q.x.sub(0.5).mul(2).mul(halfW);
  const ms = q.y.mul(SLANT);
  // time since a wiper last passed this point (or a long time if neither reaches it)
  const sinceWiped = Fn(([pivot]) => {
    const d = vec2(mx.sub(pivot), ms);
    const r = length(d);
    const phi = atan(d.y, d.x);
    const reach = r.lessThan(ARM).and(phi.greaterThanEqual(0)).and(phi.lessThanEqual(SWEEP));
    const t1 = acos(clamp(float(1).sub(phi.mul(2 / SWEEP)), -1, 1)).mul(SWEEP_TIME / (2 * Math.PI));
    const t2 = float(SWEEP_TIME).sub(t1);
    const tc = mod(wipeT, CYCLE);
    const age = select(tc.greaterThanEqual(t2), tc.sub(t2), select(tc.greaterThanEqual(t1), tc.sub(t1), tc.add(float(CYCLE).sub(t2))));
    return select(reach, age, float(100));
  });
  const age = min(sinceWiped(float(PIVOTS[0])), sinceWiped(float(PIVOTS[1])));

  // beads: two layers of cells; each drop lands at its own moment after the wipe and stays
  const drops = Fn(([scale, seed]) => {
    const c = vec2(mx, ms).mul(scale).add(seed);
    const id = floor(c);
    const h = hash21(id);
    const h2 = hash21(id.add(7.7));
    const centre = vec2(hash21(id.add(1.3)), hash21(id.add(3.9))).mul(0.6).add(0.2);
    const f = fract(c).sub(centre);
    const radius = h2.mul(0.12).add(0.05);
    const dist = length(f.mul(vec2(1, 1.15)));
    const landed = smoothstep(h.mul(CYCLE * 0.9), h.mul(CYCLE * 0.9).add(0.05), age).mul(u.rain).mul(step(0.35, hash21(id.add(11.3))));
    const body = smoothstep(radius, radius.mul(0.7), dist).mul(landed);
    // a bright crescent on the lower side (light from above refracted through the bead) and a dark rim
    const glint = smoothstep(radius.mul(0.6), radius.mul(0.2), length(f.sub(vec2(0, radius.mul(-0.35))))).mul(landed);
    const rim = smoothstep(radius.mul(0.55), radius.mul(0.95), dist).mul(body);
    return vec4(body, glint, rim, h);
  });
  const a = drops(float(38), vec2(0));
  const b = drops(float(23), vec2(5.1, 2.3));
  const body = max(a.x, b.x);
  const glint = max(a.y, b.y);
  const rim = max(a.z, b.z);
  // drops carry the colour of the light behind: warm street light at night, the grey sky by day
  const warm = vec3(...lin(0xffc58e)).mul(u.lamps).mul(1.4);
  const skyish = vec3(...lin(0x9aa4ae)).mul(float(1).sub(u.lamps).mul(0.8).add(0.12));
  const lightCol = warm.add(skyish);
  // a thin sheet of water smears the view a little where the wipers have not been for a while
  const film = smoothstep(0.4, 2.0, age).mul(u.rain).mul(0.08);
  const col = lightCol.mul(glint.mul(0.55).add(body.mul(0.1)));
  m.colorNode = vec4(max(col, vec3(0)).add(lightCol.mul(film)), 1);
  m.opacityNode = clamp(body.mul(0.28).add(glint.mul(0.3)).add(rim.mul(0.25)).add(film), 0, 0.8);
  const glass = new THREE.Mesh(geo, m);
  glass.renderOrder = 950;
  group.add(glass);

  // ---- wiper arms: a pivot frame on the bottom edge with x across and y up the slant
  const up = new THREE.Vector3(0, TOP.y - BOTTOM.y, TOP.z - BOTTOM.z).normalize();
  const across = new THREE.Vector3(1, 0, 0);
  const normal = new THREE.Vector3().crossVectors(across, up).normalize();
  const basis = new THREE.Matrix4().makeBasis(across, up, normal);
  const armMat = new THREE.MeshStandardNodeMaterial({ color: 0x0b0b0c, roughness: 0.6 });
  const arms = PIVOTS.map((px) => {
    const pivot = new THREE.Group();
    pivot.position.set(px, BOTTOM.y - inset - 0.005, BOTTOM.z - inset + 0.01);
    pivot.quaternion.setFromRotationMatrix(basis);
    const spin = new THREE.Group();
    const blade = new THREE.Mesh(new THREE.BoxGeometry(ARM, 0.018, 0.02).translate(ARM / 2, 0, 0.012), armMat);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(ARM * 0.9, 0.012, 0.012).translate(ARM * 0.45, 0, 0.03), armMat);
    spin.add(blade, arm);
    pivot.add(spin);
    group.add(pivot);
    return spin;
  });

  let t = 0;
  return {
    group,
    update(dt, rain, visible) {
      group.visible = visible;
      // the wipers run while it rains (and finish their sweep after), resting otherwise
      const tc = t % CYCLE;
      if (rain > 0.05 || tc < SWEEP_TIME) t += dt;
      wipeT.value = t;
      const tcNow = t % CYCLE;
      const theta = tcNow < SWEEP_TIME ? SWEEP * (0.5 - 0.5 * Math.cos((2 * Math.PI * tcNow) / SWEEP_TIME)) : 0;
      for (const s of arms) s.rotation.z = theta;
    },
  };
}
