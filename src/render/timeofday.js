// Time of day as one continuous track: golden hour → sunset → dusk → blue hour.
// Every value that depends on the hour is keyed here so sun, sky, haze and lamps always agree.
import * as THREE from 'three/webgpu';
import { clamp, lerp, smoothstep } from '../core/math.js';

const COLOR_KEYS = [
  'sunColor', 'skyZenith', 'skyMid', 'skyHorizonSun', 'skyHorizonAway', 'skyGlow',
  'fogSun', 'fogAway', 'hemiSky', 'hemiGround', 'cloudLit', 'cloudShade',
];

// t, then numbers, then sRGB colours. `groundFill` scales how much sky light reaches the ground and the
// crop (they shade themselves): low while the sun is up, so that sunlit and shaded ground stand well apart.
const KEYS = [
  {
    t: 0.0, sunElevation: 11.0, sunIntensity: 5.4, hemiIntensity: 1.0, groundFill: 0.64, fogDensity: 0.00019, valleyDensity: 0.0017,
    exposure: 0.98, lamps: 0.0, cloudAmount: 0.46, glow: 1.0, stars: 0,
    sunColor: 0xffc683, skyZenith: 0x537aa9, skyMid: 0xa8b2bb, skyHorizonSun: 0xf6cd98, skyHorizonAway: 0xe3cbac, skyGlow: 0xffbd72,
    fogSun: 0xe9bd8c, fogAway: 0xc3b1a6, hemiSky: 0xb3bbd2, hemiGround: 0x97744a, cloudLit: 0xffe0b6, cloudShade: 0x93929f,
  },
  {
    t: 0.24, sunElevation: 6.2, sunIntensity: 5.0, hemiIntensity: 0.92, groundFill: 0.68, fogDensity: 0.00021, valleyDensity: 0.0021,
    exposure: 1.02, lamps: 0.0, cloudAmount: 0.48, glow: 1.15, stars: 0,
    sunColor: 0xffac5e, skyZenith: 0x48699c, skyMid: 0x949db2, skyHorizonSun: 0xffbd78, skyHorizonAway: 0xc4aca8, skyGlow: 0xffa653,
    fogSun: 0xea9f68, fogAway: 0xa19dac, hemiSky: 0x93a8d2, hemiGround: 0x7f5b3c, cloudLit: 0xffc08a, cloudShade: 0x7f7890,
  },
  {
    t: 0.46, sunElevation: 1.8, sunIntensity: 2.9, hemiIntensity: 1.12, groundFill: 0.84, fogDensity: 0.00022, valleyDensity: 0.0022,
    exposure: 1.12, lamps: 0.3, cloudAmount: 0.5, glow: 1.25, stars: 0,
    sunColor: 0xff7a34, skyZenith: 0x3d5880, skyMid: 0x8a8b92, skyHorizonSun: 0xff8c44, skyHorizonAway: 0x93809e, skyGlow: 0xff7a30,
    fogSun: 0xd57a52, fogAway: 0x7a7494, hemiSky: 0x978cb4, hemiGround: 0x77492f, cloudLit: 0xff8d58, cloudShade: 0x584f73,
  },
  {
    t: 0.6, sunElevation: -1.2, sunIntensity: 0.62, hemiIntensity: 0.9, groundFill: 1.0, fogDensity: 0.00022, valleyDensity: 0.002,
    exposure: 1.24, lamps: 0.78, cloudAmount: 0.5, glow: 0.9, stars: 0.08,
    sunColor: 0xff6a46, skyZenith: 0x233763, skyMid: 0x51598a, skyHorizonSun: 0xe8784e, skyHorizonAway: 0x5d628c, skyGlow: 0xf2663a,
    fogSun: 0x9c6366, fogAway: 0x51587c, hemiSky: 0x6674ae, hemiGround: 0x332a33, cloudLit: 0xe97a6a, cloudShade: 0x353a5c,
  },
  {
    t: 0.78, sunElevation: -4.2, sunIntensity: 0.3, hemiIntensity: 0.84, groundFill: 1.0, fogDensity: 0.0002, valleyDensity: 0.0017,
    exposure: 1.38, lamps: 1.0, cloudAmount: 0.46, glow: 0.55, stars: 0.4,
    sunColor: 0x8a8fd0, skyZenith: 0x142348, skyMid: 0x2e3d6c, skyHorizonSun: 0x9c6270, skyHorizonAway: 0x34426c, skyGlow: 0xb05a58,
    fogSun: 0x584a66, fogAway: 0x2f3b61, hemiSky: 0x4d609c, hemiGround: 0x1d1c28, cloudLit: 0x84607a, cloudShade: 0x222b4a,
  },
  {
    t: 1.0, sunElevation: -7.5, sunIntensity: 0.26, hemiIntensity: 0.76, groundFill: 1.0, fogDensity: 0.00018, valleyDensity: 0.0014,
    exposure: 1.5, lamps: 1.0, cloudAmount: 0.42, glow: 0.28, stars: 0.85,
    sunColor: 0x7c8cc8, skyZenith: 0x0b1634, skyMid: 0x1c2a54, skyHorizonSun: 0x574a6c, skyHorizonAway: 0x212e55, skyGlow: 0x5c4668,
    fogSun: 0x35344f, fogAway: 0x1f2a4a, hemiSky: 0x394c86, hemiGround: 0x141520, cloudLit: 0x453e60, cloudShade: 0x161d38,
  },
];

