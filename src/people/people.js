// People on the pavements: walkers in both directions, a few standing about, umbrellas up when it rains.
// One instanced mesh. Each body is built once in code (legs, hips, torso, arms, head and hair, shoes, a
// bag, an umbrella) with every vertex tagged by limb; the vertex shader swings the limbs about the hips
// and shoulders from a walk phase, so thousands of steps cost the CPU nothing beyond moving the centres.
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, vec2, vec3, float, sin, cos, abs, select, floor, mix, uniform, normalLocal, max, length, smoothstep,
} from 'three/tsl';
import { GeoBuilder } from '../city/builder.js';
import { Rng } from '../core/rng.js';
import { lin } from '../core/math.js';
import { ROAD_HALF, KERB_H, CROSS_HALF } from '../world/config.js';
import { phaseAt, walkTime, lightAt, offsetFor, signalTime, PHASE, PERIOD, OFFSET_STEPS } from '../world/signals.js';

const LIMB = { BODY: 0, LEG_L: 1, LEG_R: 2, ARM_L: 3, ARM_R: 4, UMBRELLA: 5, BAG: 6, COAT: 7, LONGHAIR: 8 };
const SKIN = 0, HAIR = 1, TOP = 2, LOW = 3, SHOE = 4, BRELLA = 5, BAGC = 6;
const HIP = 0.9, SHOULDER = 1.42, KNEE = 0.49, ELBOW = SHOULDER - 0.28;
const HEAD = { y: 1.64, z: 0.005, rx: 0.0966, ry: 0.1155, rz: 0.105 };

/** A person 1.72 m tall standing at the origin facing +Z; +X is their left. With `fine` off, the version for
 *  people further off: fewer sides and no ears, jaw or nose (the face is painted on either way). */
