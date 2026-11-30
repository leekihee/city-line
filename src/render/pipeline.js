// Renderer and post effects: ambient occlusion (GTAO) and screen-space reflections (by preset), bloom on
// real light, tone mapping.
// Fog is applied in the materials themselves.
import * as THREE from 'three/webgpu';
import {
  pass, uniform, vec4, float, luminance, smoothstep, mix, min, max, mrt, output, normalView, packNormalToRGB,
  unpackRGBToNormal, sample, vec3, vec2,
} from 'three/tsl';
import { ssr } from 'three/addons/tsl/display/SSRNode.js';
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
  const useAO = quality.ao > 0, useSSR = (quality.ssr ?? 0) > 0;
  if (useAO || useSSR) {
    // normals for the occlusion and the reflections; `ssr` is (strength, roughness), written only by
    // the surfaces that can mirror (wet ground, the river) through their own material.mrtNode
    const outputs = { output, normal: packNormalToRGB(normalView) };
    if (useSSR) outputs.ssr = vec2(0, 1);
    scenePass.setMRT(mrt(outputs));
  }
  const color = scenePass.getTextureNode('output');
  const cap = uniform(NO_CAP);
  const highPass = ({ input, threshold, smoothWidth }) => {
    const v = luminance(input.rgb);
    const keep = min(float(1), cap.div(max(v, 1e-4)));
    return mix(vec4(0), vec4(input.rgb.mul(keep), input.a), smoothstep(threshold, threshold.add(smoothWidth), v));
  };
  const depthTex = scenePass.getTextureNode('depth');
  const normalTex = useAO || useSSR ? scenePass.getTextureNode('normal') : null;
  const sceneNormal = normalTex ? sample((uv) => unpackRGBToNormal(normalTex.sample(uv))) : null;

  // Reflections in the wet street and the river: what is on screen, mirrored, blurred by roughness.
  let reflected = vec4(0);
  let ssrNode = null;
  const ssrStrength = uniform(0);
  if (useSSR) {
    const mr = scenePass.getTextureNode('ssr');
    ssrNode = ssr(color, depthTex, sceneNormal, { metalnessNode: mr.r, roughnessNode: mr.g, camera, binaryRefine: true });
    ssrNode.resolutionScale = quality.ssr;
    ssrNode.quality.value = 0.7;
    ssrNode.maxDistance.value = 45;
    ssrNode.thickness.value = 0.6;
    ssrNode.maxLuminance.value = 40;
    reflected = vec4(ssrNode.getTextureNode().rgb.mul(ssrStrength), 0);
  }
  const lit = color.add(reflected);
  const glowPlain = bloom(lit, REST.strength, REST.radius, REST.threshold);   // threshold is linear HDR
  glowPlain.highPassFn = highPass;
  const plain = lit.add(glowPlain);
  let withAO = plain;
  let aoNode = null;
  if (useAO) {
    aoNode = ao(depthTex, sceneNormal, camera);
    aoNode.resolutionScale = quality.ao;
    aoNode.radius.value = 1.6;          // metres: kerbs, wall feet, window reveals, under cars
    aoNode.thickness.value = 2.5;
    aoNode.distanceFallOff.value = 1.0;
    aoNode.scale.value = 1.15;
    aoNode.samples.value = quality.ao >= 1 ? 16 : 12;
    // Occlusion darkens the light that falls on things, not the lamps and windows that glow by themselves,
    // so it is laid over the scene before the bloom is added and kept a little short of black.
    const occl = mix(float(1), aoNode.getTextureNode().r, 0.85);
    withAO = color.mul(vec4(vec3(occl), 1)).add(reflected).add(glowPlain);
  }
  pipeline.outputNode = withAO;
  let aoOn = useAO;
  return {
    pipeline,
    scenePass,
    get aoOn() { return aoOn; },
    get ssrOn() { return !!ssrNode; },
    /** Reflections cost nothing to skip when the streets are dry. */
    setWet(w) { ssrStrength.value = w; },
    /** Auto quality can drop the occlusion at runtime. */
    setAO(on) {
      if (!aoNode || on === aoOn) return;
      aoOn = on;
      pipeline.outputNode = on ? withAO : plain;
      pipeline.needsUpdate = true;
    },
    render: () => pipeline.render(),
  };
}

const REST = { strength: 0.22, radius: 0.55, threshold: 1.2 };
const NO_CAP = 60000;
