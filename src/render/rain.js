// Falling rain: thin streaks in a box that wraps round the camera, placed and moved entirely on the GPU.
// Each streak is a camera-facing quad stretched along its fall (slanted a little by the wind), lit by the
// sky and, after dark, by the warm street light, and faded out near and far so it never pops.
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, vec3, vec4, float, fract, time, cameraPosition, normalize, cross, mix, smoothstep, length, max,
  positionWorld, abs,
} from 'three/tsl';
import { lin } from '../core/math.js';

const BOX = 34;          // metres across the wrapped volume
const HEIGHT = 22;

export function createRain({ scene, atmosphere, count = 12000 }) {
  const u = atmosphere.uniforms;
  // one quad per streak: corner (x: -1|1 across, y: 0|1 along), and a random seed per streak
  const pos = new Float32Array(count * 4 * 3);
  const seed = new Float32Array(count * 4 * 4);
  const corner = new Float32Array(count * 4 * 2);
  const idx = new Uint32Array(count * 6);
  let s = 12345;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < count; i++) {
    const a = rnd(), b = rnd(), c = rnd(), d = rnd();
    for (let k = 0; k < 4; k++) {
      const v = i * 4 + k;
      seed.set([a, b, c, d], v * 4);
      corner.set([k === 0 || k === 3 ? -1 : 1, k < 2 ? 0 : 1], v * 2);
    }
    idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  geo.setAttribute('aCorner', new THREE.BufferAttribute(corner, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const sd = attribute('aSeed', 'vec4');
  const cn = attribute('aCorner', 'vec2');
  const wind = vec3(0.9, 0, 0.35);
  const fall = float(8.5).add(sd.w.mul(2.5));                    // m/s
  m.positionNode = Fn(() => {
    const cam = cameraPosition;
    // wrap each drop into the box centred on the camera
    const base = vec3(sd.x, sd.y, sd.z).mul(vec3(BOX, HEIGHT, BOX));
    const drift = wind.mul(time).add(vec3(0, time.mul(fall).negate(), 0));
    const local = fract(base.add(drift).sub(cam.add(vec3(BOX / 2, HEIGHT * 0.35, BOX / 2))).div(vec3(BOX, HEIGHT, BOX))).sub(0.5).mul(vec3(BOX, HEIGHT, BOX));
    const centre = cam.add(local);
    // a streak as long as a drop falls in ~1/30 s, aligned with its velocity
    const vel = normalize(vec3(wind.x, fall.negate(), wind.z));
    const len = float(0.32).add(sd.w.mul(0.3));
    const toCam = normalize(cam.sub(centre));
    const side = normalize(cross(vel, toCam));
    const width = float(0.0032).add(length(cam.sub(centre)).mul(0.0007));
    return centre.add(vel.mul(cn.y.sub(0.5).mul(len))).add(side.mul(cn.x.mul(width)));
  })();

  const dist = length(positionWorld.sub(cameraPosition));
  const near = smoothstep(1.2, 4.5, dist);
  const far = smoothstep(BOX * 0.5, BOX * 0.3, dist);
  const edge = float(1).sub(abs(cn.x)).mul(0.8).add(0.2);
  const lamps = u.lamps;
  const sky = mix(vec3(...lin(0x9aa3ad)), vec3(...lin(0x5c5a63)), lamps);
  const warm = vec3(...lin(0xffc89a)).mul(lamps).mul(0.9);
  const col = sky.mul(0.32).add(warm);
  const alpha = u.rain.mul(near).mul(far).mul(edge).mul(max(cn.y, 0.15)).mul(0.16);
  m.colorNode = vec4(col, 1);
  m.opacityNode = alpha;

  const mesh = new THREE.Mesh(geo, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 900;
  mesh.name = 'rain';
  mesh.visible = false;
  scene.add(mesh);
  return {
    mesh,
    /** share: the fraction of streaks drawn (fewer from the driver's seat, where the glass carries the rain). */
    update(rain, share = 1) {
      mesh.visible = rain > 0.01;
      mesh.geometry.setDrawRange(0, Math.round(count * share) * 6);
    },
  };
}
