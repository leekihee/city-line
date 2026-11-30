// Renderer and the only three post effects allowed here: bloom on real light, fog, tone mapping.
import * as THREE from 'three/webgpu';
import { pass, uniform, vec4, float, luminance, smoothstep, mix, min, max } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';

// Above this many pixels the ratio is trimmed (never below 1) to hold 60 fps on an RTX 4060.
const PIXEL_BUDGET = 2560 * 1440;

export async function createRenderer({ trackTimestamp = false } = {}) {
  const renderer = new THREE.WebGPURenderer({ antialias: false, powerPreference: 'high-performance', trackTimestamp });
  await renderer.init();
  if (renderer.backend.isWebGPUBackend !== true) {
    renderer.dispose();
    throw new Error('WebGPU is not available: three.js fell back to WebGL2.');
  }
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  return renderer;
}

export function pixelRatioFor(width, height) {
  const wanted = Math.min(window.devicePixelRatio || 1, 2);
  const budget = Math.sqrt(PIXEL_BUDGET / Math.max(1, width * height));
  return Math.max(1, Math.min(wanted, budget));
}

export function createPipeline({ renderer, scene, camera }) {
  const pipeline = new THREE.RenderPipeline(renderer);
  const scenePass = pass(scene, camera, { samples: 4 });
  const color = scenePass.getTextureNode('output');
  const glow = bloom(color, REST.strength, REST.radius, REST.threshold);   // threshold is linear HDR
  // The most any one pixel may give to the bloom. Out of reach in everyday use; held low while the eye is
  // wide open, so that the veiling glare comes from the great area of daylight in a tunnel mouth and not
  // from the few white-hot pixels of a fire door. Set before the first compile.
  const cap = uniform(NO_CAP);
  glow.highPassFn = ({ input, threshold, smoothWidth }) => {
    const v = luminance(input.rgb);
    const keep = min(float(1), cap.div(max(v, 1e-4)));
    return mix(vec4(0), vec4(input.rgb.mul(keep), input.a), smoothstep(threshold, threshold.add(smoothWidth), v));
  };
  pipeline.outputNode = color.add(glow);
  return {
    pipeline,
    scenePass,
    bloom: glow,
    /**
     * An eye wide open in the dark of a tunnel: the daylight beyond the mouth is then a real, overwhelming
     * light source, so it spills over the arch and lifts the blacks around it. `open` 0..1 follows that eye;
     * `dazzle` 0..1 is a shot's own glare, as sunlit steam and bright metal burst into view and bloom.
     * Both 0 restores the everyday bloom. Uniforms only.
     */
    setGlare(open, dazzle = 0) {
      glow.strength.value = REST.strength + open * 0.16 + dazzle * 0.4;
      glow.radius.value = REST.radius + open * 0.32 + dazzle * 0.38;
      glow.threshold.value = REST.threshold - open * 0.86 - dazzle * (1 - open) * 0.68;
      glow.smoothWidth.value = 0.01 + open * 0.3 + dazzle * 0.25;
      // (and while a shot dazzles, no lone hot pixel may blossom into a lamp)
      cap.value = open > 0.02 ? 1.05 + (1 - open) * 7 : dazzle > 0.02 ? 6 : NO_CAP;
    },
    render: () => pipeline.render(),
  };
}

const REST = { strength: 0.2, radius: 0.55, threshold: 1.35 };
const NO_CAP = 60000;
