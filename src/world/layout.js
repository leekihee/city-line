// The order of things along the avenue: districts that follow one another, the blocks within them and the
// cross streets between blocks. Built lazily and deterministically from the seed, so any z can be asked for.
import { Rng, hash32 } from '../core/rng.js';
import { LAYOUT_BEGIN_Z } from './config.js';

// District kinds, with the spread of their lengths and of the blocks inside them.
export const DISTRICT = {
  towers: { name: 'towers', len: [700, 1200], block: [110, 170] },
  apartments: { name: 'apartments', len: [600, 1000], block: [140, 210] },
  shops: { name: 'shops', len: [500, 900], block: [70, 120] },
  river: { name: 'river', len: [560, 560], block: [560, 560] },
  park: { name: 'park', len: [260, 380], block: [260, 380] },
};

// Made-up neighbourhood names for the HUD.
const NAMES = {
  towers: ['Seorin Financial District', 'Hanbit Central', 'Daeil Business Park', 'Mirae Tower Row', 'Saebit Plaza'],
  apartments: ['Haneul Apartments', 'Purun Maeul', 'Sol Hill Residences', 'Byeol Village', 'Noeul Heights'],
  shops: ['Gaon-ro Market Street', 'Dalbit Alley', 'Areum Shopping Street', 'Sarang-gil', 'Nuri Lane'],
  river: ['Grand River Bridge'],
  park: ['Maru Forest Park', 'Bit-gaeul Green'],
};

const SEQUENCE_WEIGHTS = [['towers', 3], ['apartments', 3], ['shops', 3], ['park', 1], ['river', 1.1]];

export function createLayout(seed) {
  const districts = [];
  const streets = [];        // cross street centre z values, ascending
  let cursorZ = LAYOUT_BEGIN_Z;
  let last = 'river';
  let lastRiver = -99;

  function pickKind(rng, index) {
    for (let guard = 0; guard < 20; guard++) {
      let total = 0;
      for (const [, w] of SEQUENCE_WEIGHTS) total += w;
      let r = rng.next() * total;
      let kind = 'towers';
      for (const [k, w] of SEQUENCE_WEIGHTS) { r -= w; if (r <= 0) { kind = k; break; } }
      if (kind === last) continue;
      if (kind === 'river' && index - lastRiver < 4) continue;
      if ((kind === 'park' || kind === 'river') && (last === 'park' || last === 'river')) continue;
      return kind;
    }
    return 'towers';
  }

  function extend() {
    const index = districts.length;
    const rng = new Rng(hash32(seed, index, 77));
    // The opening holds a known district: golden light down a street of towers.
    const kind = index === 0 ? 'shops' : index === 1 ? 'towers' : pickKind(rng, index);
    const spec = DISTRICT[kind];
    const len = Math.round(rng.range(spec.len[0], spec.len[1]));
    const d = {
      index, kind, z0: cursorZ, z1: cursorZ + len,
      name: rng.pick(NAMES[kind]),
      blocks: [],
      height: rng.range(0.75, 1.3),       // how tall this district builds
      palette: rng.int(0, 7),
    };
    // Blocks: a cross street at each block boundary (rivers and parks carry none inside).
    let z = d.z0;
    if (kind === 'river' || kind === 'park') {
      d.blocks.push({ z0: z, z1: d.z1 });
    } else {
      while (z < d.z1 - 40) {
        let bl = rng.range(spec.block[0], spec.block[1]);
        if (d.z1 - (z + bl) < spec.block[0] * 0.6) bl = d.z1 - z;
        d.blocks.push({ z0: z, z1: Math.min(d.z1, z + bl) });
        z += bl;
      }
    }
    // A cross street on the district's leading edge (except into or out of the river).
    if (kind !== 'river' && last !== 'river') streets.push(d.z0);
    if (kind !== 'river' && kind !== 'park') for (const b of d.blocks.slice(1)) streets.push(b.z0);
    if (kind === 'river') lastRiver = index;
    last = kind;
    districts.push(d);
    cursorZ = d.z1;
  }

  function ensure(z) {
    while (cursorZ <= z + 400) extend();
  }

  function districtAt(z) {
    ensure(z);
    let lo = 0, hi = districts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (districts[mid].z0 <= z) lo = mid; else hi = mid - 1;
    }
    return districts[lo];
  }

  function districtsIn(z0, z1) {
    ensure(z1);
    const out = [];
    for (let d = districtAt(z0); d && d.z0 < z1; d = districts[d.index + 1]) {
      out.push(d);
      if (d.index + 1 >= districts.length) ensure(d.z1 + 1);
    }
    return out;
  }

  function streetsIn(z0, z1) {
    ensure(z1);
    return streets.filter((z) => z >= z0 && z < z1);
  }

  /** Nearest cross street ahead of z (for the HUD and the cameras). */
  function nextStreet(z) {
    ensure(z + 800);
    return streets.find((s) => s > z) ?? null;
  }

  /** The first cross street strictly beyond z in direction dir (+1 / -1), or null. */
  function streetBeyond(z, dir) {
    ensure(z + 800);
    let lo = 0, hi = streets.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (streets[m] <= z) lo = m + 1; else hi = m; }
    if (dir > 0) return lo < streets.length ? streets[lo] : null;
    let i = lo - 1;
    while (i >= 0 && streets[i] >= z) i--;
    return i >= 0 ? streets[i] : null;
  }

  /** The river (if any) whose span covers or is near z. */
  function riverNear(z, reach = 0) {
    for (const d of districtsIn(z - reach - 600, z + reach + 1)) {
      if (d.kind === 'river' && z > d.z0 - reach && z < d.z1 + reach) return d;
    }
    return null;
  }

  return { districtAt, districtsIn, streetsIn, nextStreet, streetBeyond, riverNear, ensure };
}
