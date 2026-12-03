// The hero car and the traffic around it. Traffic keeps to lanes in both directions, follows the car in
// front, stops at red lights, and is recycled from one end of the stretch around the hero to the other, so
// the road never empties. The hero's own lane is kept clear ahead. Near the hero, cross streets carry their
// own traffic over the avenue while it has red.
//
// Every driver follows the same simple law (the intelligent driver model): ease toward a wanted speed,
// keep a gap that grows with speed, and brake for the car in front or for a stop line, which is treated
// as a car standing still.
import * as THREE from 'three/webgpu';
import { buildVehicle, buildInterior, wheelGeometry, vehicleMaterial, interiorMaterial, BODY, WHEEL_STYLE } from './carmodel.js';
import { laneU, LANES, CROSS_HALF, ROAD_HALF } from '../world/config.js';
import { lightAt, signalTime, noteHero } from '../world/signals.js';
import { Rng } from '../core/rng.js';
import { lin, clamp } from '../core/math.js';
import { uniform } from 'three/tsl';
import { createWindscreen } from './windscreen.js';

const KINDS = [['sedan', 5], ['suv', 3], ['hatch', 2], ['taxi', 2], ['van', 1.2], ['truck', 1], ['bus', 0.6]];
const LENGTH = { sedan: 4.75, suv: 4.75, hatch: 4.15, taxi: 4.75, van: 5.15, truck: 5.1, bus: 11.2 };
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

// the driver model: comfortable acceleration and braking, standstill gap, time gap
const ACC = 1.8, DEC = 3, GAP0 = 2.2, HEADWAY = 1.1;
/** Acceleration for speed v wanting v0, with a leader `gap` metres ahead (bumper to bumper) going vl. */
function idm(v, v0, gap = Infinity, vl = 0) {
  const free = 1 - (v / Math.max(v0, 0.1)) ** 4;
  if (gap === Infinity) return ACC * free;
  const want = GAP0 + Math.max(0, v * HEADWAY + (v * (v - vl)) / (2 * Math.sqrt(ACC * DEC)));
  return ACC * (free - (want / Math.max(gap, 0.1)) ** 2);
}
// where a car's front stops: just short of the stop line, which is painted CROSS_HALF + 6 from the junction
const STOP_AT = CROSS_HALF + 6.6;
// and on the cross streets, short of their zebra, which ends ROAD_HALF + 5.5 from the avenue's centre
const CROSS_STOP_U = ROAD_HALF + 6.3;
const CROSS_KINDS = [['sedan', 5], ['suv', 3], ['hatch', 2], ['taxi', 2], ['van', 1.2], ['truck', 0.8]];
const CROSS_LANES = [2.2, 6.0];      // lane centres from a cross street's middle
const CROSS_REACH = 150;             // cross traffic comes from and goes to this far down the side streets

function pick(rng, list) {
  let t = 0;
  for (const [, w] of list) t += w;
  let r = rng.next() * t;
  for (const [v, w] of list) { r -= w; if (r <= 0) return v; }
  return list[0][0];
}

