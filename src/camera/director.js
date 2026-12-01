// The cameras. Each shot places the lens from the hero car's pose (true world coordinates) every frame;
// the director cuts between them every few seconds. Manual mode: number keys pick, drag looks around.
import * as THREE from 'three/webgpu';
import { Rng } from '../core/rng.js';
import { clamp, lerp, smoothstep } from '../core/math.js';
import { ROAD_HALF, WALK_OUT, LOT_START, laneU } from '../world/config.js';
import { HERO_LANE } from '../vehicles/traffic.js';

export const SHOTS = ['chase', 'drone', 'side', 'street', 'rooftop', 'cockpit', 'front'];
export const SHOT_NAMES = {
  chase: 'Chase', drone: 'Drone', side: 'Tracking', street: 'Kerbside', rooftop: 'Rooftop', cockpit: "Driver's seat", front: 'Leading',
};
const DIRECTOR_POOL = [['chase', 3], ['drone', 3], ['side', 2], ['street', 2], ['rooftop', 2], ['front', 1.5], ['cockpit', 1.2]];

export function createDirector({ camera, world }) {
  const { road } = world;
  const rng = new Rng(4242);
  const pos = new THREE.Vector3();        // true world
  const look = new THREE.Vector3();
  const state = {
    id: 'chase', t: 0, p: {}, director: false, next: 8, cuts: 0, yaw: 0, pitch: 0, fixed: null,
  };
  const listeners = { cut: [] };
  const f = {};
  const q = {};

  /** Point at offset (along, across, up) from the hero, across toward +X. */
  function fromHero(h, along, across, up, out) {
    const ch = Math.cos(h.heading), sh = Math.sin(h.heading);
    out.set(h.x + sh * along + ch * across, up, h.z + ch * along - sh * across);
    return out;
  }

  function begin(id, h, opts = {}) {
    state.id = id;
    state.t = 0;
    state.yaw = 0; state.pitch = 0;
    const r = (a, b) => rng.range(a, b);
    const side = opts.side ?? rng.sign();
    switch (id) {
      case 'chase': state.p = { back: r(8.5, 12), up: r(2.1, 3.4), side: side * r(0.6, 2.6), fov: r(42, 50) }; break;
      case 'drone': state.p = { back: r(26, 60), up: r(34, 80), side: side * r(1, 7), aheadLook: r(60, 140), fov: r(40, 50), drift: r(-0.6, 0.6) }; break;
      case 'side': state.p = { across: r(3.0, 3.8), up: r(0.75, 1.6), lead: r(-1.5, 1.5), fov: r(34, 44) }; break;
      case 'front': state.p = { ahead: r(9, 13), up: r(1.1, 2.0), side: side * r(0.5, 1.8), fov: r(34, 44) }; break;
      case 'cockpit': state.p = { fov: 62 }; break;
      case 'street': {
        // a spot on the kerb ahead; the car runs past it
        // between two street trees (every 9 m) and clear of the lamp posts, a step back from the kerb
        const s = h.s + h.speed * r(3.5, 5.5) + 12;
        // between the kerb and the line of trees, clear of the lamp posts
        let z = Math.floor(road.zOfS(s) / 9) * 9 + 4.5;
        const lampOffset = side > 0 ? 0 : 16;
        const nearLamp = (zz) => Math.abs(((zz - lampOffset) % 32 + 32) % 32 - 16) > 13;
        if (nearLamp(z)) z += 9;
        const u = side * (ROAD_HALF + r(1.05, 1.35));
        const p = road.point(z, u, r(0.9, 1.9));
        state.fixed = new THREE.Vector3(p.x, p.y, p.z);
        state.p = { fov: r(34, 44), s };
        break;
      }
      case 'rooftop': {
        const s = h.s + h.speed * r(8, 14) + 120;
        const z = road.zOfS(s);
        const u = side * r(0, 9);
        const p = road.point(z, u, r(16, 42));
        state.fixed = new THREE.Vector3(p.x, p.y, p.z);
        state.p = { fov: r(30, 40), s };
        break;
      }
    }
    Object.assign(state.p, opts);
    state.cuts++;
    for (const fn of listeners.cut) fn(id);
  }

  function update(h, dt) {
    state.t += dt;
    const p = state.p;
    const t = state.t;
    let fov = p.fov ?? 45;
    switch (state.id) {
      case 'chase': {
        const sway = Math.sin(t * 0.21) * 0.6;
        fromHero(h, -p.back - Math.sin(t * 0.13) * 0.8, p.side + sway, p.up + Math.sin(t * 0.17) * 0.2, pos);
        fromHero(h, 6, 0, 1.0, look);
        break;
      }
      case 'drone': {
        fromHero(h, -p.back + t * p.drift, p.side, p.up, pos);
        fromHero(h, p.aheadLook, 0, 0, look);
        break;
      }
      case 'side': {
        fromHero(h, p.lead + Math.sin(t * 0.3) * 0.6, p.across, p.up, pos);
        fromHero(h, 0.4, 0, 0.75, look);
        break;
      }
      case 'front': {
        fromHero(h, p.ahead, p.side, p.up, pos);
        fromHero(h, 0, 0, 0.9, look);
        break;
      }
      case 'cockpit': {
        fromHero(h, -0.2, 0.38, 1.2, pos);
        fromHero(h, 30, 0.2, 0.4, look);
        break;
      }
      case 'street':
      case 'rooftop': {
        pos.copy(state.fixed);
        fromHero(h, 2, 0, state.id === 'rooftop' ? 0 : 0.8, look);
        // a long lens closes in as the car approaches
        const d = pos.distanceTo(look);
        if (state.id === 'street') fov = clamp(p.fov * (1 + 18 / (d + 8)) * 0.6, 26, 70);
        break;
      }
    }
    camera.fov = fov;
    camera.updateProjectionMatrix();
    return { pos, look };
  }

  function shotDone(h) {
    if (state.id === 'street') return h.s > state.p.s + 30;
    if (state.id === 'rooftop') return h.s > state.p.s + 60;
    return false;
  }

  return {
    get id() { return state.id; },
    get director() { return state.director; },
    get cuts() { return state.cuts; },
    on(name, fn) { listeners[name].push(fn); },
    start(h, id = 'chase', opts) { begin(id, h, opts); },
    select(h, id) { if (SHOTS.includes(id)) begin(id, h); },
    setDirector(h, on) {
      state.director = on;
      state.next = rng.range(6, 10);
      if (on) begin(rng.pick(['drone', 'chase']), h);
    },
    addLook(dx, dy) {
      state.yaw = clamp(state.yaw - dx * 0.003, -2.6, 2.6);
      state.pitch = clamp(state.pitch - dy * 0.003, -1.0, 1.0);
    },
    /** Places the camera (scene coordinates); returns the true-world camera position. */
    frame(h, dt, originZ) {
      if (state.director) {
        state.next -= dt;
        // waiting at a light, the lane beside the car fills up where the tracking camera rides: cut away
        const halted = h.speed < 2.5;
        if (state.next <= 0 || shotDone(h) || (halted && state.id === 'side')) {
          let id = state.id;
          for (let k = 0; k < 8 && (id === state.id || (halted && id === 'side')); k++) {
            let tot = 0; for (const [, w] of DIRECTOR_POOL) tot += w;
            let r = rng.next() * tot;
            for (const [s, w] of DIRECTOR_POOL) { r -= w; if (r <= 0) { id = s; break; } }
          }
          begin(id, h);
          state.next = id === 'street' || id === 'rooftop' ? 12 : rng.range(6, 10);
        }
      } else if (shotDone(h)) {
        begin(state.id, h);
      }
      const { pos: p, look: l } = update(h, dt);
      camera.position.set(p.x, p.y, p.z - originZ);
      camera.lookAt(l.x, l.y, l.z - originZ);
      if (state.yaw || state.pitch) {
        camera.rotateOnWorldAxis(new THREE.Vector3(0, 1, 0), state.yaw);
        camera.rotateX(state.pitch);
      }
      camera.updateMatrixWorld();
      return p;
    },
  };
}
