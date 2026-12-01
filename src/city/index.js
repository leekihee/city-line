// Keeps the city built around the camera: chunks ahead are generated a few per frame, chunks far behind
// are dropped. Also the endless far ground and the river water, which are not chunk-owned.
import * as THREE from 'three/webgpu';
import { createCityMaterials } from './materials.js';
import { createSignAtlas, createBrandAtlas } from './signs.js';
import { createGenerator } from './generate.js';
import { CHUNK_LEN, FAR_HALF_W, RIVER_WATER_Y } from '../world/config.js';

const BEHIND = 420;

const KEEP = 260;
const frame = {};

export function createCity({ scene, origin, world, atmosphere, textures, quality }) {
  const AHEAD = quality.ahead;
  const mats = createCityMaterials({ atmosphere, textures, ssr: (quality.ssr ?? 0) > 0 });
  const signMat = mats.makeSigns(createSignAtlas());
  const brandMat = mats.makeSigns(createBrandAtlas(), { cutout: true });
  const gen = createGenerator(world, quality);
  const chunks = new Map();         // index -> Group
  let focus = [0];

  // ---- far ground: one big plane that steps along under the camera
  const farGround = new THREE.Mesh(new THREE.PlaneGeometry(FAR_HALF_W * 4, FAR_HALF_W * 4).rotateX(-Math.PI / 2), mats.farGround);
  farGround.position.y = -0.06;
  farGround.receiveShadow = true;
  farGround.name = 'far-ground';
  scene.add(farGround);

  // ---- rivers: water and the stone embankments, one set per river district in range
  const rivers = new Map();
  function riverMeshes(d) {
    const group = new THREE.Group();
    group.name = `river-${d.index}`;
    const len = d.z1 - d.z0;
    const zc = (d.z0 + d.z1) / 2;
    const xc = world.road.X(zc);
    const water = new THREE.Mesh(new THREE.PlaneGeometry(FAR_HALF_W * 2.4, len - 40).rotateX(-Math.PI / 2), mats.water);
    water.position.set(xc, RIVER_WATER_Y + 0.6, 0);
    water.receiveShadow = true;
    group.add(water);
    const wallMat = new THREE.MeshStandardNodeMaterial({ color: 0x8d877c, roughness: 0.95 });
    for (const s of [-1, 1]) {
      // sloped stone bank from the street down to the water
      const bank = new THREE.Mesh(new THREE.PlaneGeometry(FAR_HALF_W * 2.4, 22), wallMat);
      bank.rotation.x = -Math.PI / 2 - s * Math.atan2(-RIVER_WATER_Y, 20);
      bank.position.set(xc, RIVER_WATER_Y / 2 + 0.3, s * (len / 2 - 10));
      bank.receiveShadow = true;
      group.add(bank);
      // a riverside path with a low wall along the top
      const kerb = new THREE.Mesh(new THREE.BoxGeometry(FAR_HALF_W * 2.4, 1.0, 1.0), wallMat);
      kerb.position.set(xc, 0.5, s * (len / 2 - 0.5));
      kerb.castShadow = true;
      group.add(kerb);
    }
    origin.anchor(group, zc);
    scene.add(group);
    return group;
  }

  function syncRivers() {
    const want = new Set();
    for (const z of focus) {
      for (const d of world.layout.districtsIn(z - BEHIND - 600, z + AHEAD + 600)) {
        if (d.kind !== 'river') continue;
        want.add(d.index);
        if (!rivers.has(d.index)) rivers.set(d.index, { d, group: riverMeshes(d) });
      }
    }
    for (const [i, r] of rivers) {
      if (want.has(i)) continue;
      scene.remove(r.group);
      origin.release(r.group);
      r.group.traverse((o) => o.geometry?.dispose());
      rivers.delete(i);
    }
  }

  function chunkRange(z, behind, ahead) {
    return [Math.floor((z - behind) / CHUNK_LEN), Math.floor((z + ahead) / CHUNK_LEN)];
  }

  function buildChunk(index) {
    const data = gen.generate(index);
    const group = new THREE.Group();
    group.name = `chunk-${index}`;
    const add = (geo, mat, cast, receive = true) => {
      if (!geo) return;
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = cast;
      m.receiveShadow = receive;
      m.matrixAutoUpdate = false;
      group.add(m);
    };
    add(data.ground, mats.ground, false);
    add(data.buildings, mats.building, true);
    add(data.props, mats.props, true);
    add(data.leaves, mats.leaves, true);
    add(data.signs, signMat, false);
    add(data.brands, brandMat, true);
    origin.anchor(group, data.z0);
    scene.add(group);
    chunks.set(index, group);
  }

  function dropChunk(index) {
    const group = chunks.get(index);
    scene.remove(group);
    origin.release(group);
    group.traverse((o) => o.geometry?.dispose());
    chunks.delete(index);
  }

  function wanted() {
    const out = new Map();
    focus.forEach((z, fi) => {
      const [a, b] = chunkRange(z, BEHIND, AHEAD);
      for (let i = a; i <= b; i++) {
        const delta = (i + 0.5) * CHUNK_LEN - z;
        const pr = (delta >= 0 ? delta : -delta * 2) + fi * 200;
        if (!out.has(i) || out.get(i) > pr) out.set(i, pr);
      }
    });
    return out;
  }

  return {
    materials: mats,
    setFocus(...zs) { focus = zs; syncRivers(); },
    /** Builds up to `budget` missing chunks, nearest first, and drops the ones left far behind. */
    update(budget = 1) {
      const want = wanted();
      const missing = [...want].filter(([i]) => !chunks.has(i)).sort((a, b) => a[1] - b[1]);
      for (let k = 0; k < Math.min(budget, missing.length); k++) buildChunk(missing[k][0]);
      for (const index of [...chunks.keys()]) {
        if (want.has(index)) continue;
        const zc = (index + 0.5) * CHUNK_LEN;
        if (focus.some((f) => zc > f - BEHIND - KEEP && zc < f + AHEAD + KEEP)) continue;
        dropChunk(index);
      }
      return missing.length;
    },
    isReady(z, behind = 300, ahead = 1200) {
      const [a, b] = chunkRange(z, behind, ahead);
      for (let i = a; i <= b; i++) if (!chunks.has(i)) return false;
      return true;
    },
    /** Once per frame: the far ground follows the camera; the river band opens it over the water. */
    follow(cameraTrue) {
      const f = world.road.frameZ(cameraTrue.z, frame);
      mats.roadDir.value.set(f.tx, f.tz);
      farGround.position.x = Math.round(cameraTrue.x / 64) * 64;
      farGround.position.z = Math.round(cameraTrue.z / 64) * 64 - origin.z;
      const d = world.layout.riverNear(cameraTrue.z, 2600);
      if (d) mats.river.band.value.set(d.z0 + 0.5 - origin.z, d.z1 - 0.5 - origin.z);
      else mats.river.band.value.set(1e9, 1e9);
    },
    get chunkCount() { return chunks.size; },
  };
}
