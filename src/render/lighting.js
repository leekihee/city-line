// The one sun (cascaded shadows) and the sky fill. Materials may add `userData.horizonNode`, a 0..1 factor
// that carries the baked long shadows of distant hills; it applies inside and beyond the shadow cascades.
import * as THREE from 'three/webgpu';
import { Fn, vec4 } from 'three/tsl';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { LAYER } from './globals.js';

const MAX_FAR = 650;
const SPLITS = [17, 62, 200, MAX_FAR];

export function createLighting({ scene, camera, renderer, atmosphere, shadowSize = 2048 }) {
  const sun = new THREE.DirectionalLight(0xffffff, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 3200;       // must exceed lightMargin + the depth of the widest cascade
  sun.shadow.bias = -0.000018;
  sun.shadow.normalBias = 0;
  sun.shadow.radius = 1.6;
  scene.add(sun, sun.target);
  sun.shadow.camera.layers.enable(LAYER.NO_REFLECT);

  const csm = new CSMShadowNode(sun, {
    cascades: SPLITS.length,
    maxFar: MAX_FAR,
    mode: 'custom',
    lightMargin: 750,                 // at a low sun a tree casts about ten times its height
    customSplitsCallback: (count, near, far, target) => {
      for (const split of SPLITS) target.push(Math.min(1, split / far));
    },
  });
  csm.fade = true;
  csm._init({ camera, renderer });    // pin the cascades to the one cinematic camera

  sun.shadow.shadowNode = Fn((builder) => {
    const horizon = builder.material.userData?.horizonNode;
    const cascaded = vec4(csm);
    return horizon ? cascaded.mul(vec4(horizon, horizon, horizon, 1)) : cascaded;
  })();

  for (const light of csm.lights) light.shadow.autoUpdate = false;
  // Long low-sun shadows are cast from far off, so the cascades that carry them get a softer edge.
  [1.6, 2.9, 2.4, 2.5].forEach((radius, i) => { csm.lights[i].shadow.radius = radius; });

  const hemi = new THREE.HemisphereLight(0x9db8de, 0x8c6e48, 0.9);
  scene.add(hemi);

  const offset = new THREE.Vector3();
  return {
    sun,
    csm,
    hemi,
    apply(p) {
      offset.copy(atmosphere.uniforms.lightDir.value).multiplyScalar(600);
      sun.position.copy(offset);
      sun.target.position.set(0, 0, 0);
      sun.color.copy(p.sunColor);
      sun.intensity = p.sunIntensity;
      hemi.color.copy(p.hemiSky);
      hemi.groundColor.copy(p.hemiGround);
      hemi.intensity = p.hemiIntensity;
      scene.environmentIntensity = 0.55;
    },
    /** Once per frame, before rendering, so extra cameras (lake mirror) don't redraw the cascades. */
    beforeRender() {
      for (const light of csm.lights) light.shadow.needsUpdate = true;
    },
    cameraChanged() {
      csm.updateFrustums();
    },
  };
}
