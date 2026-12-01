// The hero car and the traffic around it. Traffic keeps to lanes in both directions, follows the car in
// front, and is recycled from one end of the stretch around the hero to the other, so the road never
// empties. The hero's own lane is kept clear ahead.
import * as THREE from 'three/webgpu';
import { buildVehicle, buildInterior, wheelGeometry, vehicleMaterial, interiorMaterial, BODY } from './carmodel.js';
import { laneU, LANES } from '../world/config.js';
import { Rng } from '../core/rng.js';
import { lin, clamp } from '../core/math.js';
import { uniform } from 'three/tsl';
import { createWindscreen } from './windscreen.js';

const KINDS = [['sedan', 5], ['suv', 3], ['hatch', 2], ['taxi', 2], ['van', 1.2], ['truck', 1], ['bus', 0.6]];
const LENGTH = { sedan: 4.85, suv: 4.75, hatch: 4.15, taxi: 4.85, van: 5.15, truck: 5.1, bus: 11 };
const PAINTS = [
  [0xe9e9e6, 5], [0x1a1a1c, 4], [0x9a9da0, 4], [0x5a5e63, 3], [0x2b3b55, 1.5], [0x7a1d1d, 1], [0xd8d4c8, 1.5], [0x3c4a3a, 0.5], [0x1f3550, 1],
];
const BUS_PAINTS = [0x2a6ad1, 0x3aa34a, 0xd23b2b];      // blue trunk, green branch, red express
const TAXI_PAINTS = [0xf08a24, 0xe6e6e2, 0xbfc2c4];
const TRUCK_PAINTS = [0x1f4fa0, 0x1f4fa0, 0xe9e9e6, 0x2a62b8];
const VAN_PAINTS = [[0xe9e9e6, 4], [0x9a9da0, 2], [0x1a1a1c, 2], [0x3c4a5a, 1]];
const BEHIND = 260;
const AHEAD = 950;
export const HERO_LANE = 1;

function pick(rng, list) {
  let t = 0;
  for (const [, w] of list) t += w;
  let r = rng.next() * t;
  for (const [v, w] of list) { r -= w; if (r <= 0) return v; }
  return list[0][0];
}

