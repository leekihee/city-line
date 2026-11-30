// People on the pavements: walkers in both directions, a few standing about, umbrellas up when it rains.
// One instanced mesh. Each body is built once in code (legs, hips, torso, arms, head and hair, shoes, a
// bag, an umbrella) with every vertex tagged by limb; the vertex shader swings the limbs about the hips
// and shoulders from a walk phase, so thousands of steps cost the CPU nothing beyond moving the centres.
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, vec3, float, sin, cos, abs, select, floor, mix, uniform, normalLocal,
} from 'three/tsl';
import { GeoBuilder } from '../city/builder.js';
import { Rng } from '../core/rng.js';
import { lin } from '../core/math.js';
import { ROAD_HALF, KERB_H } from '../world/config.js';

const LIMB = { BODY: 0, LEG_L: 1, LEG_R: 2, ARM_L: 3, ARM_R: 4, UMBRELLA: 5, BAG: 6, COAT: 7, LONGHAIR: 8 };
const SKIN = 0, HAIR = 1, TOP = 2, LOW = 3, SHOE = 4, BRELLA = 5, BAGC = 6;
const HIP = 0.9, SHOULDER = 1.42;

/** A person 1.72 m tall standing at the origin facing +Z; +X is their left. */
function personGeometry() {
  const B = new GeoBuilder({ aLimb: 1, aWear: 1 });
  const M = new THREE.Matrix4();
  const put = (geo, m, limb, wear) => B.geometry(geo, m, { aLimb: limb, aWear: wear });
  for (const sx of [-1, 1]) {
    const leg = sx > 0 ? LIMB.LEG_L : LIMB.LEG_R;
    // thigh and shin as one tapered column, a shoe at the foot
    put(new THREE.CylinderGeometry(0.075, 0.052, HIP - 0.08, 8, 1), M.makeTranslation(sx * 0.095, 0.08 + (HIP - 0.08) / 2, 0), leg, LOW);
    put(new THREE.BoxGeometry(0.1, 0.08, 0.25), M.makeTranslation(sx * 0.095, 0.04, 0.04), leg, SHOE);
    // arm in its sleeve, the hand below
    const arm = sx > 0 ? LIMB.ARM_L : LIMB.ARM_R;
    put(new THREE.CylinderGeometry(0.052, 0.04, 0.56, 7, 1), M.makeTranslation(sx * 0.212, SHOULDER - 0.28, 0), arm, TOP);
    put(new THREE.SphereGeometry(0.062, 8, 6), M.makeTranslation(sx * 0.2, SHOULDER - 0.02, 0), arm, TOP);
    put(new THREE.SphereGeometry(0.045, 6, 4), M.makeTranslation(sx * 0.212, SHOULDER - 0.6, 0.0), arm, SKIN);
  }
  // hips, torso (a little wider at the shoulders), neck, head and a cap of hair
  put(new THREE.CylinderGeometry(0.17, 0.16, 0.2, 10, 1).scale(1, 1, 0.68), M.makeTranslation(0, HIP + 0.02, 0), LIMB.BODY, LOW);
  put(new THREE.CylinderGeometry(0.2, 0.165, 0.52, 10, 1).scale(1, 1, 0.62), M.makeTranslation(0, HIP + 0.36, 0), LIMB.BODY, TOP);
  put(new THREE.SphereGeometry(0.2, 10, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.35, 0.62), M.makeTranslation(0, HIP + 0.62, 0), LIMB.BODY, TOP);
  put(new THREE.CylinderGeometry(0.05, 0.055, 0.1, 6), M.makeTranslation(0, 1.53, 0), LIMB.BODY, SKIN);
  put(new THREE.SphereGeometry(0.105, 10, 8).scale(0.92, 1.1, 1), M.makeTranslation(0, 1.64, 0.005), LIMB.BODY, SKIN);
  put(new THREE.SphereGeometry(0.112, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.58).scale(0.95, 1.08, 1.02), M.makeTranslation(0, 1.655, -0.012), LIMB.BODY, HAIR);
  // a long coat's skirt down to the knee, and long hair down the back (each shown for some)
  put(new THREE.CylinderGeometry(0.175, 0.24, 0.5, 10, 1, true).scale(1, 1, 0.72), M.makeTranslation(0, HIP - 0.22, 0), LIMB.COAT, TOP);
  put(new THREE.SphereGeometry(0.11, 8, 6).scale(0.95, 1.9, 0.55), M.makeTranslation(0, 1.5, -0.075), LIMB.LONGHAIR, HAIR);
  // a backpack or shoulder bag (shown for some)
  put(new THREE.BoxGeometry(0.28, 0.36, 0.13), M.makeTranslation(0, HIP + 0.38, -0.17), LIMB.BAG, BAGC);
  // umbrella: shaft from the raised right hand, an eight-panel canopy
  put(new THREE.CylinderGeometry(0.01, 0.01, 0.85, 4), M.makeTranslation(0, 1.42, 0), LIMB.UMBRELLA, SHOE);
  const canopy = new THREE.ConeGeometry(0.5, 0.28, 8, 1, true).translate(0, 1.88, 0);
  put(canopy, M.identity(), LIMB.UMBRELLA, BRELLA);
  // its underside: the same cone with the winding and normals turned round
  const under = canopy.clone();
  const ix = under.index.array;
  for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
  const nn = under.attributes.normal;
  for (let i = 0; i < nn.count; i++) nn.setXYZ(i, -nn.getX(i), -nn.getY(i), -nn.getZ(i));
  put(under, M.makeTranslation(0, -0.004, 0), LIMB.UMBRELLA, BRELLA);
  return B.build();
}