function personGeometry(fine = true) {
  const n = (hi, lo) => (fine ? hi : lo);
  const B = new GeoBuilder({ aLimb: 1, aWear: 1 });
  const M = new THREE.Matrix4();
  const put = (geo, m, limb, wear) => B.geometry(geo, m, { aLimb: limb, aWear: wear });
  for (const sx of [-1, 1]) {
    const leg = sx > 0 ? LIMB.LEG_L : LIMB.LEG_R;
    // thigh and shin as one tapered column, a shoe at the foot
    // (two segments: the middle ring is the knee, where the shin bends)
    put(new THREE.CylinderGeometry(0.075, 0.052, HIP - 0.08, n(8, 6), n(2, 1)), M.makeTranslation(sx * 0.095, 0.08 + (HIP - 0.08) / 2, 0), leg, LOW);
    put(fine ? new THREE.CapsuleGeometry(0.045, 0.16, 2, 6).rotateX(Math.PI / 2).scale(1.05, 0.85, 1) : new THREE.BoxGeometry(0.095, 0.08, 0.25),
      M.makeTranslation(sx * 0.095, fine ? 0.045 : 0.04, 0.045), leg, SHOE);
    // arm in its sleeve, the hand below
    const arm = sx > 0 ? LIMB.ARM_L : LIMB.ARM_R;
    put(new THREE.CylinderGeometry(0.052, 0.04, 0.56, n(7, 5), n(2, 1)), M.makeTranslation(sx * 0.212, SHOULDER - 0.28, 0), arm, TOP);
    put(new THREE.SphereGeometry(0.062, n(8, 5), n(6, 3)), M.makeTranslation(sx * 0.2, SHOULDER - 0.02, 0), arm, TOP);
    put(new THREE.SphereGeometry(0.042, n(6, 4), n(4, 2)).scale(0.75, 1.35, 0.95), M.makeTranslation(sx * 0.212, SHOULDER - 0.61, 0.005), arm, SKIN);
    // ears
    if (fine) put(new THREE.SphereGeometry(0.026, 5, 3).scale(0.45, 1, 0.75), M.makeTranslation(sx * 0.093, HEAD.y - 0.005, -0.005), LIMB.BODY, SKIN);
  }
  // hips, torso (a little wider at the shoulders), neck, head and a cap of hair
  put(new THREE.CylinderGeometry(0.17, 0.16, 0.2, n(10, 8), 1).scale(1, 1, 0.68), M.makeTranslation(0, HIP + 0.02, 0), LIMB.BODY, LOW);
  put(new THREE.CylinderGeometry(0.2, 0.165, 0.52, n(10, 8), 1).scale(1, 1, 0.62), M.makeTranslation(0, HIP + 0.36, 0), LIMB.BODY, TOP);
  put(new THREE.SphereGeometry(0.2, n(10, 8), n(4, 2), 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.35, 0.62), M.makeTranslation(0, HIP + 0.62, 0), LIMB.BODY, TOP);
  put(new THREE.CylinderGeometry(0.05, 0.055, 0.1, n(6, 4)), M.makeTranslation(0, 1.53, 0), LIMB.BODY, SKIN);
  put(new THREE.SphereGeometry(0.105, n(12, 8), n(8, 5)).scale(0.92, 1.1, 1), M.makeTranslation(0, HEAD.y, HEAD.z), LIMB.BODY, SKIN);
  // a jaw a little narrower than the skull, and a nose
  if (fine) put(new THREE.SphereGeometry(0.075, 8, 4, 0, Math.PI * 2, Math.PI * 0.3, Math.PI * 0.7).scale(1, 0.75, 1.05), M.makeTranslation(0, HEAD.y - 0.055, 0.022), LIMB.BODY, SKIN);
  if (fine) put(new THREE.ConeGeometry(0.017, 0.04, 4).rotateY(Math.PI / 4).scale(1, 1, 0.9).rotateX(-0.25), M.makeTranslation(0, HEAD.y - 0.012, HEAD.z + 0.1), LIMB.BODY, SKIN);
  // hair: a cap that comes low at the back and sides but stops at a hairline over the forehead
  const cap = new THREE.SphereGeometry(0.112, n(12, 8), n(6, 4), 0, Math.PI * 2, 0, Math.PI * 0.6);
  const cp = cap.attributes.position;
  for (let i = 0; i < cp.count; i++) {
    const v = new THREE.Vector3(cp.getX(i), cp.getY(i), cp.getZ(i)).normalize();
    const theta = Math.acos(THREE.MathUtils.clamp(v.y, -1, 1));
    const front = Math.max(0, v.z / Math.max(1e-4, Math.hypot(v.x, v.z)));
    const limit = Math.PI * (0.6 - 0.31 * front ** 1.6);
    const t2 = (theta / (Math.PI * 0.6)) * limit;
    const az = Math.atan2(v.x, v.z);
    cp.setXYZ(i, Math.sin(t2) * Math.sin(az) * 0.112, Math.cos(t2) * 0.112, Math.sin(t2) * Math.cos(az) * 0.112);
  }
  cap.computeVertexNormals();
  put(cap.scale(0.95, 1.08, 1.02), M.makeTranslation(0, 1.655, -0.012), LIMB.BODY, HAIR);
  // a long coat's skirt down to the knee, and long hair down the back (each shown for some)
  put(new THREE.CylinderGeometry(0.175, 0.24, 0.5, n(10, 8), 1, true).scale(1, 1, 0.72), M.makeTranslation(0, HIP - 0.22, 0), LIMB.COAT, TOP);
  put(new THREE.SphereGeometry(0.11, n(8, 5), n(6, 4)).scale(0.95, 1.9, 0.55), M.makeTranslation(0, 1.5, -0.075), LIMB.LONGHAIR, HAIR);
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

export function createPeople({ scene, world, origin, atmosphere, camera, density = 1 }) {
  const { road, layout } = world;
  const u = atmosphere.uniforms;
  const count = Math.round(300 * density);
  const CROSSERS = Math.round(48 * Math.min(1.3, Math.max(0.5, density)));
  // Two crowds sharing one material: the full body for those near the camera, a lighter one beyond. Far
  // off a person is a few pixels tall, and 1,250 triangles squeezed into those pixels shade very slowly.
  function crowdGeometry(fine) {
    const base = personGeometry(fine);
    const geo = new THREE.InstancedBufferGeometry();
    for (const k of ['position', 'normal', 'aLimb', 'aWear']) geo.setAttribute(k, base.getAttribute(k));
    geo.setIndex(base.index);
    const attrs = ['iPos', 'iWalk', 'iTop', 'iLow'].map((k) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array((count + CROSSERS) * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(k, a);
      return a;
    });
    geo.instanceCount = 0;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    return { geo, attrs, n: 0 };
  }
  const crowds = [crowdGeometry(true), crowdGeometry(false)];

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
    const armA = select(isL(3), swing.mul(-0.32), select(umbrella, float(-0.2), swing.mul(0.32)));
    const isLeg = isL(1).or(isL(2));
    const isArm = isL(3).or(isL(4));
    // knees fold as the leg swings through; elbows hang a little bent and bend more as the arm comes forward
    const cph = cos(phase), sph = sin(phase);
    const kneeA = select(isL(1), max(cph.negate(), 0), max(cph, 0)).mul(0.8).add(0.08).mul(stride);
    const elbowA = select(isL(4).and(umbrella), float(-1.25),
      select(isL(3), max(sph, 0), max(sph.negate(), 0)).mul(stride).mul(0.3).add(0.18).negate());
    const angle = select(isLeg, legA, select(isArm, armA, float(0)));
    const pivotY = select(isLeg, float(HIP), float(SHOULDER));
    const angle2 = select(isLeg.and(raw.y.lessThan(KNEE + 0.001)), kneeA, select(isArm.and(raw.y.lessThan(ELBOW + 0.001)), elbowA, float(0)));
    const pivot2 = select(isLeg, float(KNEE), float(ELBOW));
    const rotX = (v, a, py) => {
      const c = cos(a), s = sin(a);
      const y0 = v.y.sub(py);
      return vec3(v.x, y0.mul(c).sub(v.z.mul(s)).add(py), y0.mul(s).add(v.z.mul(c)));
    };
    const rotated = rotX(rotX(raw, angle2, pivot2), angle, pivotY);
    const rn = rotX(rotX(nrm, angle2, float(0)), angle, float(0));
    // the umbrella shaft sits in the raised right hand: shift it there, and hide what this person lacks
    const brellaShift = vec3(-0.205, 0.055, 0.37);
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
  // a face painted on the front of the head: brows, eyes, the shadow under the nose, lips
  const rp = attribute('position', 'vec3');
  const hp = rp.sub(vec3(0, HEAD.y, HEAD.z)).div(vec3(HEAD.rx, HEAD.ry, HEAD.rz));
  const onFace = isW(SKIN).and(isL(0)).and(hp.z.greaterThan(0.35)).and(rp.y.greaterThan(1.52));
  const ex = abs(hp.x).sub(0.36);
  const eye = smoothstep(0.13, 0.08, length(vec2(ex, hp.y.sub(0.06).mul(2.1))));
  const brow = smoothstep(0.05, 0.02, abs(hp.y.sub(0.3).add(ex.mul(ex).mul(0.6)))).mul(smoothstep(0.24, 0.18, abs(ex)));
  const lips = smoothstep(0.06, 0.025, abs(hp.y.add(0.5))).mul(smoothstep(0.26, 0.18, abs(hp.x)));
  const faceCol = mix(mix(mix(skin, skin.mul(vec3(0.62, 0.42, 0.4)), lips), hair, brow), C(0x15100d), eye);
  const shaded = select(onFace, faceCol, col);
  m.colorNode = shaded;
  m.roughnessNode = select(isW(BRELLA), float(0.35).sub(u.wet.mul(0.2)), select(isW(HAIR), float(0.55), float(0.85)));
  // the street light that falls on them after dark (the lamps are painted on the ground, not real lights)
  m.emissiveNode = shaded.mul(C(0xffc890)).mul(u.lamps.mul(0.22)).add(select(isW(BRELLA), col.mul(u.lamps.mul(0.15)), vec3(0)));

  const mesh = new THREE.Group();
  mesh.name = 'people';
  for (const [i, c] of crowds.entries()) {
    const part = new THREE.Mesh(c.geo, m);
    part.frustumCulled = false;
    part.castShadow = true;
    part.receiveShadow = true;
    part.name = i === 0 ? 'people-near' : 'people-far';
    mesh.add(part);
  }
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

  // ---- people crossing the avenue: they gather at the kerb as the avenue's green runs out, cross on the walk
  // signal (the cross street's green) and are gone on the far pavement
  const crossers = [];
  const crossedCycle = new Map();     // junction -> the signal cycle its crossers were made for
  function gather(sz) {
    const cycle = Math.floor(signalTime.value / PERIOD - offsetFor(sz) / OFFSET_STEPS);    // a new crowd each cycle
    if (crossedCycle.get(sz) === cycle) return;
    crossedCycle.set(sz, cycle);
    const busy = (crowd[layout.districtAt(sz).kind] ?? 1) / 1.6;
    for (const zs of [1, -1]) {
      for (const dirU of [1, -1]) {
        const n = Math.round(rng.range(0.5, 3.5) * busy * Math.min(1.3, density));
        for (let k = 0; k < n && crossers.length < CROSSERS; k++) {
          const p = spawn({}, 0, 0);
          p.sz = sz;
          p.zc = sz + zs * (CROSS_HALF + 3.2) + rng.range(-1.4, 1.4);
          p.dirU = dirU;
          p.u = -dirU * (ROAD_HALF + rng.range(0.7, 2.4));
          p.speed = rng.range(1.4, 1.75);
          p.delay = rng.range(0, 2.2);           // reaction once the signal changes
          crossers.push(p);
        }
      }
    }
  }

  const pt = {}, fr = {};
  let near2 = 0, cx = 0, cz = 0, raining = false;
  function put(x, y, z, heading, p, cadence) {
    const dx = x - cx, dz = z - cz;
    const c = !camera || dx * dx + dz * dz < near2 ? crowds[0] : crowds[1];
    const [iPos, iWalk, iTop, iLow] = c.attrs, n = c.n++;
    iPos.setXYZW(n, x, y, z, heading);
    iWalk.setXYZW(n, p.phase, cadence, p.scale, raining && p.carries ? p.brella : 0);
    iTop.setXYZW(n, p.top[0], p.top[1], p.top[2], p.bag);
    iLow.setXYZW(n, p.low[0], p.low[1], p.low[2], p.tone);
  }
  return {
    mesh,
    reset(sHero) { reset(sHero); crossers.length = 0; crossedCycle.clear(); },
    update(dt, sHero) {
      walkT.value += dt;
      raining = u.rain.value > 0.25;
      // full detail while a person stands over ~100 px tall on a 1440p screen: ~30 m at a 40° lens
      const near = 30 * Math.tan(THREE.MathUtils.degToRad(20)) / Math.tan(THREE.MathUtils.degToRad((camera?.fov ?? 40) / 2));
      near2 = near * near;
      cx = camera ? camera.position.x : 0; cz = camera ? camera.position.z : 0;
      for (const c of crowds) c.n = 0;
      for (const p of people) {
        // along the avenue they cross the side streets with the avenue's green, if enough of it is left
        let step = p.speed * p.dir * dt;
        p.waiting = false;
        if (step) {
          const z0 = road.zOfS(p.s);
          const sz = layout.streetBeyond(z0 - p.dir * CROSS_HALF, p.dir);
          if (sz !== null) {
            const toKerb = (sz - p.dir * CROSS_HALF - z0) * p.dir;
            if (toKerb > 0 && toKerb < 0.9 && phaseAt(sz) > PHASE.AV_AMBER - 14 / PERIOD) { step = 0; p.waiting = true; }
          }
        }
        p.s += step;
        const rel = p.s - sHero;
        if (rel < -BEHIND) spawn(p, sHero, 1);
        else if (rel > AHEAD) spawn(p, sHero, -1);
        const z = road.zOfS(p.s);
        road.frameZ(z, fr);
        const uu = p.side * (ROAD_HALF + p.off);
        road.point(z, uu, 0, pt);
        // down off the kerb across a side street
        const sz = layout.streetBeyond(z - CROSS_HALF, 1);
        const onRoad = sz !== null && Math.abs(z - sz) < CROSS_HALF;
        // facing: along the pavement for walkers; idlers face the shops or wherever they chose
        let heading = fr.heading + (p.dir < 0 ? Math.PI : 0);
        if (p.idle) heading = fr.heading + p.side * p.heading0;
        put(pt.x, onRoad ? 0 : KERB_H, pt.z - origin.z, heading, p, p.waiting ? 0 : p.speed * 4.3 / p.scale);
      }
      // the avenue's crossings near the hero
      const zHero = road.zOfS(sHero);
      for (const sz of layout.streetsIn(zHero - 90, zHero + 320)) {
        const ph = phaseAt(sz);
        if (ph > PHASE.AV_AMBER - 10 / PERIOD && ph < PHASE.CROSS_GREEN) gather(sz);
      }
      for (let i = crossers.length - 1; i >= 0; i--) {
        const p = crossers[i];
        const z = p.zc;
        if (Math.abs(z - zHero) > 420) { crossers.splice(i, 1); continue; }
        const w = walkTime(p.sz);
        const walking = (w > p.delay) || (p.u * p.dirU > -ROAD_HALF && lightAt(p.sz, false) === 'red');
        if (walking) p.u += p.speed * p.dirU * dt;
        if (p.u * p.dirU > ROAD_HALF + 2.5) { crossers.splice(i, 1); continue; }
        road.frameZ(z, fr);
        road.point(z, p.u, 0, pt);
        const y = Math.abs(p.u) > ROAD_HALF ? KERB_H : 0;
        put(pt.x, y, pt.z - origin.z, fr.heading + p.dirU * Math.PI / 2, p, walking ? p.speed * 4.3 / p.scale : 0);
      }
      for (const c of crowds) {
        c.geo.instanceCount = c.n;
        for (const a of c.attrs) { a.needsUpdate = true; a.clearUpdateRanges(); a.addUpdateRange(0, c.n * 4); }
      }
    },
  };
}