export function createTraffic({ scene, world, origin, atmosphere, density = 1 }) {
  const { road } = world;
  const rng = new Rng(9137);

  // ---- hero
  const heroPaint = uniform(new THREE.Color(...lin(0x8c0f16)));
  const brake = uniform(0);
  const heroMat = vehicleMaterial({ atmosphere, instanced: false, brake, paintNode: heroPaint, kind: 'sedan' });
  const hero = new THREE.Group();
  hero.name = 'hero';
  const heroBody = new THREE.Mesh(buildVehicle('sedan', { hero: true, wheels: false }), heroMat);
  heroBody.castShadow = true;
  heroBody.receiveShadow = true;
  hero.add(heroBody);
  const cabin = new THREE.Mesh(buildInterior('sedan'), interiorMaterial({ atmosphere }));
  cabin.visible = false;
  hero.add(cabin);
  const screen = createWindscreen({ atmosphere });
  hero.add(screen.group);
  const wheelGeo = wheelGeometry(BODY.sedan.wheelR, 0.235, true);
  const wheels = [];
  const B = BODY.sedan;
  for (const z of B.wheelbase) for (const x of [-B.track, B.track]) {
    const w = new THREE.Mesh(wheelGeo, heroMat);
    w.position.set(x, B.wheelR, z);
    w.castShadow = true;
    hero.add(w);
    wheels.push(w);
  }
  // headlights that really light the road after dark
  const beam = new THREE.SpotLight(0xfff1dc, 0, 90, 0.48, 0.55, 1.4);
  beam.position.set(0, 0.75, 2.2);
  beam.target.position.set(0, 0, 24);
  hero.add(beam, beam.target);
  scene.add(hero);

  // ---- traffic pools
  const pools = {};
  for (const [kind] of KINDS) {
    const geo = buildVehicle(kind);
    const cap = kind === 'bus' ? 14 : 70;
    const paint = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    geo.setAttribute('iPaint', paint);
    const mesh = new THREE.InstancedMesh(geo, vehicleMaterial({ atmosphere, instanced: true, kind }), cap);
    mesh.count = 0;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.name = `traffic-${kind}`;
    scene.add(mesh);
    pools[kind] = { mesh, paint, cap };
  }

  /** dir +1 travels with the hero (lanes 0 and 2 only), -1 is oncoming (all lanes). */
  const cars = [];
  function makeCar(dir, lane, s, heroSpeed) {
    let kind = pick(rng, KINDS);
    if (kind === 'bus' && lane !== LANES - 1) kind = 'sedan';
    const paintHex = kind === 'bus' ? rng.pick(BUS_PAINTS) : kind === 'taxi' ? rng.pick(TAXI_PAINTS) : kind === 'truck' ? rng.pick(TRUCK_PAINTS) : kind === 'van' ? pick(rng, VAN_PAINTS) : pick(rng, PAINTS);
    const want = dir > 0 ? heroSpeed * rng.range(0.78, 1.12) : rng.range(11, 17);
    return { kind, dir, lane, s, v: want, want: kind === 'bus' || kind === 'truck' ? want * 0.88 : want, paint: lin(paintHex), brake: 0 };
  }

  function lanes() {
    const out = [];
    for (let l = 0; l < LANES; l++) if (l !== HERO_LANE) out.push([1, l]);
    for (let l = 0; l < LANES; l++) out.push([-1, l]);
    return out;
  }

  function reset(sHero, heroSpeed) {
    cars.length = 0;
    for (const [dir, lane] of lanes()) {
      let s = sHero - BEHIND + rng.range(0, 30);
      while (s < sHero + AHEAD) {
        cars.push(makeCar(dir, lane, s, heroSpeed));
        s += rng.range(dir > 0 ? 30 : 26, dir > 0 ? 90 : 75) / density;
      }
    }
  }

  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
  const _up = new THREE.Vector3(0, 1, 0);
  const frame = {};
  const pt = {};
  let spin = 0;
  const heroState = { s: 0, speed: 0, z: 0, x: 0, heading: 0 };

  function place(s, u, dir, out) {
    const z = road.zOfS(s);
    road.frameZ(z, frame);
    road.point(z, u, 0, pt);
    out.x = pt.x; out.z = pt.z; out.heading = frame.heading + (dir < 0 ? Math.PI : 0);
    return out;
  }

  const tmp = {};
  return {
    hero,
    heroState,
    beam,
    reset,
    setCabin(on) { cabin.visible = on; heroState.cabin = on; },
    setPaint(hex) { heroPaint.value.setRGB(...lin(hex)); },
    /** Cars near a true-world point (for the passing-whoosh sound). */
    nearest(x, z) {
      let best = 1e9, speed = 0;
      for (const c of cars) {
        const d = Math.hypot(c._x - x, c._z - z);
        if (d < best) { best = d; speed = c.v; }
      }
      return { distance: best, speed };
    },
    update(dt, sHero, heroSpeed, time) {
      // ---- hero pose
      const u = laneU(HERO_LANE, 1);
      place(sHero, u, 1, tmp);
      heroState.s = sHero; heroState.speed = heroSpeed; heroState.x = tmp.x; heroState.z = tmp.z; heroState.heading = tmp.heading;
      const bob = Math.sin(time * 9.1) * 0.004 * Math.min(1, heroSpeed / 10) + Math.sin(time * 2.3) * 0.003;
      hero.position.set(tmp.x, bob, tmp.z - origin.z);
      hero.rotation.set(-heroState.accel * 0.004 || 0, tmp.heading, 0, 'YXZ');
      spin += (heroSpeed * dt) / BODY.sedan.wheelR;
      for (const w of wheels) w.rotation.x = spin;
      beam.intensity = atmosphere.uniforms.lamps.value * 160;
      screen.update(dt, atmosphere.uniforms.rain.value, !!heroState.cabin);

      // ---- traffic
      const byLane = new Map();
      for (const c of cars) {
        const key = c.dir * 10 + c.lane;
        if (!byLane.has(key)) byLane.set(key, []);
        byLane.get(key).push(c);
      }
      for (const list of byLane.values()) {
        list.sort((a, b) => (a.s - b.s) * a.dir);       // rear first along its travel
        for (let i = 0; i < list.length; i++) {
          const c = list[i], ahead = list[i + 1];
          let target = c.dir > 0 ? Math.min(c.want, heroSpeed * 1.25 + 2) : c.want;
          // keep the lane beside the hero (where the tracking camera rides) clear around the hero
          if (c.dir > 0 && c.lane === 0) {
            const rel = c.s - sHero;
            if (rel < -9 && rel > -40) target = Math.min(target, heroSpeed * 0.97);
            if (rel > 9 && rel < 40) target = Math.max(target, heroSpeed * 1.03);
            if (Math.abs(rel) <= 9) c.s = sHero + (rel < 0 ? -9.5 : 9.5);
          }
          if (ahead) {
            const gap = (ahead.s - c.s) * c.dir - (LENGTH[ahead.kind] + LENGTH[c.kind]) / 2;
            if (gap < 22) target = Math.min(target, ahead.v * clamp(gap / 22, 0, 1));
          }
          const prev = c.v;
          c.v += clamp(target - c.v, -6 * dt, 2.2 * dt);
          c.brake = c.v < prev - 0.02 ? 1 : Math.max(0, c.brake - dt * 2);
          c.s += c.v * dt * c.dir;
        }
      }
      // recycle
      for (const c of cars) {
        const rel = c.s - sHero;
        if (rel < -BEHIND - 20) {
          if (c.dir < 0) Object.assign(c, makeCar(-1, c.lane, sHero + AHEAD + rng.range(0, 40), heroSpeed));
          else Object.assign(c, makeCar(1, c.lane, sHero + AHEAD + rng.range(0, 60), heroSpeed), { v: heroSpeed * 0.8, want: heroSpeed * rng.range(0.75, 0.95) });
        } else if (rel > AHEAD + 60 && c.dir > 0) {
          Object.assign(c, makeCar(1, c.lane, sHero - BEHIND + rng.range(0, 20), heroSpeed), { want: heroSpeed * rng.range(1.05, 1.2) });
        }
      }
      // keep a little spacing after recycling into a lane
      // ---- write instances
      for (const k in pools) pools[k].mesh.count = 0;
      for (const c of cars) {
        const pool = pools[c.kind];
        const i = pool.mesh.count;
        if (i >= pool.cap) continue;
        place(c.s, laneU(c.lane, c.dir), c.dir, tmp);
        c._x = tmp.x; c._z = tmp.z;
        _q.setFromAxisAngle(_up, tmp.heading);
        _p.set(tmp.x, 0, tmp.z - origin.z);
        _m.compose(_p, _q, _s);
        pool.mesh.setMatrixAt(i, _m);
        pool.paint.setXYZW(i, c.paint[0], c.paint[1], c.paint[2], c.brake);
        pool.mesh.count = i + 1;
      }
      for (const k in pools) {
        pools[k].mesh.instanceMatrix.needsUpdate = true;
        pools[k].paint.needsUpdate = true;
      }
    },
  };
}
