// Renderer and post effects: ambient occlusion (GTAO) and screen-space reflections (by preset), bloom on
// real light, tone mapping.
// Fog is applied in the materials themselves.
import * as THREE from 'three/webgpu';
import {
  pass, uniform, vec4, float, luminance, smoothstep, mix, min, max, mrt, output, normalView, packNormalToRGB,
  unpackRGBToNormal, sample, vec3,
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
    // normals for the occlusion and the reflections; alpha carries how strongly the surface mirrors,
    // written only by the surfaces that can (wet ground, the river) through their own material.mrtNode
    scenePass.setMRT(mrt({ output, normal: vec4(packNormalToRGB(normalView), 0) }));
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
  const sceneNormal = normalTex ? sample((uv) => unpackRGBToNormal(normalTex.sample(uv).rgb)) : null;

  // Reflections in the wet street and the river: what is on screen, mirrored, blurred by roughness.
  let ssrNode = null;
  const ssrStrength = uniform(0);
  let reflected = null;
  if (useSSR) {
    // strength in the normal's alpha; puddles (strong) are sharp, merely wet asphalt (weak) blurred
    const k = normalTex.a;
    ssrNode = ssr(color, depthTex, sceneNormal, { metalnessNode: k, roughnessNode: mix(float(0.26), float(0.11), k.mul(1.6).min(1)), camera, binaryRefine: true });
    ssrNode.resolutionScale = quality.ssr;
    ssrNode.quality.value = 0.45;
    ssrNode.maxDistance.value = 45;
    ssrNode.thickness.value = 0.6;
    ssrNode.maxLuminance.value = 40;
    ssrNode.blurQuality = 1;
    reflected = vec4(ssrNode.getTextureNode().rgb.mul(ssrStrength), 0);
  }
  let aoNode = null;
  if (useAO) {
    aoNode = ao(depthTex, sceneNormal, camera);
    aoNode.resolutionScale = quality.ao;
    aoNode.radius.value = 1.6;          // metres: kerbs, wall feet, window reveals, under cars
    aoNode.thickness.value = 2.5;
    aoNode.distanceFallOff.value = 1.0;
    aoNode.scale.value = 1.15;
    aoNode.samples.value = quality.ao >= 1 ? 16 : 12;
  }
  // One output graph per combination, so whatever is switched off costs nothing: occlusion darkens the
  // light that falls on things (not the lamps and windows), reflections add on top, bloom last.
  const outputs = new Map();
  function outputFor(aoOn, ssrOn) {
    const key = `${aoOn}${ssrOn}`;
    if (outputs.has(key)) return outputs.get(key);
    let lit = aoOn ? color.mul(vec4(vec3(mix(float(1), aoNode.getTextureNode().r, 0.85)), 1)) : color;
    if (ssrOn) lit = lit.add(reflected);
    const glow = bloom(lit, REST.strength, REST.radius, REST.threshold);     // threshold is linear HDR
    glow.highPassFn = highPass;
    const node = lit.add(glow);
    outputs.set(key, node);
    return node;
  }
  let aoOn = useAO, ssrOn = false;
  pipeline.outputNode = outputFor(aoOn, ssrOn);
  const apply = () => {
    const node = outputFor(aoOn, ssrOn);
    if (pipeline.outputNode !== node) { pipeline.outputNode = node; pipeline.needsUpdate = true; }
  };
  return {
    pipeline,
    scenePass,
    get aoOn() { return aoOn; },
    get ssrOn() { return !!ssrNode; },
    /** Reflections follow how wet the streets are, and are not traced at all when they are dry. */
    setWet(w) {
      ssrStrength.value = w;
      const want = !!ssrNode && w > 0.02;
      if (want !== ssrOn) { ssrOn = want; apply(); }
    },
    /** Auto quality can drop the occlusion at runtime. */
    setAO(on) {
      if (!aoNode || on === aoOn) return;
      aoOn = on;
      apply();
    },
    render: () => pipeline.render(),
  };
}

const REST = { strength: 0.22, radius: 0.55, threshold: 1.2 };
const NO_CAP = 60000;
