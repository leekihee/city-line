// Renderer and post effects: ambient occlusion (GTAO) and screen-space reflections (by preset), bloom on
// real light, tone mapping.
// Fog is applied in the materials themselves.
import * as THREE from 'three/webgpu';
import {
  pass, uniform, vec4, float, luminance, smoothstep, mix, min, max, mrt, output, normalView, packNormalToRGB,
  unpackRGBToNormal, sample, vec3, vec2, screenUV, uv, perspectiveDepthToViewZ, rtt,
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
  // The occlusion and the reflection march read the depth many times per pixel, and reading the
  // multisampled scene depth costs them over twice what a plain texture does. They read one plain copy
  // instead, made once a frame at the finer of their two resolutions (32-bit: far depths crowd near 1;
  // both effects already snap to the texel centres of the depth they are given).
  const fxScale = Math.max(quality.ao || 0, quality.ssr || 0);
  const fxDepth = !(useAO || useSSR) ? depthTex : rtt(depthTex.r, null, null, {
    type: THREE.FloatType, format: THREE.RedFormat, depthBuffer: false, resolutionScale: fxScale,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false,
  });

  // Reflections in the wet street and the river: what is on screen, mirrored, blurred by roughness.
  let ssrNode = null;
  const ssrStrength = uniform(0);
  const ssrTexel = uniform(new THREE.Vector2(1e-3, 1e-3));
  const bufferSize = new THREE.Vector2();
  let reflected = null;
  if (useSSR) {
    // strength in the normal's alpha; puddles (strong) are sharp, merely wet asphalt (weak) blurred
    const k = normalTex.a;
    ssrNode = ssr(color, fxDepth, sceneNormal, { metalnessNode: k, roughnessNode: mix(float(0.26), float(0.11), k.mul(1.6).min(1)), camera, binaryRefine: true });
    ssrNode.resolutionScale = quality.ssr;
    ssrNode.quality.value = 0.45;
    ssrNode.maxDistance.value = 45;
    ssrNode.thickness.value = 0.6;
    ssrNode.maxLuminance.value = 40;
    ssrNode.blurQuality = 1;
    // The trace runs at a fraction of the screen, so hit edges come out as blocks. Upsample through a small
    // tent that is longer vertically, the way reflections in a wet street smear: blocks become streaks.
    const ssrTex = ssrNode.getTextureNode();
    const tap = (dx, dy) => ssrTex.sample(screenUV.add(ssrTexel.mul(vec2(dx, dy)))).rgb;
    const soft = tap(0, 0).mul(0.28)
      .add(tap(0.8, 0).add(tap(-0.8, 0)).mul(0.14))
      .add(tap(0, 1.6).add(tap(0, -1.6)).mul(0.14))
      .add(tap(0, 3.2).add(tap(0, -3.2)).mul(0.08));
    reflected = vec4(soft.mul(ssrStrength), 0);
  }
  let aoNode = null;
  if (useAO) {
    aoNode = ao(fxDepth, sceneNormal, camera);
    aoNode.resolutionScale = quality.ao;
    // 1.6 m (kerbs, wall feet, window reveals, under cars) for anything beyond ~13 m, shrinking nearer the
    // eye: a fixed world radius would span half the screen on a car a few metres away, and cost as much
    const near = uniform(camera.near), far = uniform(camera.far);
    const dist = perspectiveDepthToViewZ(depthTex.sample(uv()).r, near, far).negate();
    aoNode.radius = min(float(1.6), dist.mul(0.06)).max(0.04);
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
  let aoOn = useAO, ssrOn = false, aoHeld = false;
  pipeline.outputNode = outputFor(aoOn, ssrOn);
  const apply = () => {
    const node = outputFor(aoOn && !aoHeld, ssrOn);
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
    /** Occlusion is held off from the driver's seat: its 1.6 m radius spans most of the screen on the cabin
     *  half a metre away, which costs a third of the frame and adds nothing to the dark trim. */
    holdAO(on) {
      if (on === aoHeld) return;
      aoHeld = on;
      apply();
    },
    /** Auto quality can drop the occlusion at runtime. */
    setAO(on) {
      if (!aoNode || on === aoOn) return;
      aoOn = on;
      apply();
    },
    render: () => {
      if (ssrOn) {
        renderer.getDrawingBufferSize(bufferSize);
        ssrTexel.value.set(1 / Math.max(1, bufferSize.x * quality.ssr), 1 / Math.max(1, bufferSize.y * quality.ssr));
      }
      pipeline.render();
    },
  };
}

const REST = { strength: 0.22, radius: 0.55, threshold: 1.2 };
const NO_CAP = 60000;