const TOPS = [[0x1c1c1e, 6], [0x3a3d42, 4], [0xd9d4c8, 3], [0x2b3550, 3], [0x8a7a62, 3], [0xf2f0ea, 2], [0x6b2a2a, 1], [0x48593f, 1], [0xc49a5a, 1], [0x9fb4c8, 1]];
const LOWS = [[0x1a1a1c, 6], [0x2e3a52, 4], [0x5a5a5e, 3], [0xb8ad98, 2], [0x3b3027, 2], [0xe6e2da, 1]];
const BRELLAS = [0x111214, 0x1c2a44, 0xd8dde0, 0x7a1c22, 0x2f4a3a, 0xc8b070];
const pickW = (r, list) => {
  let t = 0;
  for (const [, w] of list) t += w;
  let x = r.next() * t;
  for (const [v, w] of list) { x -= w; if (x <= 0) return v; }
  return list[0][0];
};

export function createPeople({ scene, world, origin, atmosphere, density = 1 }) {
  const { road, layout } = world;
  const u = atmosphere.uniforms;
  const count = Math.round(300 * density);
  const base = personGeometry();
  const geo = new THREE.InstancedBufferGeometry();
  for (const k of ['position', 'normal', 'aLimb', 'aWear']) geo.setAttribute(k, base.getAttribute(k));
  geo.setIndex(base.index);
  const iPos = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
  const iWalk = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
  const iTop = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
  const iLow = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
  for (const a of [iPos, iWalk, iTop, iLow]) a.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('iPos', iPos);
  geo.setAttribute('iWalk', iWalk);
  geo.setAttribute('iTop', iTop);
  geo.setAttribute('iLow', iLow);
  geo.instanceCount = 0;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  // ---- material: limbs swung in the vertex stage
  const walkT = uniform(0);
  const m = new THREE.MeshStandardNodeMaterial();
  const P = attribute('iPos', 'vec4');
  const W = attribute('iWalk', 'vec4');     // phase offset, cadence (rad/s), scale, umbrella (0 or 1+colour)
  const TOPc = attribute('iTop', 'vec4');   // top colour, bag flag
  const LOWc = attribute('iLow', 'vec4');   // bottom colour, skin/hair tone
  const limb = floor(attribute('aLimb', 'float').add(0.5));
  const wear = floor(attribute('aWear', 'float').add(0.5));
  const isL = (k) => abs(limb.sub(k)).lessThan(0.5);
  const umbrella = W.w.greaterThan(0.5);
  const phase = walkT.mul(W.y).add(W.x);
  const stride = W.y.greaterThan(0.1).select(float(1), float(0));
  const swing = sin(phase).mul(stride);
  m.positionNode = Fn(() => {
    const raw = attribute('position', 'vec3').toVar();
    const nrm = attribute('normal', 'vec3').toVar();
    // legs swing about the hip, arms opposite about the shoulder; with an umbrella the right arm holds it up
    const legA = select(isL(1), swing.mul(0.42), swing.mul(-0.42));
    const armA = select(isL(3), swing.mul(-0.32), select(umbrella, float(-0.75), swing.mul(0.32)));
    const isLeg = isL(1).or(isL(2));
    const isArm = isL(3).or(isL(4));
    const angle = select(isLeg, legA, select(isArm, armA, float(0)));
    const pivotY = select(isLeg, float(HIP), float(SHOULDER));
    const y0 = raw.y.sub(pivotY), z0 = raw.z;
    const c = cos(angle), s = sin(angle);
    const rotated = vec3(raw.x, y0.mul(c).sub(z0.mul(s)).add(pivotY), y0.mul(s).add(z0.mul(c)));
    const rn = vec3(nrm.x, nrm.y.mul(c).sub(nrm.z.mul(s)), nrm.y.mul(s).add(nrm.z.mul(c)));
    // the umbrella shaft sits in the raised right hand: shift it there, and hide what this person lacks
    const brellaShift = vec3(-0.21, 0.02, 0.3);
    // TOPc.w packs bag (1), coat (2) and long hair (4)
    const flags = TOPc.w;
    const bit = (b) => floor(flags.div(b)).mod(2);
    const keep = select(isL(5), umbrella.select(float(1), float(0)), select(isL(6), bit(1), select(isL(7), bit(2), select(isL(8), bit(4), float(1)))));
    const local = select(isL(5), raw.add(brellaShift), rotated).mul(keep);
    // a small rise and fall with each step
    const bob = abs(sin(phase)).mul(0.028).mul(stride);
    const scaled = local.mul(W.z).add(vec3(0, bob, 0));
    const h = P.w;
    const ch = cos(h), sh = sin(h);
    const world = vec3(scaled.x.mul(ch).add(scaled.z.mul(sh)), scaled.y, scaled.z.mul(ch).sub(scaled.x.mul(sh))).add(P.xyz);
    normalLocal.assign(vec3(rn.x.mul(ch).add(rn.z.mul(sh)), rn.y, rn.z.mul(ch).sub(rn.x.mul(sh))));
    return world;
  })();
  const C = (hex) => vec3(...lin(hex));
  const skin = mix(C(0xc99a7a), C(0x8f6448), LOWc.w);
  const hair = mix(C(0x0d0b0a), C(0x4a3626), LOWc.w.mul(LOWc.w));
  const bi = W.w.sub(1);
  const brellaCol = select(bi.lessThan(0.5), C(BRELLAS[0]), select(bi.lessThan(1.5), C(BRELLAS[1]), select(bi.lessThan(2.5), C(BRELLAS[2]),
    select(bi.lessThan(3.5), C(BRELLAS[3]), select(bi.lessThan(4.5), C(BRELLAS[4]), C(BRELLAS[5]))))));
  const isW = (k) => abs(wear.sub(k)).lessThan(0.5);
  const col = select(isW(SKIN), skin, select(isW(HAIR), hair, select(isW(TOP), TOPc.rgb, select(isW(LOW), LOWc.rgb,
    select(isW(SHOE), C(0x151515), select(isW(BRELLA), brellaCol, C(0x23201d)))))));
  m.colorNode = col;
  m.roughnessNode = select(isW(BRELLA), float(0.35).sub(u.wet.mul(0.2)), select(isW(HAIR), float(0.55), float(0.85)));
  // the street light that falls on them after dark (the lamps are painted on the ground, not real lights)
  m.emissiveNode = col.mul(C(0xffc890)).mul(u.lamps.mul(0.22)).add(select(isW(BRELLA), col.mul(u.lamps.mul(0.15)), vec3(0)));

  const mesh = new THREE.Mesh(geo, m);
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'people';
  scene.add(mesh);

  // ---- the walkers
  const rng = new Rng(4471);
  const BEHIND = 140, AHEAD = 420;
  const crowd = { shops: 1.6, towers: 1.0, apartments: 0.75, park: 0.55, river: 0.35 };
  const people = [];
  function spawn(p, sHero, far) {
    // try a few spots, keeping more where the district is busy
    for (let k = 0; k < 6; k++) {
      p.s = far === 0 ? sHero - BEHIND + rng.next() * (BEHIND + AHEAD) : far > 0 ? sHero + AHEAD - rng.next() * 30 : sHero - BEHIND + rng.next() * 20;
      const d = layout.districtAt(road.zOfS(p.s));
      if (rng.next() < (crowd[d.kind] ?? 1) / 1.6) break;
    }
    p.side = rng.chance(0.5) ? 1 : -1;
    p.idle = rng.chance(0.1);
    p.dir = rng.chance(0.5) ? 1 : -1;
    p.speed = p.idle ? 0 : rng.range(1.05, 1.6);
    // two loose lanes on the pavement between the trees and the shop fronts; idlers near the fronts
    p.off = p.idle ? rng.range(5.2, 5.8) : (p.dir > 0 ? rng.range(2.95, 3.6) : rng.range(3.9, 4.6));
    p.heading0 = p.idle ? (rng.chance(0.6) ? Math.PI / 2 : rng.range(0, Math.PI * 2)) : 0;
    p.phase = rng.next() * Math.PI * 2;
    p.scale = rng.range(0.9, 1.07);
    p.top = lin(pickW(rng, TOPS));
    p.low = lin(pickW(rng, LOWS));
    p.tone = rng.next();
    p.bag = (rng.chance(0.35) ? 1 : 0) + (rng.chance(0.28) ? 2 : 0) + (rng.chance(0.4) ? 4 : 0);
    p.brella = 1 + rng.int(0, BRELLAS.length - 1);
    p.carries = rng.chance(0.88);
    return p;
  }
  function reset(sHero) {
    people.length = 0;
    for (let i = 0; i < count; i++) people.push(spawn({}, sHero, 0));
  }

  const pt = {}, fr = {};
  return {
    mesh,
    reset,
    update(dt, sHero) {
      walkT.value += dt;
      const raining = u.rain.value > 0.25;
      let n = 0;
      for (const p of people) {
        p.s += p.speed * p.dir * dt;
        const rel = p.s - sHero;
        if (rel < -BEHIND) spawn(p, sHero, 1);
        else if (rel > AHEAD) spawn(p, sHero, -1);
        const z = road.zOfS(p.s);
        road.frameZ(z, fr);
        const uu = p.side * (ROAD_HALF + p.off);
        road.point(z, uu, 0, pt);
        // facing: along the pavement for walkers; idlers face the shops or wherever they chose
        let heading = fr.heading + (p.dir < 0 ? Math.PI : 0);
        if (p.idle) heading = fr.heading + p.side * p.heading0;
        iPos.setXYZW(n, pt.x, KERB_H, pt.z - origin.z, heading);
        iWalk.setXYZW(n, p.phase, p.speed * 4.3 / p.scale, p.scale, raining && p.carries ? p.brella : 0);
        iTop.setXYZW(n, p.top[0], p.top[1], p.top[2], p.bag);
        iLow.setXYZW(n, p.low[0], p.low[1], p.low[2], p.tone);
        n++;
      }
      geo.instanceCount = n;
      for (const a of [iPos, iWalk, iTop, iLow]) a.needsUpdate = true;
    },
  };
}