export function createTraffic({ scene, world, origin, atmosphere, density = 1 }) {
  const { road, layout } = world;
  const rng = new Rng(9137);

  // ---- hero
  const heroPaint = uniform(new THREE.Color(...lin(0x8c0f16)));
  const brake = uniform(0);
  // ?heroKind=suv (hatch, taxi, van) drives another body, for looking at the models up close
  const wantKind = new URLSearchParams(location.search).get('heroKind');
  const heroKind = ['sedan', 'hatch', 'suv', 'taxi', 'van', 'truck', 'bus'].includes(wantKind) ? wantKind : 'sedan';
  const ownWheels = heroKind === 'bus' || heroKind === 'truck';      // built with their own wheels
  const heroSpec = ownWheels ? null : BODY[heroKind];
  const heroMat = vehicleMaterial({ atmosphere, instanced: false, brake, paintNode: heroPaint, kind: heroKind });
  const hero = new THREE.Group();
  hero.name = 'hero';
  const heroBody = new THREE.Mesh(buildVehicle(heroKind, { hero: true, wheels: ownWheels }), heroMat);
  heroBody.castShadow = true;
  heroBody.receiveShadow = true;
  hero.add(heroBody);
  const cabin = new THREE.Mesh(buildInterior('sedan'), interiorMaterial({ atmosphere }));
  cabin.visible = false;
  hero.add(cabin);
  const screen = createWindscreen({ atmosphere });
  hero.add(screen.group);
  const wheelGeo = [-1, 1].map((sx) => wheelGeometry(heroSpec?.wheelR ?? 0.5, 0.235, true, true, WHEEL_STYLE[heroKind], [sx]));
  const wheels = [];
  const B = heroSpec ?? { wheelbase: [], track: 0, wheelR: 0.5 };
  for (const z of B.wheelbase) for (const x of [-B.track, B.track]) {
    const w = new THREE.Mesh(wheelGeo[x < 0 ? 0 : 1], heroMat);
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
    const cap = kind === 'bus' ? 16 : 96;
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

  const paintFor = (kind) => (kind === 'bus' ? rng.pick(BUS_PAINTS) : kind === 'taxi' ? rng.pick(TAXI_PAINTS) : kind === 'truck' ? rng.pick(TRUCK_PAINTS) : kind === 'van' ? pick(rng, VAN_PAINTS) : pick(rng, PAINTS));

  /** dir +1 travels with the hero (lanes 0 and 2 only), -1 is oncoming (all lanes). */
  const cars = [];
  function makeCar(dir, lane, s, heroSpeed) {
    let kind = pick(rng, KINDS);
    if (kind === 'bus' && lane !== LANES - 1) kind = 'sedan';
    const paintHex = paintFor(kind);
    const want = dir > 0 ? heroSpeed * rng.range(0.78, 1.12) : rng.range(11, 17);
    return { kind, dir, lane, s, v: want, want: kind === 'bus' || kind === 'truck' ? want * 0.88 : want, paint: lin(paintHex), brake: 0 };
  }

  function lanes() {
    const out = [];
    for (let l = 0; l < LANES; l++) if (l !== HERO_LANE) out.push([1, l]);
    for (let l = 0; l < LANES; l++) out.push([-1, l]);
    return out;
  }

  function reset(sHero, heroSpeed, cruise = heroSpeed) {
    noteHero(road.zOfS(sHero), signalTime.value, cruise);
    heroCruise = cruise;
    cars.length = 0;
    cross.length = 0;
    crossNext.clear();
    for (const [dir, lane] of lanes()) {
      let s = sHero - BEHIND + rng.range(0, 30);
      while (s < sHero + AHEAD) {
        s = freeSpot(dir, lane, s, 1);
        cars.push(settle(makeCar(dir, lane, s, heroSpeed)));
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

  let heroCruise = 15;

  /** Gap from a car's front to the stop line it must stop at, or null when it may go on. `who` remembers a
   *  decision to go through on amber (too close to stop), so a light turning red does not undo it. */
  function stopGap(s, dir, len, v, who) {
    const front = road.zOfS(s) + dir * len / 2;
    const sz = layout.streetBeyond(front + dir * (STOP_AT - 0.5), dir);
    if (sz === null) return null;
    const d = (sz - dir * STOP_AT - front) * dir;
    if (d > 140) return null;
    const light = lightAt(sz, false);
    if (light === 'green' || who.through === sz) return null;
    // on amber, a driver too close to stop in comfort goes on (and is then committed through the red)
    if (light === 'amber' && v > 2 && d < (v * v) / (2 * 4.5)) { who.through = sz; return null; }
    return Math.max(d, 0);
  }

  function drive(c, a, dt) {
    a = clamp(a, -9, ACC * 1.3);
    c.v = Math.max(0, c.v + a * dt);
    c.brake = a < -0.7 || c.v < 0.3 ? 1 : Math.max(0, c.brake - dt * 3);
  }

  /** s, moved on (in direction `away` from the hero) until no car of that lane is within 14 m and it is
   *  clear of a junction and its stop line. */
  function freeSpot(dir, lane, s, away) {
    for (let k = 0; k < 16; k++) {
      let clear = true;
      for (const c of cars) if (c.dir === dir && c.lane === lane && Math.abs(c.s - s) < 14) { clear = false; break; }
      const z = road.zOfS(s);
      const sz = layout.streetBeyond(z - STOP_AT - 8, 1);
      if (sz !== null && Math.abs(z - sz) < STOP_AT + 8) clear = false;
      if (clear) break;
      s += away * 15;
    }
    return s;
  }
  /** A car just put on the road comes no faster than lets it stop for a light ahead. */
  function settle(c) {
    c.through = null;
    const g = stopGap(c.s, c.dir, LENGTH[c.kind], c.v, c);
    if (g !== null) c.v = Math.min(c.v, Math.sqrt(2 * DEC * Math.max(0, g - 2)));
    return c;
  }

  // ---- cross streets: cars come down the side street, wait at its stop line while the avenue has green,
  // cross on theirs and go on down the far side. Only for the junctions around the hero.
  const cross = [];
  const crossNext = new Map();       // next arrival time per junction, direction and lane
  function crossCar(sz, dirU, lane, p) {
    const kind = pick(rng, CROSS_KINDS);
    const want = rng.range(9, 13.5) * (kind === 'truck' ? 0.85 : 1);
    return { sz, dirU, lane, p, v: want, want, kind, paint: lin(paintFor(kind)), brake: 0, through: null };
  }
  function updateCross(dt, sHero) {
    const zHero = road.zOfS(sHero);
    const near = layout.streetsIn(zHero - 140, zHero + 460);
    const live = new Set(near);
    for (let i = cross.length - 1; i >= 0; i--) {
      if (!live.has(cross[i].sz) || cross[i].p > CROSS_REACH) cross.splice(i, 1);
    }
    for (const [key, e] of crossNext) if (!live.has(e.sz)) crossNext.delete(key);
    const t = signalTime.value;
    for (const sz of near) {
      for (const dirU of [1, -1]) {
        for (let lane = 0; lane < CROSS_LANES.length; lane++) {
          const key = Math.round(sz * 8) * 4 + (dirU > 0 ? 2 : 0) + lane;
          let next = crossNext.get(key)?.next;
          if (next === undefined) {
            // a junction coming into range starts with some traffic already on its side streets
            for (let p = -CROSS_REACH + rng.range(0, 30); p < CROSS_REACH; p += rng.range(25, 70) / density) {
              if (Math.abs(p) < CROSS_STOP_U + 30) continue;
              cross.push(crossCar(sz, dirU, lane, p));
            }
            next = t + rng.range(0, 8);
          }
          if (t >= next) {
            const blocked = cross.some((c) => c.sz === sz && c.dirU === dirU && c.lane === lane && c.p < -CROSS_REACH + 14);
            if (!blocked) cross.push(crossCar(sz, dirU, lane, -CROSS_REACH));
            next = t + rng.range(lane === 0 ? 5 : 8, lane === 0 ? 13 : 20) / density;
          }
          crossNext.set(key, { sz, next });
        }
      }
    }
    // drive each lane, rear first
    const groups = new Map();
    for (const c of cross) {
      const key = `${c.sz}|${c.dirU}|${c.lane}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(c);
    }
    for (const list of groups.values()) {
      list.sort((a, b) => a.p - b.p);
      for (let i = 0; i < list.length; i++) {
        const c = list[i], ahead = list[i + 1];
        let a = idm(c.v, c.want);
        if (ahead) a = Math.min(a, idm(c.v, c.want, ahead.p - c.p - (LENGTH[ahead.kind] + LENGTH[c.kind]) / 2, ahead.v));
        const d = -CROSS_STOP_U - (c.p + LENGTH[c.kind] / 2);
        if (d > -0.5 && d < 140) {
          const light = lightAt(c.sz, true);
          if (light !== 'green' && c.through !== c.sz) {
            if (light === 'amber' && c.v > 2 && d < (c.v * c.v) / (2 * 4.5)) c.through = c.sz;
            else a = Math.min(a, idm(c.v, c.want, Math.max(d, 0), 0));
          }
        }
        drive(c, a, dt);
        c.p += c.v * dt;
      }
    }
  }

  const tmp = {};
  return {
    hero,
    heroState,
    beam,
    reset,
    /** For tests: the cars on the avenue and on the cross streets. */
    debug: () => ({ cars, cross }),
    setCabin(on) { cabin.visible = on; heroState.cabin = on; },
    setPaint(hex) { heroPaint.value.setRGB(...lin(hex)); },
    /** The hero's speed after dt: easing toward the cruise the driver set, stopping at red lights. */
    driveHero(dt, sHero, v, cruise) {
      let a = idm(v, cruise);
      const stop = stopGap(sHero, 1, LENGTH[heroKind], v, heroState);
      if (stop !== null) a = Math.min(a, idm(v, cruise, stop, 0));
      a = clamp(a, -8, 2.6);
      if (dt > 0) {
        heroState.accel = a;
        brake.value = a < -0.7 || v < 0.3 ? 1 : Math.max(0, brake.value - dt * 3);
      }
      return Math.max(0, v + a * dt);
    },
    /** Cars near a true-world point (for the passing-whoosh sound). */
    nearest(x, z) {
      let best = 1e9, speed = 0;
      for (const c of cross) {
        const d = Math.hypot(c._x - x, c._z - z);
        if (d < best) { best = d; speed = c.v; }
      }
      for (const c of cars) {
        const d = Math.hypot(c._x - x, c._z - z);
        if (d < best) { best = d; speed = c.v; }
      }
      return { distance: best, speed };
    },
    update(dt, sHero, heroSpeed, time, cruise = heroSpeed) {
      heroCruise = cruise;
      noteHero(road.zOfS(sHero), signalTime.value, cruise);
      // ---- hero pose
      const u = laneU(HERO_LANE, 1);
      place(sHero, u, 1, tmp);
      heroState.s = sHero; heroState.speed = heroSpeed; heroState.x = tmp.x; heroState.z = tmp.z; heroState.heading = tmp.heading;
      const bob = Math.sin(time * 9.1) * 0.004 * Math.min(1, heroSpeed / 10) + Math.sin(time * 2.3) * 0.003;
      hero.position.set(tmp.x, bob, tmp.z - origin.z);
      hero.rotation.set(-heroState.accel * 0.004 || 0, tmp.heading, 0, 'YXZ');
      spin += (heroSpeed * dt) / B.wheelR;
      for (const w of wheels) w.rotation.x = spin;
      beam.intensity = atmosphere.uniforms.lamps.value * 160;
      screen.update(dt, atmosphere.uniforms.rain.value, !!heroState.cabin);

      // ---- traffic on the avenue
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
          let target = c.dir > 0 ? Math.min(c.want, Math.max(heroCruise, 4) * 1.25 + 2) : c.want;
          // keep the lane beside the hero (where the tracking camera rides) clear around the hero
          if (c.dir > 0 && c.lane === 0) {
            const rel = c.s - sHero;
            if (rel < -9 && rel > -40) target = Math.min(target, heroSpeed * 0.97);
            if (rel > 9 && rel < 40) target = Math.max(target, heroSpeed * 1.03);
            // (one found beside it drops back: moved ahead it could land in a junction against the light)
            if (Math.abs(rel) <= 9 && heroSpeed > 3) { c.s = sHero - 9.5; c.v = Math.min(c.v, heroSpeed); }
          }
          let a = idm(c.v, target);
          if (ahead) {
            const gap = (ahead.s - c.s) * c.dir - (LENGTH[ahead.kind] + LENGTH[c.kind]) / 2;
            a = Math.min(a, idm(c.v, target, gap, ahead.v));
          }
          const stop = stopGap(c.s, c.dir, LENGTH[c.kind], c.v, c);
          if (stop !== null) a = Math.min(a, idm(c.v, target, stop, 0));
          drive(c, a, dt);
          c.s += c.v * dt * c.dir;
        }
      }
      // recycle, into a free spot of the lane
      for (const c of cars) {
        const rel = c.s - sHero;
        if (rel < -BEHIND - 20) {
          if (c.dir < 0) settle(Object.assign(c, makeCar(-1, c.lane, freeSpot(-1, c.lane, sHero + AHEAD + rng.range(0, 40), 1), heroSpeed)));
          else settle(Object.assign(c, makeCar(1, c.lane, freeSpot(1, c.lane, sHero + AHEAD + rng.range(0, 60), 1), heroSpeed), { v: heroCruise * 0.8, want: heroCruise * rng.range(0.75, 0.95) }));
        } else if (rel > AHEAD + 60 && c.dir > 0) {
          settle(Object.assign(c, makeCar(1, c.lane, freeSpot(1, c.lane, sHero - BEHIND + rng.range(0, 20), -1), heroSpeed), { want: heroCruise * rng.range(1.05, 1.2) }));
        }
      }
      updateCross(dt, sHero);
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
      for (const c of cross) {
        const pool = pools[c.kind];
        const i = pool.mesh.count;
        if (i >= pool.cap) continue;
        const z = c.sz + c.dirU * CROSS_LANES[c.lane];
        road.frameZ(z, frame);
        road.point(z, c.p * c.dirU, 0, pt);
        c._x = pt.x; c._z = pt.z;
        _q.setFromAxisAngle(_up, frame.heading + c.dirU * Math.PI / 2);
        _p.set(pt.x, 0, pt.z - origin.z);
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