const NUMBER_KEYS = Object.keys(KEYS[0]).filter((k) => k !== 't' && !COLOR_KEYS.includes(k));

// Seconds spent crossing each stretch of the day (golden hour lingers).
const PACE = [
  { to: 0.46, seconds: 235 },
  { to: 0.78, seconds: 165 },
  { to: 1.0, seconds: 110 },
];
const HOLD_SECONDS = 70;

export function createTimeOfDay({ start = 0.04, speed = 1 } = {}) {
  const linear = KEYS.map((k) => {
    const out = { ...k };
    for (const name of COLOR_KEYS) out[name] = new THREE.Color(k[name]); // THREE.Color stores linear RGB
    return out;
  });
  const state = { t: start, held: 0, params: {} };
  for (const name of COLOR_KEYS) state.params[name] = new THREE.Color();

  function evaluate(t) {
    const v = clamp(t, 0, 1);
    let i = 0;
    while (i < linear.length - 2 && v > linear[i + 1].t) i++;
    const a = linear[i], b = linear[i + 1];
    const f = smoothstep(0, 1, (v - a.t) / (b.t - a.t));
    const mixF = lerp((v - a.t) / (b.t - a.t), f, 0.35);
    for (const name of NUMBER_KEYS) state.params[name] = lerp(a[name], b[name], mixF);
    for (const name of COLOR_KEYS) state.params[name].copy(a[name]).lerp(b[name], mixF);
    state.params.t = v;
  }
  evaluate(start);

  return {
    params: state.params,
    get t() { return state.t; },
    set(t) { state.t = clamp(t, 0, 1); state.held = 0; evaluate(state.t); },
    speed,
    update(dt) {
      const step = dt * this.speed;
      if (state.t >= 1) { state.held += step; return; }
      const leg = PACE.find((p) => state.t < p.to) || PACE[PACE.length - 1];
      const from = PACE[PACE.indexOf(leg) - 1]?.to ?? 0;
      state.t = Math.min(1, state.t + (step * (leg.to - from)) / leg.seconds);
      evaluate(state.t);
    },
    /** Once night has held for a while the next tunnel (or tunnel cut) rolls the clock back to gold. */
    get wantsNewDay() { return state.t >= 1 && state.held > HOLD_SECONDS; },
    newDay() { state.t = 0.02; state.held = 0; evaluate(state.t); },
  };
}
