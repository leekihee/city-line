// Graphics presets. Chosen by ?q=low|medium|high|ultra|auto, or the HUD menu / Q key (remembered in
// this browser). "auto" starts at high and steps the resolution and the ambient occlusion down if the
// frame rate cannot hold 60.
export const PRESETS = {
  low: {
    label: 'Low', pixelBudget: 1920 * 1080, maxDpr: 1, msaa: 1, ao: 0, shadowSize: 1024,
    ahead: 1300, cityHalf: 280, traffic: 0.55, trees: 0.6, farBand: 4, ssr: 0, rain: 5000, people: 0.4,
  },
  medium: {
    label: 'Medium', pixelBudget: 2560 * 1440, maxDpr: 1.5, msaa: 4, ao: 0, shadowSize: 2048,
    ahead: 1700, cityHalf: 360, traffic: 0.8, trees: 0.85, farBand: 6, ssr: 0, rain: 9000, people: 0.7,
  },
  high: {
    label: 'High', pixelBudget: 2560 * 1440, maxDpr: 2, msaa: 4, ao: 0.5, shadowSize: 4096,
    ahead: 2200, cityHalf: 420, traffic: 1, trees: 1, farBand: 8, ssr: 0.5, rain: 14000, people: 1,
  },
  ultra: {
    // the most this Mac (M4) holds at 60 fps on a 1440p-class frame: occlusion at 70 % resolution
    label: 'Ultra', pixelBudget: 2560 * 1440, maxDpr: 2, msaa: 4, ao: 0.7, shadowSize: 4096,
    ahead: 2600, cityHalf: 460, traffic: 1.2, trees: 1, farBand: 10, ssr: 0.5, rain: 20000, people: 1.3,
  },
};
export const ORDER = ['auto', 'low', 'medium', 'high', 'ultra'];
const KEY = 'city-line.quality';

export function chooseQuality(params) {
  let id = params.get('q');
  if (!id) { try { id = localStorage.getItem(KEY); } catch { /* storage may be blocked */ } }
  if (!ORDER.includes(id)) id = 'auto';
  const preset = { ...PRESETS[id === 'auto' ? 'high' : id], id, auto: id === 'auto' };
  // individual overrides for tuning, e.g. ?q=ultra&ao=0.5&shadowSize=2048
  for (const k of Object.keys(preset)) if (params.has(k) && typeof preset[k] === 'number') preset[k] = Number(params.get(k));
  return preset;
}

export function saveQuality(id) {
  try { localStorage.setItem(KEY, id); } catch { /* ignore */ }
}

/** Reloads the page with another preset (the pipeline and the shadow maps are built for one). */
export function switchQuality(id) {
  saveQuality(id);
  const url = new URL(location.href);
  url.searchParams.set('q', id);
  location.href = url.toString();
}
