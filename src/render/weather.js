// Weather on top of the hour: clear, or rain rolling in with the dusk. Rain thickens the cloud, dims and
// greys the sky, thickens the haze and, as it keeps falling, wets the streets (rain and wet are separate:
// the roads stay wet a while after the shower stops). At night the low overcast glows with city light.
//
// mode: 'auto' (every other evening it rains, starting with the first), 'clear', 'rain'.
import * as THREE from 'three/webgpu';
import { clamp, lerp } from '../core/math.js';

export const WEATHER_ORDER = ['auto', 'clear', 'rain'];
const KEY = 'city-line.weather';
const COLOR_KEYS = [
  'sunColor', 'skyZenith', 'skyMid', 'skyHorizonSun', 'skyHorizonAway', 'skyGlow',
  'fogSun', 'fogAway', 'hemiSky', 'hemiGround', 'cloudLit', 'cloudShade',
];

export function chooseWeather(params) {
  let id = params.get('weather');
  if (!id) { try { id = localStorage.getItem(KEY); } catch { /* blocked */ } }
  return WEATHER_ORDER.includes(id) ? id : 'auto';
}

export function createWeather({ mode = 'auto', atmosphere }) {
  const u = atmosphere.uniforms;
  const out = {};
  for (const k of COLOR_KEYS) out[k] = new THREE.Color();
  const grey = new THREE.Color(), glow = new THREE.Color();
  const state = { mode, rain: 0, wet: 0, day: 0, t: 0 };

  const rainyDay = () => state.day % 2 === 0;
  function target(t) {
    if (state.mode === 'rain') return 1;
    if (state.mode === 'clear') return 0;
    return rainyDay() && t > 0.42 ? 1 : 0;
  }

  return {
    get mode() { return state.mode; },
    get rain() { return state.rain; },
    get wet() { return state.wet; },
    setMode(m) {
      state.mode = m;
      try { localStorage.setItem(KEY, m); } catch { /* ignore */ }
    },
    /** Jump straight to the settled weather for this hour (screenshots, new day). */
    settle(t) { state.rain = target(t); state.wet = state.rain; },
    newDay() { state.day++; },
    update(dt, t) {
      state.t = t;
      const want = target(t);
      // showers build over ~25 s and ease off over ~40 s; the streets wet in ~30 s and dry over minutes
      state.rain = clamp(state.rain + clamp(want - state.rain, -dt / 40, dt / 25), 0, 1);
      const wetWant = state.rain > 0.15 ? 1 : 0;
      state.wet = clamp(state.wet + clamp(wetWant - state.wet, -dt / 240, dt / 30), 0, 1);
      u.rain.value = state.rain;
      u.wet.value = state.wet;
    },
    /** Returns a copy of the hour's parameters with the weather laid over them. */
    apply(p) {
      for (const k in p) if (!COLOR_KEYS.includes(k)) out[k] = p[k];
      const r = state.rain;
      const night = clamp(p.lamps, 0, 1);
      for (const k of COLOR_KEYS) out[k].copy(p[k]);
      if (r <= 0.001) return out;
      const ease = r * r * (3 - 2 * r);
      // the overcast: a grey of about the same brightness as the clear sky's middle, cooler by day, and
      // after dark a low dirty orange-violet glow from the street lights under the cloud
      const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
      const base = lum(p.skyMid) * lerp(0.72, 0.55, night);
      grey.setRGB(base * 0.94, base * 0.98, base * 1.06);
      glow.setRGB(0.05, 0.035, 0.032);
      grey.lerp(glow, night * 0.85);
      for (const k of ['skyZenith', 'skyMid', 'skyHorizonSun', 'skyHorizonAway', 'cloudLit', 'cloudShade', 'fogSun', 'fogAway']) {
        const scale = k === 'skyZenith' ? 0.78 : k === 'cloudShade' ? 0.8 : k.startsWith('fog') ? 0.95 : 1.0;
        out[k].lerp(grey.clone().multiplyScalar(scale), ease * 0.88);
      }
      out.skyGlow.multiplyScalar(1 - 0.85 * ease);
      out.hemiSky.lerp(grey.clone().multiplyScalar(1.4), ease * 0.5);
      out.sunIntensity = p.sunIntensity * (1 - 0.82 * ease);
      out.hemiIntensity = p.hemiIntensity * (1 + 0.15 * ease);
      out.glow = p.glow * (1 - 0.8 * ease);
      out.cloudAmount = lerp(p.cloudAmount, 1.0, ease);
      out.fogDensity = p.fogDensity * (1 + 2.6 * ease);
      out.stars = p.stars * (1 - ease);
      out.exposure = p.exposure * (1 + 0.12 * ease);
      // the street lamps come on early under a dark sky
      out.lamps = Math.max(p.lamps, clamp((p.t - 0.3) * 2.2, 0, 1) * ease * 0.6);
      return out;
    },
  };
}
