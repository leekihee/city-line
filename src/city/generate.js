// Builds one stretch (chunk) of the city: the avenue and its paint, pavements, cross streets, lots, the
// buildings on every block both sides out to the edge of the streamed city, a far skyline band, shop
// signs, street trees, lamps, signals, and over a river the bridge. Pure geometry; materials come in.
import * as THREE from 'three/webgpu';
import { Rng, hash32, hashFloat } from '../core/rng.js';
import { lin } from '../core/math.js';
import { GeoBuilder } from './builder.js';
import { STYLE, GROUND, GLOW } from './materials.js';
import { offsetFor } from '../world/signals.js';
import { signUV, ATLAS, numberUV, brandUV, COMPANY_COUNT, APT_BRAND_COUNT, BRAND } from './signs.js';
import {
  CHUNK_LEN, ROAD_HALF, KERB_H, WALK_OUT, LOT_START, CITY_HALF_W, FAR_HALF_W, LAMP_SPACING, LAMP_U,
  TREE_SPACING, TREE_U, CROSS_HALF, RIVER_WATER_Y,
} from '../world/config.js';

const PALETTE = {
  glass: [0x3b434b, 0x535c63, 0x8a8d8c, 0x2f3a42, 0x6d6658],
  office: [0xc9c4ba, 0x9aa0a6, 0xd8d3c8, 0x707579, 0xb7ab96, 0xe2ddd2],
  apartment: [0xe9e5dc, 0xdedad0, 0xf2eee5, 0xd9d2c3, 0xe4dccf, 0xcfd3d6, 0xe6d6c4, 0xd3dbe0, 0xeadfcf, 0xc9c2b6],
  shop: [0xb59a7c, 0xc8bfb0, 0x8f8a84, 0xd5cfc4, 0xa77b5d, 0x6e6a66, 0xc4b49a, 0x9c8f80],
  plain: [0x9d988f, 0xb0aaa0, 0x857f78, 0xc2bdb4, 0x8e8a86],
  brick: [0x8a4a36, 0x7b3f2e, 0x9a5a42, 0x6e4a3c, 0xa8765a, 0x8c5f4a],
  panel: [0x2f3236, 0xe6e3dc, 0x8c5a3c, 0x55606a, 0xc9c2b4, 0x3e4a42],
  ribbon: [0xd8dadb, 0x9aa1a8, 0x3a4148, 0xe9e6df, 0x6b7680],
};
// the palette that belongs to each facade style (others use the row's palette)
const STYLE_PALETTE = { 5: PALETTE.ribbon, 6: PALETTE.brick, 7: PALETTE.panel };

