// Renderer and post effects: ambient occlusion (GTAO, by preset), bloom on real light, tone mapping.
// Fog is applied in the materials themselves.
import * as THREE from 'three/webgpu';
import {
  pass, uniform, vec4, float, luminance, smoothstep, mix, min, max, mrt, output, normalView, packNormalToRGB,
  unpackRGBToNormal, sample, vec3,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';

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

/** Device pixels per CSS pixel, trimmed so the frame stays inside the preset's pixel budget. */
export function pixelRatioFor(width, height, quality, scale = 1) {
  const wanted = Math.min(window.devicePixelRatio || 1, quality.maxDpr);
  const budget = Math.sqrt(quality.pixelBudget / Math.max(1, width * height));
  return Math.max(0.5, Math.min(wanted, budget) * scale);
}

export function createPipeline({ renderer, scene, camera, quality }) {
  const pipeline = new THREE.RenderPipeline(renderer);
  const scenePass = pass(scene, camera, { samples: quality.msaa > 1 ? quality.msaa : 0 });
  let aoNode = null;
  if (quality.ao > 0) {
    scenePass.setMRT(mrt({ output, normal: packNormalToRGB(normalView) }));
  }
  const color = scenePass.getTextureNode('output');
  const glow = bloom(color, REST.strength, REST.radius, REST.threshold);   // threshold is linear HDR
  const cap = uniform(NO_CAP);
  glow.highPassFn = ({ input, threshold, smoothWidth }) => {
    const v = luminance(input.rgb);
    const keep = min(float(1), cap.div(max(v, 1e-4)));
    return mix(vec4(0), vec4(input.rgb.mul(keep), input.a), smoothstep(threshold, threshold.add(smoothWidth), v));
  };
  const plain = color.add(glow);
  let withAO = plain;
  const aoStrength = uniform(1);
  if (quality.ao > 0) {
    const normalTex = scenePass.getTextureNode('normal');
    const depthTex = scenePass.getTextureNode('depth');
    const sceneNormal = sample((uv) => unpackRGBToNormal(normalTex.sample(uv)));
    aoNode = ao(depthTex, sceneNormal, camera);
    aoNode.resolutionScale = quality.ao;
    aoNode.radius.value = 1.6;          // metres: kerbs, wall feet, window reveals, under cars
    aoNode.thickness.value = 2.5;
    aoNode.distanceFallOff.value = 1.0;
    aoNode.scale.value = 1.15;
    aoNode.samples.value = quality.ao >= 1 ? 16 : 12;
    // Occlusion darkens the light that falls on things, not the lamps and windows that glow by themselves,
    // so it is laid over the scene before the bloom is added and kept a little short of black.
    const occl = mix(float(1), aoNode.getTextureNode().r, aoStrength.mul(0.85));
    withAO = color.mul(vec4(vec3(occl), 1)).add(glow);
  }
  pipeline.outputNode = withAO;
  let aoOn = quality.ao > 0;
  return {
    pipeline,
    scenePass,
    bloom: glow,
    get aoOn() { return aoOn; },
    /** Auto quality can drop the occlusion at runtime. */
    setAO(on) {
      if (!aoNode || on === aoOn) return;
      aoOn = on;
      pipeline.outputNode = on ? withAO : plain;
      pipeline.needsUpdate = true;
    },
    setGlare() {},
    render: () => pipeline.render(),
  };
}

const REST = { strength: 0.22, radius: 0.55, threshold: 1.2 };
const NO_CAP = 60000;
