// Live mirrors for the driver's seat: one small, wide camera behind the hero looking back renders the
// street into a texture, and each mirror glass shows its own slice of it (the side mirrors the outer
// edges, the rear-view mirror the middle), flipped as a mirror flips. Only drawn in the cockpit view,
// at low resolution and a third of the frame rate, without re-rendering the shadow maps.
import * as THREE from 'three/webgpu';
import { texture, uv, vec2, vec3, float, mix } from 'three/tsl';
import { mirrorPanels } from './carmodel.js';
import { LAYER } from '../render/globals.js';

const W = 640, H = 200;
const HFOV = 92;   // degrees across the whole strip

// slices of the strip in mirror space (u = 0 at the driver's left), and of its height
const SLICE = { 1: [0.0, 0.24, 0.3, 0.72], [-1]: [0.76, 1.0, 0.3, 0.72], 0: [0.34, 0.66, 0.38, 0.64] };

export function createMirrors({ renderer, scene, mrt = null, kind = 'sedan' }) {
  const names = mrt ? Object.keys(mrt.outputNodes) : ['output'];
  const target = new THREE.RenderTarget(W, H, { type: THREE.HalfFloatType, count: names.length, depthBuffer: true });
  names.forEach((n, i) => { target.textures[i].name = n; });
  const image = target.textures[names.indexOf('output')];

  const aspect = W / H;
  const vfov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(HFOV / 2)) / aspect));
  const cam = new THREE.PerspectiveCamera(vfov, aspect, 0.5, 700);
  cam.layers.enable(LAYER.NO_REFLECT);
  // just behind the boot at about eye height; a camera looks down its -Z, which is backwards in the car's frame
  cam.position.set(0, 1.22, -2.6);

  const group = new THREE.Group();
  group.name = 'mirrors';
  group.visible = false;
  group.add(cam);
  for (const p of mirrorPanels(kind)) {
    const [u0, u1, v0, v1] = SLICE[p.side];
    const m = new THREE.MeshBasicNodeMaterial({ fog: false });
    const q = uv();
    // mirror u runs from the driver's left; the camera looks backwards, so its image runs the other way
    const mu = mix(float(u0), float(u1), q.x);
    // (and a render target's rows run top-down)
    const st = vec2(float(1).sub(mu), float(1).sub(mix(float(v0), float(v1), q.y)));
    // a real mirror gives back a little less than it gets, with a faint cool tint
    m.colorNode = texture(image, st).rgb.mul(vec3(0.78, 0.8, 0.82));
    const geo = new THREE.PlaneGeometry(p.w, p.h).rotateY(Math.PI);
    const mesh = new THREE.Mesh(geo, m);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(p.matrix);
    group.add(mesh);
  }

  // lights that cast shadows: their maps are reused from the main view rather than drawn again
  let lights = null;
  let frame = 0;
  return {
    group,
    /** Draws the mirror image (every third frame: 20 Hz is plenty at this size) when the driver's seat is showing. */
    render(active) {
      group.visible = active;
      if (!active || (frame++ % 3)) return;
      if (!lights) { lights = []; scene.traverse((o) => { if (o.isLight && o.castShadow) lights.push(o); }); }
      const saved = lights.map((l) => l.shadow.autoUpdate);
      for (const l of lights) l.shadow.autoUpdate = false;
      const prevTarget = renderer.getRenderTarget(), prevMRT = renderer.getMRT();
      group.visible = false;
      renderer.setRenderTarget(target);
      renderer.setMRT(mrt);
      renderer.render(scene, cam);
      renderer.setMRT(prevMRT);
      renderer.setRenderTarget(prevTarget);
      group.visible = true;
      lights.forEach((l, i) => { l.shadow.autoUpdate = saved[i]; });
    },
  };
}