// footprints in the building's frame: a along the avenue, b across it, listed round the outline
const rect = (hw, hd) => [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
const chamfer = (hw, hd, c) => [[-hw + c, -hd], [hw - c, -hd], [hw, -hd + c], [hw, hd - c], [hw - c, hd], [-hw + c, hd], [-hw, hd - c], [-hw, -hd + c]];
const ellipse = (hw, hd, n = 28) => Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return [Math.cos(a) * hw, Math.sin(a) * hd]; });
function roundRect(hw, hd, r, k = 4) {
  const out = [];
  const corners = [[hw - r, hd - r, 0], [-hw + r, hd - r, 1], [-hw + r, -hd + r, 2], [hw - r, -hd + r, 3]];
  for (const [cx, cy, q] of corners) for (let i = 0; i <= k; i++) {
    const a = (q + i / k) * Math.PI / 2;
    out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return out;
}
const LEAF = [[0xe5b43a, 6], [0xd99f2b, 3], [0xc9b848, 2], [0xb7652f, 2], [0x8f8a3a, 1]];

const pickWeighted = (rng, list) => {
  let total = 0;
  for (const [, w] of list) total += w;
  let r = rng.next() * total;
  for (const [v, w] of list) { r -= w; if (r <= 0) return v; }
  return list[0][0];
};

export function createGenerator(world, opts = {}) {
  const CITY_HALF = opts.cityHalf ?? CITY_HALF_W;
  const TREE_SHARE = opts.trees ?? 1;
  const FAR_COUNT = opts.farBand ?? 7;
  const { layout, road } = world;
  const blockCache = new Map();

  const P = (z, u, y = 0) => { const p = road.point(z, u, y); return [p.x, p.y, p.z]; };
  const T = (z) => { const f = road.frameZ(z); return [f.tx, f.tz]; };

  /** Signed distance from z to the nearest cross street (positive past it). */
  function streetDistance(z, streets) {
    let best = 1e9;
    for (const s of streets) if (Math.abs(z - s) < Math.abs(best)) best = z - s;
    return best;
  }

  // ------------------------------------------------------------------ what stands on a block
  function blockBuildings(d, bi, side) {
    const key = `${d.index}:${bi}:${side}`;
    let list = blockCache.get(key);
    if (list) return list;
    list = [];
    blockCache.set(key, list);
    if (blockCache.size > 600) blockCache.delete(blockCache.keys().next().value);
    if (d.kind === 'river') return list;
    const b = d.blocks[bi];
    const rng = new Rng(hash32(world.seed, Math.round(b.z0), side + 9));
    const near = layout.streetsIn(b.z0 - 1, b.z1 + 1);
    const has0 = near.some((z) => Math.abs(z - b.z0) < 0.5);
    const has1 = near.some((z) => Math.abs(z - b.z1) < 0.5);
    const zs = b.z0 + (has0 ? CROSS_HALF + 4 : 2);
    const ze = b.z1 - (has1 ? CROSS_HALF + 4 : 2);
    if (ze - zs < 10) return list;

    let uStart = LOT_START + rng.range(0, 2.5);
    let row = 0;
    while (uStart < CITY_HALF - 10) {
      const s = rowSpec(d, row, uStart, rng);
      if (s.skip) { uStart += s.skip; row++; continue; }
      let z = zs + rng.range(0, s.lead ?? 1);
      while (z < ze - 8) {
        let w = rng.range(s.w[0], s.w[1]);
        if (ze - (z + w) < s.w[0] * 0.5) w = ze - z - 0.5;
        if (w < 7) break;
        const depth = rng.range(s.d[0], s.d[1]);
        const floors = Math.max(1, Math.round(rng.range(s.floors[0], s.floors[1])));
        const style = typeof s.style === 'function' ? s.style(rng) : s.style;
        const palette = STYLE_PALETTE[style] ?? s.palette;
        const bld = {
          zc: z + w / 2, u: side * (uStart + depth / 2), side, hw: w / 2, hd: depth / 2,
          h: floors * s.floorH, floorH: s.floorH, bayW: rng.range(s.bay[0], s.bay[1]), style,
          color: rng.pick(palette), seed: rng.next(), lit: rng.range(0.3, 0.72),
          front: row === 0, signs: !!s.signs, podium: s.podium && rng.chance(0.7),
          roofBits: rng.chance(0.65),
        };
        list.push(bld);
        z += w + rng.range(s.gap[0], s.gap[1]);
      }
      uStart += s.depthRow ?? s.d[1];
      uStart += rng.range(s.alley[0], s.alley[1]);
      row++;
    }
    return list;
  }

  function rowSpec(d, row, uStart, rng) {
    const H = d.height;
    switch (d.kind) {
      case 'shops':
        if (row === 0) return { w: [8, 17], gap: [0, 0.4], d: [13, 19], floors: [3, 7], floorH: 3.5, bay: [2.6, 4.2], style: (r) => (r.chance(0.3) ? STYLE.BRICK : STYLE.SHOP), palette: PALETTE.shop, alley: [5, 8], signs: true };
        return {
          w: [14, 30], gap: [2, 7], d: [15, 24], floors: [4, 13 * H], floorH: 3.3, bay: [2.4, 3.8],
          style: (r) => pickWeighted(r, [[STYLE.SHOP, 1], [STYLE.PLAIN, 1.5], [STYLE.BRICK, 2.5], [STYLE.APARTMENT, 0.7], [STYLE.OFFICE, 1], [STYLE.PANEL, 1], [STYLE.RIBBON, 0.6]]), palette: PALETTE.shop.concat(PALETTE.plain), alley: [6, 11],
        };
      case 'towers':
        if (row === 0) return {
          w: [30, 52], gap: [9, 22], d: [26, 38], floors: [16 * H, 50 * H], floorH: 4, bay: [1.6, 2.8], lead: 6,
          style: (r) => pickWeighted(r, [[STYLE.GLASS, 4], [STYLE.OFFICE, 2.5], [STYLE.RIBBON, 2], [STYLE.PANEL, 1.5]]), palette: PALETTE.glass.concat(PALETTE.office), alley: [12, 20], podium: true,
        };
        return {
          w: [24, 48], gap: [10, 26], d: [24, 36], floors: [10 * H, 40 * H], floorH: 4, bay: [1.6, 3], lead: 10,
          style: (r) => pickWeighted(r, [[STYLE.GLASS, 2], [STYLE.OFFICE, 2], [STYLE.PLAIN, 1], [STYLE.RIBBON, 1.5], [STYLE.PANEL, 1.5]]), palette: PALETTE.glass.concat(PALETTE.office), alley: [12, 22],
        };
      case 'apartments':
        if (row === 0) return { w: [22, 40], gap: [5, 10], d: [13, 16], floors: [2, 3], floorH: 3.8, bay: [3, 4.5], style: STYLE.SHOP, palette: PALETTE.shop, alley: [14, 20], signs: true };
        return { w: [48, 78], gap: [12, 20], d: [12, 14], floors: [14 * H, 27 * H], floorH: 2.8, bay: [2.9, 3.4], lead: 6, style: STYLE.APARTMENT, palette: PALETTE.apartment, alley: [26, 38] };
      case 'park':
        if (uStart < 170) return { skip: 170 - uStart };
        return { w: [48, 72], gap: [14, 22], d: [12, 14], floors: [15, 25], floorH: 2.8, bay: [2.9, 3.4], style: STYLE.APARTMENT, palette: PALETTE.apartment, alley: [28, 36] };
      default:
        return { skip: 1000 };
    }
  }

  // ------------------------------------------------------------------ one chunk
  function generate(index) {
    const z0 = index * CHUNK_LEN, z1 = z0 + CHUNK_LEN;
    const streets = layout.streetsIn(z0 - 400, z1 + 400);
    const districts = layout.districtsIn(z0 - 1, z1 + 1);
    const rng = new Rng(hash32(world.seed, index, 3));

    const buildings = new GeoBuilder({ aFacade: 4, aBld: 4, aColor: 3 });
    const ground = new GeoBuilder({ aRoad: 4 });
    const props = new GeoBuilder({ aColor: 3, aProp: 4 });
    const leaves = new GeoBuilder({ aColor: 3, uv: 2 });
    const signs = new GeoBuilder({ uv: 2, aSign: 4 });
    const brands = new GeoBuilder({ uv: 2, aSign: 4 });

    const riverAt = (z) => { const d = layout.districtAt(z); return d.kind === 'river' ? d : null; };

    // ---- avenue surface and pavements, 4 m at a time
    const STEP = 4;
    for (let z = z0; z < z1 - 1e-6; z += STEP) {
      const za = z, zb = Math.min(z1, z + STEP);
      const da = streetDistance(za, streets), db = streetDistance(zb, streets);
      ground.orientedQuad([P(za, -ROAD_HALF), P(za, ROAD_HALF), P(zb, ROAD_HALF), P(zb, -ROAD_HALF)], [0, 1, 0], (i) => {
        const zz = i < 2 ? za : zb, uu = i === 0 || i === 3 ? -ROAD_HALF : ROAD_HALF;
        return { aRoad: [uu, zz, GROUND.AVENUE, i < 2 ? da : db] };
      });
      const zm = (za + zb) / 2;
      const inJunction = Math.abs(streetDistance(zm, streets)) < CROSS_HALF;
      if (inJunction) continue;
      const river = riverAt(zm);
      for (const side of [-1, 1]) {
        const a = side * ROAD_HALF, b = side * WALK_OUT;
        ground.orientedQuad([P(za, a, KERB_H), P(za, b, KERB_H), P(zb, b, KERB_H), P(zb, a, KERB_H)], [0, 1, 0], (i) => ({
          aRoad: [i === 0 || i === 3 ? a : b, i < 2 ? za : zb, GROUND.WALK, 99],
        }));
        // kerb face toward the road
        const f = road.frameZ(zm);
        const n = [-side * f.sx, 0, -side * f.sz];
        ground.orientedQuad([P(za, a, 0), P(zb, a, 0), P(zb, a, KERB_H), P(za, a, KERB_H)], n, (i) => ({ aRoad: [a, i === 0 || i === 3 ? za : zb, GROUND.KERB, 99] }));
        if (river) {
          // the outer face of the bridge deck and a parapet with a handrail
          const o = [side * f.sx, 0, side * f.sz];
          ground.orientedQuad([P(za, b, -2.2), P(zb, b, -2.2), P(zb, b, KERB_H), P(za, b, KERB_H)], o, { aRoad: [0, 0, GROUND.CONCRETE, 99] });
          props.box(P(zm, side * (WALK_OUT - 0.2), KERB_H), T(zm), STEP / 2, 0.2, 0.75, () => ({ aColor: lin(0xb5b0a6), aProp: [0, 0.8, 0, 0] }));
          props.box(P(zm, side * (WALK_OUT - 0.2), KERB_H + 0.75), T(zm), STEP / 2, 0.06, 0.35, () => ({ aColor: lin(0x2d3a44), aProp: [0, 0.4, 0.6, 0] }));
        }
      }
      if (river) {
        // deck underside
        ground.orientedQuad([P(za, -WALK_OUT, -2.2), P(zb, -WALK_OUT, -2.2), P(zb, WALK_OUT, -2.2), P(za, WALK_OUT, -2.2)], [0, -1, 0], { aRoad: [0, 0, GROUND.CONCRETE, 99] });
      }
    }

    // ---- bridge piers
    for (const d of districts) {
      if (d.kind !== 'river') continue;
      for (let z = d.z0 + 60; z < d.z1 - 40; z += 70) {
        if (z < z0 || z >= z1) continue;
        for (const side of [-1, 1]) {
          props.box(P(z, side * (WALK_OUT - 3), RIVER_WATER_Y - 1), T(z), 2.2, 1.6, -RIVER_WATER_Y - 1.2, () => ({ aColor: lin(0xa9a49a), aProp: [0, 0.9, 0, 0] }));
        }
        props.box(P(z, 0, -3.2), T(z), 2.6, WALK_OUT - 1, 1.1, () => ({ aColor: lin(0x9f9a90), aProp: [0, 0.9, 0, 0] }));
      }
    }

    // ---- cross streets that start in this chunk
    for (const sz of streets) {
      if (sz < z0 || sz >= z1) continue;
      for (const side of [-1, 1]) {
        for (let u = ROAD_HALF; u < CITY_HALF; u += 20) {
          const ua = u, ub = Math.min(CITY_HALF, u + 20);
          // carriageway (across a, along |u|)
          ground.orientedQuad([P(sz - CROSS_HALF, side * ua), P(sz + CROSS_HALF, side * ua), P(sz + CROSS_HALF, side * ub), P(sz - CROSS_HALF, side * ub)], [0, 1, 0], (i) => ({
            aRoad: [i === 0 || i === 3 ? -CROSS_HALF : CROSS_HALF, i < 2 ? ua : ub, GROUND.CROSS, 99],
          }));
          if (ub <= WALK_OUT) continue;
          const uaw = Math.max(ua, WALK_OUT);
          for (const s2 of [-1, 1]) {
            const a = sz + s2 * CROSS_HALF, b = sz + s2 * (CROSS_HALF + 4);
            ground.orientedQuad([P(a, side * uaw, KERB_H), P(b, side * uaw, KERB_H), P(b, side * ub, KERB_H), P(a, side * ub, KERB_H)], [0, 1, 0], (i) => ({
              aRoad: [i === 0 || i === 3 ? CROSS_HALF : CROSS_HALF + 4, i < 2 ? uaw : ub, GROUND.WALK, 99],
            }));
          }
        }
        // a lamp every 30 m down one side of the cross street
        for (let along = 45; along < 260; along += 30) {
          const zl = sz + CROSS_HALF + 0.6;
          lamp(props, P(zl, side * along), road.frameZ(zl), 0, -1, 7.5);
        }
      }
      signals(props, sz);
      // steel bollards along the kerb either side of each crossing
      for (const side of [-1, 1]) for (const dir of [-1, 1]) {
        for (let k = 0; k < 4; k++) {
          const zb = sz + dir * (CROSS_HALF + 1.4 + k * 1.3);
          const geo = new THREE.CylinderGeometry(0.075, 0.09, 0.85, 8);
          props.geometry(geo, new THREE.Matrix4().makeTranslation(...P(zb, side * (ROAD_HALF + 0.45), KERB_H + 0.425)), { aColor: lin(0x55595c), aProp: [0, 0.35, 0.9, 0] });
          const cap = new THREE.CylinderGeometry(0.08, 0.08, 0.08, 8);
          props.geometry(cap, new THREE.Matrix4().makeTranslation(...P(zb, side * (ROAD_HALF + 0.45), KERB_H + 0.7)), { aColor: lin(0xd8c25a), aProp: [0, 0.5, 0, 0] });
        }
      }
    }

    // ---- lots, buildings, signs, park trees
    for (const d of districts) {
      d.blocks.forEach((b, bi) => {
        if (b.z1 <= z0 - 1 || b.z0 >= z1 + 1) return;
        for (const side of [-1, 1]) {
          // lot ground under this block, clipped to the chunk
          if (d.kind !== 'river') {
            const near = streets.filter((s) => s >= b.z0 - 1 && s <= b.z1 + 1);
            const lz0 = Math.max(z0, near.some((s) => Math.abs(s - b.z0) < 1) ? b.z0 + CROSS_HALF : b.z0);
            const lz1 = Math.min(z1, near.some((s) => Math.abs(s - b.z1) < 1) ? b.z1 - CROSS_HALF : b.z1);
            const kind = d.kind === 'park' ? GROUND.PARK : d.kind === 'apartments' ? GROUND.LAWN : GROUND.PLAZA;
            for (let z = lz0; z < lz1 - 0.5; z += 16) {
              const za = z, zb = Math.min(lz1, z + 16);
              ground.orientedQuad([P(za, side * WALK_OUT, 0.03), P(za, side * CITY_HALF, 0.03), P(zb, side * CITY_HALF, 0.03), P(zb, side * WALK_OUT, 0.03)], [0, 1, 0], { aRoad: [0, 0, kind, 99] });
            }
          }
          for (const bld of blockBuildings(d, bi, side)) {
            if (bld.zc < z0 || bld.zc >= z1) continue;
            building(buildings, props, signs, bld);
          }
          if (d.kind === 'park' || d.kind === 'apartments') parkTrees(props, leaves, d, b, side, z0, z1);
          // a bus stop on longer blocks, benches and bins along the pavement
          if (d.kind !== 'river' && b.z1 - b.z0 > 90) {
            const zs = b.z0 + (b.z1 - b.z0) * (side > 0 ? 0.38 : 0.62);
            if (zs >= z0 && zs < z1) busStop(props, signs, zs, side);
          }
          if (d.kind !== 'river') {
            const r2 = new Rng(hash32(world.seed, Math.round(b.z0), side + 120));
            for (let zb = b.z0 + 20; zb < b.z1 - 20; zb += r2.range(28, 55)) {
              if (zb < z0 || zb >= z1 || Math.abs(zb - (b.z0 + (b.z1 - b.z0) * (side > 0 ? 0.38 : 0.62))) < 8) continue;
              if (r2.chance(0.5)) bench(props, zb, side); else bin(props, zb, side);
            }
          }
        }
      });
    }

    // ---- the far skyline band
    for (const side of [-1, 1]) {
      const r = new Rng(hash32(world.seed, index, side + 40));
      const count = FAR_COUNT;
      for (let i = 0; i < count; i++) {
        const z = z0 + r.range(0, CHUNK_LEN);
        if (layout.riverNear(z, 40)) continue;
        const u = side * r.range(CITY_HALF + 30, FAR_HALF_W);
        const tall = r.chance(0.3);
        const bld = {
          zc: z, u, side, hw: r.range(14, 40), hd: r.range(12, 30), h: tall ? r.range(70, 190) : r.range(25, 70),
          floorH: tall ? 4 : 2.9, bayW: r.range(2, 3.4), style: r.pick([STYLE.PLAIN, STYLE.APARTMENT, STYLE.OFFICE, STYLE.GLASS]),
          color: r.pick(PALETTE.plain.concat(PALETTE.apartment)), seed: r.next(), lit: r.range(0.3, 0.7), far: true,
        };
        building(buildings, props, signs, bld);
      }
    }

    // ---- street trees and lamps along the avenue
    const treeStart = Math.ceil(z0 / TREE_SPACING) * TREE_SPACING;
    for (let z = treeStart; z < z1; z += TREE_SPACING) {
      const dz = Math.abs(streetDistance(z, streets));
      if (dz < CROSS_HALF + 7 || riverAt(z)) continue;
      for (const side of [-1, 1]) {
        const lampZ = side > 0 ? z / LAMP_SPACING : z / LAMP_SPACING - 0.5;
        if (Math.abs(lampZ - Math.round(lampZ)) * LAMP_SPACING < 2.5) continue;
        const h = hash32(Math.round(z), side, 5);
        if ((h & 15) === 0 || (h >>> 8) / 16777216 > TREE_SHARE) continue;
        tree(props, leaves, P(z, side * TREE_U), new Rng(h), 'ginkgo');
      }
    }
    for (const side of [-1, 1]) {
      const offset = side > 0 ? 0 : LAMP_SPACING / 2;
      for (let k = Math.ceil((z0 - offset) / LAMP_SPACING); k * LAMP_SPACING + offset < z1; k++) {
        const z = k * LAMP_SPACING + offset;
        if (Math.abs(streetDistance(z, streets)) < CROSS_HALF + 1) continue;
        const f = road.frameZ(z);
        lamp(props, P(z, side * LAMP_U, KERB_H), f, side, 1, 9.5, true);
      }
    }

    const out = {
      index, z0,
      buildings: buildings.empty ? null : buildings.build(z0),
      ground: ground.empty ? null : ground.build(z0),
      props: props.empty ? null : props.build(z0),
      leaves: leaves.empty ? null : leaves.build(z0),
      signs: signs.empty ? null : signs.build(z0),
      brands: brands.empty ? null : brands.build(z0),
    };
    return out;

    // ------------------------------------------------------------ pieces
    function building(B, PR, SG, bld) {
      const t = T(bld.zc);
      const base = P(bld.zc, bld.u);
      const col = lin(bld.color);
      const across = [t[1], -t[0]];
      // a point offset from the base: a along the avenue, b across it
      const at = (a, b) => [base[0] + t[0] * a + across[0] * b, 0, base[2] + t[1] * a + across[1] * b];
      const fcFor = (style, floorH, y0, color = col) => (face, i, uv, w) => ({
        aFacade: [uv[0], uv[1] + y0, w, face === 'top' ? -1 : typeof style === 'function' ? style(face) : style],
        aBld: [bld.seed, floorH, bld.bayW, bld.lit],
        aColor: color,
      });
      const add = (c, hw, hd, h, y0, style, floorH, color = col) => B.box([c[0], y0, c[2]], t, hw, hd, h - y0, fcFor(style, floorH, y0, color));
      const shape = (c, outline, y0, h, style, floorH, opts = {}, color = col) => B.prism(c, t, outline, y0, h - y0, fcFor(style, floorH, y0, color), opts);
      const r = new Rng(Math.floor(bld.seed * 1e9));
      const snap = (v) => Math.max(bld.floorH, Math.round(v / bld.floorH) * bld.floorH);

      if (bld.style === STYLE.APARTMENT && !bld.far && bld.h > 30) { apartment(B, PR, SG, bld, at, add, r, col); return; }

      // ---- the body
      let top = bld.h, rhw = bld.hw, rhd = bld.hd, roofC = base, roofFlat = true;
      const tall = !bld.far && bld.style !== STYLE.APARTMENT && bld.h > 45 && bld.hw > 11 && bld.hd > 10;
      const towerStyle = bld.style;
      if (bld.far) {
        // the skyline band: mostly boxes, some cut corners and round drums for a varied silhouette
        const k = r.next();
        if (k < 0.2) shape(base, chamfer(bld.hw, bld.hd, Math.min(bld.hw, bld.hd) * 0.3), 0, bld.h, bld.style, bld.floorH);
        else if (k < 0.32) shape(base, ellipse(bld.hw * 0.8, bld.hd * 0.8, 16), 0, bld.h, bld.style, bld.floorH, { smooth: true });
        else add(base, bld.hw, bld.hd, bld.h, 0, bld.style, bld.floorH);
        if (bld.h > 120 && r.chance(0.4)) spire(PR, base, bld.h, r.range(15, 30));
      } else if (tall) {
        const y0 = bld.podium ? 13 : 0;
        if (bld.podium) add(at(0, bld.side * 3), bld.hw + 4, bld.hd + 3, 13, 0, r.chance(0.5) ? STYLE.SHOP : STYLE.RIBBON, 4.4, lin(r.pick([0x8d8984, 0x3a4148, 0xc9c2b4])));
        top = Math.max(bld.h, 50);
        const kind = pickWeighted(r, [['box', 1.6], ['stepped', 1.8], ['chamfer', 1.5], ['round', 1.1], ['rounded', 1.4], ['taper', 1], ['twin', 0.9], ['ell', 0.8]]);
        const st = kind === 'round' && towerStyle !== STYLE.GLASS ? (r.chance(0.6) ? STYLE.GLASS : STYLE.RIBBON) : towerStyle;
        switch (kind) {
          case 'stepped': {
            const t1 = snap(top * r.range(0.5, 0.65)), t2 = snap(top * r.range(0.78, 0.88));
            add(base, bld.hw, bld.hd, t1, y0, st, bld.floorH);
            add(base, bld.hw - 2.6, bld.hd - 2.6, t2, t1, st, bld.floorH);
            add(base, bld.hw - 5.4, bld.hd - 5.4, top, t2, st, bld.floorH);
            rhw = bld.hw - 5.4; rhd = bld.hd - 5.4;
            break;
          }
          case 'chamfer': {
            const c = Math.min(bld.hw, bld.hd) * r.range(0.18, 0.34);
            shape(base, chamfer(bld.hw, bld.hd, c), y0, top, st, bld.floorH);
            rhw = bld.hw - c * 0.5; rhd = bld.hd - c * 0.5;
            break;
          }
          case 'round': {
            const R = Math.min(bld.hw, bld.hd) * 1.0;
            const ex = r.range(1.0, 1.35);
            shape(base, ellipse(R * Math.min(ex, bld.hw / R), R, 32), y0, top, st, bld.floorH, { smooth: true });
            rhw = R * 0.7; rhd = R * 0.7;
            break;
          }
          case 'rounded': {
            shape(base, roundRect(bld.hw, bld.hd, Math.min(bld.hw, bld.hd) * r.range(0.25, 0.45)), y0, top, st, bld.floorH, { smooth: true });
            rhw = bld.hw * 0.8; rhd = bld.hd * 0.8;
            break;
          }
          case 'taper': {
            const k = r.range(0.66, 0.8);
            shape(base, rect(bld.hw, bld.hd), y0, top, st, bld.floorH, { topScale: k });
            rhw = bld.hw * k; rhd = bld.hd * k;
            break;
          }
          case 'twin': {
            // two slim towers of different heights joined by a sky bridge
            const hw2 = bld.hw * 0.36;
            const h2 = snap(top * r.range(0.72, 0.88));
            add(at(-bld.hw + hw2, 0), hw2, bld.hd, top, y0, st, bld.floorH);
            add(at(bld.hw - hw2, 0), hw2, bld.hd, h2, y0, st, bld.floorH);
            const yb = snap(h2 * 0.62);
            add(base, bld.hw - hw2 * 1.6, bld.hd * 0.45, yb + bld.floorH * 2, yb, STYLE.RIBBON, bld.floorH, lin(0x9aa1a8));
            roofC = at(-bld.hw + hw2, 0); rhw = hw2; rhd = bld.hd;
            if (r.chance(0.5)) crown(PR, SG, at(bld.hw - hw2, 0), hw2, bld.hd, h2, 'frame', r);
            break;
          }
          case 'ell': {
            // an L: a slim slab along the street and a wing running back from one end
            const hd1 = bld.hd * 0.5, wing = bld.hw * 0.42;
            const sgn = r.chance(0.5) ? 1 : -1;
            add(at(0, -bld.side * (bld.hd - hd1)), bld.hw, hd1, top, y0, st, bld.floorH);
            const h2 = snap(top * r.range(0.6, 0.85));
            add(at(sgn * (bld.hw - wing), bld.side * hd1 * 0.5), wing, bld.hd - hd1 * 0.5, h2, y0, st, bld.floorH);
            roofC = at(0, -bld.side * (bld.hd - hd1)); rhd = hd1;
            break;
          }
          default:
            add(base, bld.hw, bld.hd, top, y0, st, bld.floorH);
        }
        // the crown
        const cr = top > 75
          ? pickWeighted(r, [['flat', 2], ['spire', 1], ['pyramid', 0.9], ['slant', 1], ['frame', 1.3], ['helipad', 1], ['sign', 1.8], ['band', 1]])
          : pickWeighted(r, [['flat', 2], ['sign', 1.5], ['band', 1]]);
        roofFlat = crown(PR, SG, roofC, rhw, rhd, top, cr, r, st, bld, t) !== false;
      } else {
        // mid-rise: some with a setback top floor, some L-shaped, cornices on the older ones
        const k = r.next();
        if (k < 0.18 && bld.hw > 9 && bld.hd > 9 && bld.h > 12) {
          const hd1 = bld.hd * 0.55;
          add(at(0, -bld.side * (bld.hd - hd1)), bld.hw, hd1, bld.h, 0, bld.style, bld.floorH);
          add(at(bld.hw * 0.5, bld.side * hd1 * 0.4), bld.hw * 0.5, bld.hd - hd1 * 0.6, snap(bld.h * r.range(0.55, 0.85)), 0, bld.style, bld.floorH);
          roofC = at(0, -bld.side * (bld.hd - hd1)); rhd = hd1;
        } else if (k < 0.4 && bld.h > 12) {
          const hSet = snap(bld.h - bld.floorH * (1 + r.int(0, 1)));
          add(base, bld.hw, bld.hd, hSet, 0, bld.style, bld.floorH);
          add(at(0, bld.side * 1.5), bld.hw - 1.8, bld.hd - 2.4, bld.h, hSet, bld.style, bld.floorH);
          rhw = bld.hw - 1.8; rhd = bld.hd - 2.4; roofC = at(0, bld.side * 1.5);
        } else if (k < 0.52 && bld.hw > 8 && bld.hd > 8 && !bld.signs) {
          shape(base, chamfer(bld.hw, bld.hd, Math.min(bld.hw, bld.hd) * 0.25), 0, bld.h, bld.style, bld.floorH);
          rhw *= 0.85; rhd *= 0.85;
        } else {
          add(base, bld.hw, bld.hd, bld.h, 0, bld.style, bld.floorH);
        }
        if (bld.style === STYLE.BRICK || bld.style === STYLE.SHOP || bld.style === STYLE.PLAIN) {
          // a cornice round the roof and a band over the shop floor
          const tone = lin(r.pick([0xd8d2c6, 0xbdb6aa, 0x9c968c, 0x50565c]));
          const fc = () => ({ aColor: tone, aProp: [0, 0.85, 0, 0] });
          PR.box([roofC[0], top - 0.35, roofC[2]], t, rhw + 0.25, rhd + 0.25, 0.45, fc);
          if (bld.floorH > 3 && r.chance(0.6)) PR.box([base[0], bld.floorH - 0.15, base[2]], t, bld.hw + 0.15, bld.hd + 0.15, 0.3, fc, { skip: ['top'] });
        }
        if (!bld.signs && bld.h > 14 && r.chance(0.3)) crown(PR, SG, roofC, rhw, rhd, top, 'sign', r, bld.style, bld, t);
      }

      if (roofFlat && bld.roofBits && !bld.far) {
        // plant rooms and water tanks on the roof
        const n = 1 + r.int(0, 2);
        for (let i = 0; i < n; i++) {
          const ox = r.range(-0.5, 0.5) * rhw, oy = r.range(-0.5, 0.5) * rhd;
          const c = [roofC[0] + t[0] * ox + across[0] * oy, 0, roofC[2] + t[1] * ox + across[1] * oy];
          const fc = (face) => ({ aFacade: [0, 0, 1, face === 'top' ? -1 : STYLE.PLAIN], aBld: [bld.seed, 99, 99, 0], aColor: lin(0x9a968f) });
          B.box([c[0], top, c[2]], t, r.range(2, Math.min(7, Math.max(2.1, rhw * 0.4))), r.range(2, Math.min(6, Math.max(2.1, rhd * 0.4))), r.range(2.2, 4.5), fc);
        }
      }
      if (top > 110 && !bld.far) {
        // aviation warning lights on the corners
        for (const [a, b] of [[1, 1], [-1, -1]]) {
          const c = [roofC[0] + t[0] * a * (rhw - 0.6) + across[0] * b * (rhd - 0.6), top, roofC[2] + t[1] * a * (rhw - 0.6) + across[1] * b * (rhd - 0.6)];
          PR.box(c, t, 0.35, 0.35, 0.6, () => ({ aColor: lin(0x601010), aProp: [GLOW.AVIATION, 0.4, 0, bld.seed] }));
        }
      }
      if (bld.signs) shopSigns(SG, PR, bld, base, t, r);
    }

    function spire(PR, c, top, h) {
      const geo = new THREE.CylinderGeometry(0.12, 0.7, h, 8);
      PR.geometry(geo, new THREE.Matrix4().makeTranslation(c[0], top + h / 2, c[2]), { aColor: lin(0xb8bcc0), aProp: [0, 0.3, 0.9, 0] });
      PR.box([c[0], top + h, c[2]], [1, 0], 0.25, 0.25, 0.5, () => ({ aColor: lin(0x601010), aProp: [GLOW.AVIATION, 0.4, 0, c[0] * 0.01] }));
    }

    /** Puts a crown on a roof: returns false if the roof is no longer flat. */
    function crown(PR, SG, c, rhw, rhd, top, kind, r, style = STYLE.GLASS, bld = null, t = [0, 1]) {
      const across = [t[1], -t[0]];
      const at = (a, b, y) => [c[0] + t[0] * a + across[0] * b, y, c[2] + t[1] * a + across[1] * b];
      const metal = lin(0xa8adb2);
      switch (kind) {
        case 'spire':
          spire(PR, c, top, Math.min(45, top * r.range(0.14, 0.24)));
          return true;
        case 'pyramid': {
          const fc = (face, i, uv, w) => ({ aFacade: [uv[0], uv[1] + top, w, face === 'top' ? -1 : STYLE.GLASS], aBld: [bld.seed, 4, bld.bayW, bld.lit * 0.5], aColor: lin(0x6d7680) });
          buildings.prism(c, t, rect(rhw, rhd), top, Math.min(rhw, rhd) * r.range(1.0, 1.6), fc, { topScale: 0.04 });
          return false;
        }
        case 'slant': {
          // the facade carries on up into a roof sloping toward or away from the avenue
          const rise = Math.min(rhw, rhd) * r.range(0.6, 1.1);
          const dir = r.chance(0.5) ? 1 : -1;
          const fc = (face, i, uv, w) => ({ aFacade: [uv[0], uv[1] + top, w, face === 'top' ? -1 : style], aBld: [bld.seed, bld.floorH, bld.bayW, bld.lit], aColor: lin(bld.color) });
          buildings.prism(c, t, rect(rhw, rhd), top, rise, fc, { topY: (a) => top + 0.5 + rise * (0.5 + 0.5 * dir * a / rhw) });
          return false;
        }
        case 'frame': {
          // an open lattice crown that lights up after dark
          const fh = r.range(7, 14);
          const glow = lin(r.pick([0xe6f0ff, 0xbfe6ff, 0xffe0b0, 0xd0ffe8]));
          const lit = () => ({ aColor: glow, aProp: [GLOW.SOFT, 0.3, 0.5, 0] });
          const post = () => ({ aColor: metal, aProp: [0, 0.4, 0.8, 0] });
          for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) PR.box(at(a * (rhw - 0.3), b * (rhd - 0.3), top), t, 0.3, 0.3, fh, post);
          for (const y of [top + fh * 0.5, top + fh - 0.3]) {
            PR.box(at(0, rhd - 0.3, y), t, rhw, 0.15, 0.3, lit);
            PR.box(at(0, -rhd + 0.3, y), t, rhw, 0.15, 0.3, lit);
            PR.box(at(rhw - 0.3, 0, y), t, 0.15, rhd, 0.3, lit);
            PR.box(at(-rhw + 0.3, 0, y), t, 0.15, rhd, 0.3, lit);
          }
          for (let a = -rhw + 3; a < rhw - 1; a += 3) PR.box(at(a, rhd - 0.3, top), t, 0.08, 0.08, fh, post);
          return true;
        }
        case 'helipad': {
          const R = Math.min(rhw, rhd) * 0.8;
          const pad = new THREE.CylinderGeometry(R, R, 0.4, 24);
          PR.geometry(pad, new THREE.Matrix4().makeTranslation(...at(0, 0, top + 0.2)), { aColor: lin(0x3a3c3e), aProp: [0, 0.9, 0, 0] });
          const white = () => ({ aColor: lin(0xe8e8e2), aProp: [0, 0.7, 0, 0] });
          PR.box(at(-R * 0.3, 0, top + 0.4), t, 0.35, R * 0.45, 0.04, white);
          PR.box(at(R * 0.3, 0, top + 0.4), t, 0.35, R * 0.45, 0.04, white);
          PR.box(at(0, 0, top + 0.4), t, R * 0.3, 0.35, 0.04, white);
          for (let i = 0; i < 12; i++) {
            const a = (i / 12) * Math.PI * 2;
            PR.box(at(Math.cos(a) * R * 0.95, Math.sin(a) * R * 0.95, top + 0.4), t, 0.15, 0.15, 0.12, () => ({ aColor: lin(i % 2 ? 0x7dff9a : 0xffd060), aProp: [GLOW.SOFT, 0.3, 0, 0] }));
          }
          return false;
        }
        case 'band': {
          // a lit band of glass just under the roof line
          const fc = () => ({ aColor: lin(r.pick([0xd8e6ff, 0xffe6c0, 0xc8fff0])), aProp: [GLOW.SOFT, 0.3, 0, 0] });
          PR.box([c[0], top - 1.4, c[2]], t, rhw + 0.06, rhd + 0.06, 0.7, fc, { skip: ['top'] });
          return true;
        }
        case 'sign': {
          // a company name standing on the roof, facing the avenue (lit after dark), on a steel frame
          const width = Math.min(rhw * 2 * 0.85, 34);
          const h = width / 4.2;
          const side = bld ? bld.side : 1;
          const face = -side;                                     // toward the avenue
          const b0 = face * (rhd - 0.8);
          const uvr = brandUV(r.int(0, COMPANY_COUNT - 1));
          const n = [across[0] * face, 0, across[1] * face];
          const L = width / 2 * face, R = -width / 2 * face;      // left and right as seen from the avenue
          const y0 = top + 1.2;
          const p = (a, y) => at(a, b0, y);
          const ph = r.next();
          brands.orientedQuad([p(L, y0), p(R, y0), p(R, y0 + h), p(L, y0 + h)], n, (i) => ({
            uv: [[uvr[0], uvr[1]], [uvr[2], uvr[1]], [uvr[2], uvr[3]], [uvr[0], uvr[3]]][i], aSign: [ph, 1.6, 0, 0],
          }));
          // double-faced, so it reads from behind too
          const q = (a, y) => at(a, b0 - face * 0.25, y);
          brands.orientedQuad([q(R, y0), q(L, y0), q(L, y0 + h), q(R, y0 + h)], [-n[0], 0, -n[2]], (i) => ({
            uv: [[uvr[0], uvr[1]], [uvr[2], uvr[1]], [uvr[2], uvr[3]], [uvr[0], uvr[3]]][i], aSign: [ph, 1.6, 0, 0],
          }));
          const post = () => ({ aColor: lin(0x55595e), aProp: [0, 0.6, 0.7, 0] });
          for (let a = -width / 2 + 1; a <= width / 2 - 1; a += Math.max(3, width / 6)) PR.box(at(a, b0 - face * 0.3, top), t, 0.08, 0.08, y0 + h * 0.8 - top, post);
          PR.box(at(0, b0 - face * 0.3, y0 + h * 0.3), t, width / 2, 0.06, 0.08, post);
          return true;
        }
        default:
          return true;
      }
    }

    /** A Korean apartment block: a slab stepping in height, or a cross-shaped tower; roofs, stripes, brand, number. */
    function apartment(B, PR, SG, bld, at, add, r, col) {
      const t = T(bld.zc);
      const accent = lin(r.pick([0x5a7fa8, 0x9a5a4a, 0x4f7a6a, 0x8a8a8a, 0xb07a3a, 0x3d5f8c]));
      const accent2 = lin(r.pick([0xd8c9a8, 0x9fb7c9, 0xc9a08a, 0xb5c4a6]));
      const brand = BRAND.apartmentStart + Math.floor(bld.seed * 997) % APT_BRAND_COUNT;
      const tower = bld.hw > 22 && r.chance(0.3);
      const parts = [];
      // the gable ends carry no windows: just the stripes, the brand and the number
      const gable = (ends) => (face) => (ends.includes(face) ? STYLE.BLANK : STYLE.APARTMENT);
      if (tower) {
        // a cross plan: two slabs crossing, a little taller
        const h = Math.round((bld.h * 1.15) / bld.floorH) * bld.floorH;
        const a = Math.min(bld.hw, 13), d = Math.min(bld.hd, 6.5);
        add(at(0, 0), a, d, h, 0, gable(['front', 'back']), bld.floorH);
        add(at(0, 0), d, Math.min(a, bld.hd * 1.7), h, 0, gable(['left', 'right']), bld.floorH);
        parts.push({ a0: 0, hw: a, hd: d, top: h, ends: true }, { a0: 0, hw: d, hd: Math.min(a, bld.hd * 1.7), top: h, ends: false, rot: true });
      } else {
        // a slab of two or three sections; the ends often a few floors lower
        const n = bld.hw > 30 ? 3 : 2;
        const seg = (bld.hw * 2) / n;
        for (let i = 0; i < n; i++) {
          const a0 = -bld.hw + seg * (i + 0.5);
          const drop = i === 0 || i === n - 1 ? r.int(0, 4) : 0;
          const top = Math.max(bld.floorH * 6, bld.h - drop * bld.floorH);
          add(at(a0, 0), seg / 2 + 0.01, bld.hd, top, 0, gable(['front', 'back']), bld.floorH);
          parts.push({ a0, hw: seg / 2, hd: bld.hd, top, ends: i === 0 ? -1 : i === n - 1 ? 1 : 0 });
        }
      }
      const fcRoof = (y) => (face, i, uv, w) => ({ aFacade: [uv[0], uv[1] + y, w, face === 'top' ? -1 : STYLE.PLAIN], aBld: [bld.seed, 99, 99, 0], aColor: col });
      const tall = parts.reduce((m, p) => (p.top > m.top ? p : m), parts[0]);
      for (const p of parts) {
        const c = at(p.a0, 0);
        const hw = p.rot ? p.hw : p.hw, hd = p.hd;
        B.box([c[0], p.top, c[2]], t, hw, hd, 1.2, fcRoof(p.top), { skip: ['top'] });
      }
      // lift towers with a little pitched roof on the tallest section
      for (const a of tower ? [0] : [-0.45, 0.45]) {
        const c = at(tall.a0 + a * tall.hw, 0);
        B.box([c[0], tall.top, c[2]], t, 3.2, Math.min(tall.hd, 7) * 0.55, 4.2, fcRoof(tall.top));
        const fa = (face, i, uv, w) => ({ aFacade: [uv[0], uv[1] + tall.top + 4.2, w, -1], aBld: [bld.seed, 99, 99, 0], aColor: accent });
        B.prism(c, t, rect(3.6, Math.min(tall.hd, 7) * 0.62), tall.top + 4.2, 2.2, fa, { topScale: 0.15 });
      }
      // a decorative roof frame on some
      if (r.chance(0.45)) {
        const post = () => ({ aColor: accent2, aProp: [0, 0.7, 0.2, 0] });
        const c = at(tall.a0, 0);
        const fh = 3.5;
        for (const a of [-1, 1]) PR.box([c[0] + t[0] * a * (tall.hw - 0.5), tall.top + 1.2, c[2] + t[1] * a * (tall.hw - 0.5)], t, 0.3, tall.hd, fh, post);
        PR.box([c[0], tall.top + 1.2 + fh, c[2]], t, tall.hw, tall.hd + 0.3, 0.4, post);
      }
      // end walls: the brand and the block number up top, and two slanting stripes of colour below
      const num = 101 + Math.floor(bld.seed * 30);
      const uvN = numberUV(num), uvB = brandUV(brand);
      const ends = tower ? [{ p: parts[0], dir: 1 }, { p: parts[0], dir: -1 }] : [{ p: parts[0], dir: -1 }, { p: parts[parts.length - 1], dir: 1 }];
      for (const { p, dir } of ends) {
        const n = [t[0] * dir, 0, t[1] * dir];
        const off = p.hw + 0.06;
        const acr = [t[1], 0, -t[0]];
        const E = (b, y, o = 0) => {
          const c = at(p.a0, 0);
          return [c[0] + n[0] * (off + o) + acr[0] * b, y, c[2] + n[2] * (off + o) + acr[2] * b];
        };
        const quad = (L, R, y0, y1, uvr, bright) => SG.orientedQuad([E(L, y0), E(R, y0), E(R, y1), E(L, y1)], n, (i) => ({
          uv: [[uvr[0], uvr[1]], [uvr[2], uvr[1]], [uvr[2], uvr[3]], [uvr[0], uvr[3]]][i], aSign: [0, bright, 1, 0],
        }));
        quad(-3.6 * dir, 3.6 * dir, p.top - 6.5, p.top - 2.3, uvN, 0.35);
        const bw = Math.min(p.hd * 0.85, 9);
        const by = p.top - 12;
        brands.orientedQuad([E(-bw * dir, by), E(bw * dir, by), E(bw * dir, by + bw / 2.1), E(-bw * dir, by + bw / 2.1)], n, (i) => ({
          uv: [[uvB[0], uvB[1]], [uvB[2], uvB[1]], [uvB[2], uvB[3]], [uvB[0], uvB[3]]][i], aSign: [0, 0.25, 0, 0],
        }));
        // stripes: parallelograms across the end wall
        const s0 = p.top * r.range(0.25, 0.4), rise = p.top * 0.22;
        for (const [k, colr, thick] of [[0, accent, 4.5], [1, accent2, 1.4]]) {
          const y = s0 + k * 5.6;
          const hd = p.hd;
          PR.orientedQuad([E(-hd, y, 0.02), E(hd, y + rise, 0.02), E(hd, y + rise + thick, 0.02), E(-hd, y + thick, 0.02)], n, { aColor: colr, aProp: [0, 0.8, 0, 0] });
        }
      }
    }

    function shopSigns(SG, PR, bld, base, t, r) {
      // the wall that faces the avenue
      const ax = t[1], az = -t[0];
      const toRoad = -bld.side;
      const n = [ax * toRoad, 0, az * toRoad];
      const wallOff = bld.hd + 0.12;
      const floors = Math.round(bld.h / bld.floorH);
      const at = (along, up, out = 0) => [
        base[0] + t[0] * along + n[0] * (wallOff + out),
        up,
        base[2] + t[1] * along + n[2] * (wallOff + out),
      ];
      const quad = (corners, uvr, normal, phase, bright) => SG.orientedQuad(corners, normal, (i) => ({
        uv: [[uvr[0], uvr[1]], [uvr[2], uvr[1]], [uvr[2], uvr[3]], [uvr[0], uvr[3]]][i], aSign: [phase, bright, 0, 0],
      }));
      // one board per floor up to the fourth, across most of the frontage
      for (let f = 0; f < Math.min(floors, 4); f++) {
        if (f > 0 && r.chance(0.35)) continue;
        const y = f * bld.floorH + (f === 0 ? 2.75 : bld.floorH * 0.05);
        const h = f === 0 ? 0.95 : 0.8;
        const half = Math.min(bld.hw - 0.6, r.range(2.5, 6.5));
        const c = r.range(-1, 1) * (bld.hw - 0.6 - half);
        const uvr = signUV(r.int(0, ATLAS.hCols * ATLAS.hRows - 1));
        // corners ordered so the text reads left to right from the road
        const L = c + half * toRoad, R = c - half * toRoad;
        quad([at(L, y), at(R, y), at(R, y + h), at(L, y + h)], uvr, n, r.next(), f === 0 ? 1 : 0.85);
      }
      // a vertical board standing out from the corner
      if (floors >= 3 && r.chance(0.7)) {
        const along = (r.chance(0.5) ? 1 : -1) * (bld.hw - 0.5);
        const y0 = bld.floorH * 1.1, y1 = Math.min(bld.h - 0.5, y0 + r.range(4.5, 8));
        const uvr = signUV(r.int(0, ATLAS.vCols - 1), true);
        const p0 = at(along, y0, 0.15), p1 = at(along, y0, 1.15);
        const side = [t[0], 0, t[1]];
        for (const s of [1, -1]) {
          const pts = [[p0, p1], [p1, p0]][s > 0 ? 0 : 1];
          SG.orientedQuad([pts[0], pts[1], [pts[1][0], y1, pts[1][2]], [pts[0][0], y1, pts[0][2]]], [side[0] * s, 0, side[2] * s], (i) => ({
            uv: [[uvr[0], uvr[1]], [uvr[2], uvr[1]], [uvr[2], uvr[3]], [uvr[0], uvr[3]]][i], aSign: [r.next(), 1, 0, 0],
          }));
        }
      }
      // shop awnings on some ground floors
      if (r.chance(0.35)) {
        const half = bld.hw - 0.8;
        const awn = lin(r.pick([0x7a1f1f, 0x1f4a7a, 0x2f5a35, 0x6b5a2a, 0x333333]));
        const c = at(0, 2.6, 0.9);
        PR.box(c, t, half, 0.9, 0.08, () => ({ aColor: awn, aProp: [0, 0.8, 0, 0] }));
      }
    }

    function lamp(PR, foot, f, side, dir, height, avenue = false) {
      // pole at foot; arm reaching over the road (toward -side across, or along -dir for cross streets)
      const t = [f.tx, f.tz];
      const pole = lin(0x4a4f54);
      PR.box(foot, t, 0.1, 0.1, height, () => ({ aColor: pole, aProp: [0, 0.5, 0.7, 0] }));
      let hx, hz, arm;
      if (avenue) {
        arm = 1.9;
        hx = foot[0] - side * f.sx * arm; hz = foot[2] - side * f.sz * arm;
        PR.box([(foot[0] + hx) / 2, foot[1] + height - 0.1, (foot[2] + hz) / 2], t, 0.06, arm / 2, 0.08, () => ({ aColor: pole, aProp: [0, 0.5, 0.7, 0] }));
      } else {
        arm = 1.4;
        hx = foot[0] + dir * f.tx * arm; hz = foot[2] + dir * f.tz * arm;
      }
      PR.box([hx, foot[1] + height - 0.32, hz], t, 0.42, 0.22, 0.22, (face) => ({
        aColor: face === 'bottom' ? lin(0xfff1d6) : pole, aProp: [face === 'bottom' ? GLOW.LAMP : 0, 0.4, 0.6, 0],
      }), { bottom: true });
    }

    function signals(PR, sz) {
      // Korean horizontal signal heads on mast arms, on the far side of the junction for each direction, and
      // a smaller head on each pole for the cross street. They run on the junction's own offset (world/signals.js).
      const off = offsetFor(sz);
      const cols = [0xff2414, 0xffa400, 0x16ffb0];
      const idx = [2, 1, 0];
      const code = (k, cross) => off * 8 + (cross ? 4 : 0) + idx[k];
      for (const dir of [1, -1]) {
        const z = sz + dir * (CROSS_HALF + 1.5);
        const side = -dir;                                    // right-hand kerb of traffic travelling `dir`
        const f = road.frameZ(z);
        const t = [f.tx, f.tz];
        const foot = P(z, side * (ROAD_HALF + 0.9), KERB_H);
        const dark = lin(0x2b2f33);
        PR.box(foot, t, 0.13, 0.13, 6.4, () => ({ aColor: dark, aProp: [0, 0.6, 0.5, 0] }));
        const armLen = 7.5;
        const mid = P(z, side * (ROAD_HALF + 0.9 - armLen / 2), 6.1);
        PR.box(mid, t, 0.08, armLen / 2, 0.14, () => ({ aColor: dark, aProp: [0, 0.6, 0.5, 0] }));
        for (const reach of [armLen - 1.2, armLen - 5.0]) {
          const hc = P(z, side * (ROAD_HALF + 0.9 - reach), 5.55);
          PR.box(hc, t, 0.2, 0.75, 0.42, () => ({ aColor: lin(0x1a1c1e), aProp: [0, 0.6, 0.2, 0] }));
          // lamps face oncoming traffic, i.e. toward -dir
          for (let k = 0; k < 3; k++) {
            const o = (k - 1) * 0.47 * side;
            const lc = P(z - dir * 0.22, side * (ROAD_HALF + 0.9 - reach) + o, 5.62);
            PR.box(lc, t, 0.04, 0.17, 0.28, () => ({ aColor: lin(cols[k]), aProp: [GLOW.SIGNAL, 0.3, 0, code(k, false)] }));
          }
        }
        // the cross street's head, on the pole's road side, facing the cross traffic that comes from across the avenue
        const tc = [f.tz, -f.tx];                             // +u
        const face = -side;                                   // the head looks toward -side in u
        const uh = side * (ROAD_HALF + 0.9) + face * 0.3;
        const hc = P(z, uh, 4.3);
        PR.box(hc, tc, 0.16, 0.6, 0.34, () => ({ aColor: lin(0x1a1c1e), aProp: [0, 0.6, 0.2, 0] }));
        for (let k = 0; k < 3; k++) {
          const lc = P(z + (k - 1) * 0.37 * face, uh + face * 0.18, 4.36);
          PR.box(lc, tc, 0.035, 0.13, 0.22, () => ({ aColor: lin(cols[k]), aProp: [GLOW.SIGNAL, 0.3, 0, code(k, true)] }));
        }
      }
    }

    function tree(PR, LV, foot, r, kind) {
      const h = r.range(6.5, 10.5);
      const trunkH = h * 0.38;
      const bark = lin(0x4b4038);
      const t = [1, 0];
      trunk(PR, foot, trunkH + h * 0.35, 0.15, bark, r);
      // a tree pit grate
      PR.box([foot[0], KERB_H - 0.01, foot[2]], t, 0.8, 0.8, 0.02, () => ({ aColor: lin(0x2e2e2c), aProp: [0, 0.6, 0.6, 0] }));
      const leaf = lin(pickWeighted(r, LEAF));
      const radius = kind === 'ginkgo' ? r.range(1.6, 2.4) : r.range(2.6, 4.2);
      const cards = kind === 'ginkgo' ? 30 : 42;
      const cy = foot[1] + trunkH + (h - trunkH) * 0.5;
      for (let i = 0; i < cards; i++) {
        // points in a tall egg (ginkgo is upright, park trees rounder)
        const a = r.next() * Math.PI * 2;
        const yy = r.range(-1, 1);
        const shape = kind === 'ginkgo' ? (1 - Math.abs(yy) * 0.55) * (1 - Math.max(0, yy) * 0.4) : Math.sqrt(1 - yy * yy * 0.7);
        const rr = radius * shape * Math.sqrt(r.range(0.25, 1));
        const c = [foot[0] + Math.cos(a) * rr, cy + yy * (h - trunkH) * 0.5, foot[2] + Math.sin(a) * rr];
        const size = r.range(1.3, 2.0) * (kind === 'ginkgo' ? 1 : 1.3);
        const yaw = r.next() * Math.PI, pitch = r.range(-0.7, 0.7);
        const ex = [Math.cos(yaw) * size / 2, 0, Math.sin(yaw) * size / 2];
        const ey = [-Math.sin(yaw) * Math.sin(pitch) * size / 2, Math.cos(pitch) * size / 2, Math.cos(yaw) * Math.sin(pitch) * size / 2];
        const out = [c[0] - foot[0], (c[1] - cy) * 0.6 + radius * 0.5, c[2] - foot[2]];
        const len = Math.hypot(...out) || 1;
        const n = [out[0] / len, out[1] / len, out[2] / len];
        const tone = r.range(0.8, 1.15);
        const colr = [leaf[0] * tone, leaf[1] * tone, leaf[2] * tone];
        const pts = [
          [c[0] - ex[0] - ey[0], c[1] - ex[1] - ey[1], c[2] - ex[2] - ey[2]],
          [c[0] + ex[0] - ey[0], c[1] + ex[1] - ey[1], c[2] + ex[2] - ey[2]],
          [c[0] + ex[0] + ey[0], c[1] + ex[1] + ey[1], c[2] + ex[2] + ey[2]],
          [c[0] - ex[0] + ey[0], c[1] - ex[1] + ey[1], c[2] - ex[2] + ey[2]],
        ];
        const UV = [[0, 0], [1, 0], [1, 1], [0, 1]];
        LV.quad(pts, n, (k) => ({ aColor: colr, uv: UV[k] }));
      }
    }

    function trunk(PR, foot, height, radius, bark, r) {
      const geo = new THREE.CylinderGeometry(radius * 0.55, radius, height, 7, 1, true);
      PR.geometry(geo, new THREE.Matrix4().makeTranslation(foot[0], foot[1] + height / 2, foot[2]), { aColor: bark, aProp: [0, 0.92, 0, 0] });
      // three or four limbs climbing out into the crown
      const limbs = 3 + r.int(0, 1);
      for (let i = 0; i < limbs; i++) {
        const len = height * r.range(0.32, 0.5);
        const limb = new THREE.CylinderGeometry(radius * 0.2, radius * 0.42, len, 5, 1, true).translate(0, len / 2, 0);
        const m = new THREE.Matrix4().makeRotationY(r.next() * Math.PI * 2).multiply(new THREE.Matrix4().makeRotationZ(r.range(0.45, 0.8)));
        m.setPosition(foot[0], foot[1] + height * r.range(0.42, 0.7), foot[2]);
        PR.geometry(limb, m, { aColor: bark, aProp: [0, 0.92, 0, 0] });
      }
    }

    function busStop(PR, SG, z, side) {
      // a glass-backed shelter facing the road: roof, posts, back glass, bench, a lit route board
      const f = road.frameZ(z);
      const t = [f.tx, f.tz];
      const u0 = side * (ROAD_HALF + 4.6);
      const steel = lin(0x3c4146);
      const c = P(z, u0, KERB_H);
      PR.box([c[0], KERB_H + 2.55, c[2]], t, 2.6, 0.95, 0.12, () => ({ aColor: lin(0xcfd3d4), aProp: [0, 0.4, 0.6, 0] }));
      for (const a of [-2.4, 2.4]) {
        const pb = P(z + a, side * (ROAD_HALF + 5.35), KERB_H);
        PR.box(pb, t, 0.06, 0.06, 2.55, () => ({ aColor: steel, aProp: [0, 0.4, 0.8, 0] }));
        const pf = P(z + a, side * (ROAD_HALF + 3.85), KERB_H);
        PR.box(pf, t, 0.05, 0.05, 2.55, () => ({ aColor: steel, aProp: [0, 0.4, 0.8, 0] }));
      }
      const back = P(z, side * (ROAD_HALF + 5.35), KERB_H + 0.2);
      PR.box(back, t, 2.35, 0.02, 2.0, () => ({ aColor: lin(0x2a3438), aProp: [0, 0.05, 0.4, 0] }));
      const seat = P(z, side * (ROAD_HALF + 5.0), KERB_H + 0.42);
      PR.box(seat, t, 1.8, 0.22, 0.06, () => ({ aColor: lin(0x8a6a48), aProp: [0, 0.7, 0, 0] }));
      // route board on the end post, glowing after dark
      const board = P(z + 2.45, side * (ROAD_HALF + 4.6), KERB_H + 1.0);
      PR.box(board, t, 0.04, 0.55, 1.3, () => ({ aColor: lin(0xdfe8ff), aProp: [GLOW.SOFT, 0.3, 0, 0] }));
      // a roof sign: the stop's number board
      const sign = P(z, side * (ROAD_HALF + 3.86), KERB_H + 2.35);
      PR.box(sign, t, 0.9, 0.03, 0.22, () => ({ aColor: lin(0x2a6ad1), aProp: [GLOW.SOFT, 0.3, 0, 0] }));
    }

    function bench(PR, z, side) {
      const f = road.frameZ(z);
      const t = [f.tx, f.tz];
      const c = P(z, side * (WALK_OUT - 1.0), KERB_H);
      PR.box([c[0], KERB_H + 0.42, c[2]], t, 0.9, 0.22, 0.05, () => ({ aColor: lin(0x7c5a3c), aProp: [0, 0.75, 0, 0] }));
      PR.box(P(z, side * (WALK_OUT - 0.82), KERB_H + 0.5), t, 0.9, 0.03, 0.3, () => ({ aColor: lin(0x7c5a3c), aProp: [0, 0.75, 0, 0] }));
      for (const a of [-0.75, 0.75]) PR.box(P(z + a, side * (WALK_OUT - 1.0), KERB_H), t, 0.04, 0.2, 0.42, () => ({ aColor: lin(0x2f3336), aProp: [0, 0.4, 0.8, 0] }));
    }

    function bin(PR, z, side) {
      const geo = new THREE.CylinderGeometry(0.26, 0.24, 0.85, 10);
      PR.geometry(geo, new THREE.Matrix4().makeTranslation(...P(z, side * (WALK_OUT - 0.8), KERB_H + 0.425)), { aColor: lin(0x3d5a48), aProp: [0, 0.5, 0.5, 0] });
    }

    function parkTrees(PR, LV, d, b, side, cz0, cz1) {
      const r = new Rng(hash32(world.seed, Math.round(b.z0), side + 70));
      const reach = d.kind === 'park' ? 160 : 110;
      const n = Math.round((d.kind === 'park' ? (b.z1 - b.z0) / 3.2 : (b.z1 - b.z0) / 12) * TREE_SHARE);
      const bldgs = blockBuildings(d, d.blocks.indexOf(b), side);
      for (let i = 0; i < n; i++) {
        const z = r.range(b.z0 + 12, b.z1 - 12);
        const u = r.range(WALK_OUT + 4, reach);
        const kind = r.chance(0.5) ? 'ginkgo' : 'park';
        const seed = r.next();
        if (z < cz0 || z >= cz1) continue;
        if (bldgs.some((q) => Math.abs(q.zc - z) < q.hw + 3 && Math.abs(Math.abs(q.u) - u) < q.hd + 3)) continue;
        tree(PR, LV, P(z, side * u, 0), new Rng(Math.floor(seed * 1e9)), kind);
      }
    }
  }

  return { generate, blockBuildings };
}
