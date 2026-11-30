// Every surface of the city: towers and their windows, the avenue and its paint, pavements, lawns, street
// furniture, shop signs, leaves and the river. All read the one atmosphere, so the windows light as the
// sky darkens and the lamp pools on the asphalt come up with the street lamps.
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, vec2, vec3, vec4, float, floor, fract, sin, dot, mix, step, smoothstep, select, abs, max, min,
  positionWorld, normalWorldGeometry, texture, fwidth, exp, time, cameraPosition, normalize, reflect, pow, length,
  uniform, uv, positionLocal, cos,
} from 'three/tsl';
import { lin } from '../core/math.js';
import {
  LANE_W, LANES, MEDIAN, ROAD_HALF, LAMP_SPACING, CROSS_HALF, WALK_OUT,
} from '../world/config.js';
import { g } from '../render/globals.js';

export const STYLE = { GLASS: 0, APARTMENT: 1, SHOP: 2, OFFICE: 3, PLAIN: 4 };
export const GROUND = { AVENUE: 0, WALK: 1, KERB: 2, CROSS: 3, PLAZA: 4, LAWN: 5, PARK: 6, CONCRETE: 7, CROSSWALK: 8 };
export const GLOW = { NONE: 0, LAMP: 1, AVIATION: 2, SIGNAL: 3, SOFT: 4 };

const C = (hex) => vec3(...lin(hex));
const hash21 = (p) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453));
/** 1 inside [a, b] along f, with edges softened to one pixel. */
const band = (f, a, b, w) => smoothstep(float(a).sub(w), float(a).add(w), f).mul(smoothstep(float(b).add(w), float(b).sub(w), f));

export function createCityMaterials({ atmosphere, textures }) {
  const u = atmosphere.uniforms;
  const noiseTex = texture(textures.noise);
  const lampWarm = C(0xffd3a0);
  // River band (true world z, shifted to scene space each frame) so the far ground opens over the water.
  const river = { band: g(new THREE.Vector2(1e9, 1e9)) };

  // ------------------------------------------------------------------ buildings
  function makeBuilding() {
    const m = new THREE.MeshStandardNodeMaterial();
    const fac = attribute('aFacade', 'vec4');     // u along wall, v height, wall width, style
    const bld = attribute('aBld', 'vec4');        // seed, floor height, bay width, lit share
    const base = attribute('aColor', 'vec3');
    const style = floor(fac.w.add(0.5));
    const isStyle = (s) => abs(style.sub(s)).lessThan(0.5);
    const seed = floor(bld.x.mul(997).add(0.5));
    const floorH = bld.y, bayW = bld.z;
    const st = fac.xy;
    const cellF = st.div(vec2(bayW, floorH)).toVar();
    const cell = floor(cellF);
    const f = fract(cellF);
    const w = fwidth(cellF).mul(0.75).add(0.002).toVar();
    const roof = normalWorldGeometry.y.greaterThan(0.5);

    // Window openings per style (x across the bay, y up the floor).
    const winGlass = band(f.x, 0.035, 0.965, w.x).mul(band(f.y, 0.26, 0.97, w.y));
    const winApt = band(f.x, 0.1, 0.9, w.x).mul(band(f.y, 0.36, 0.9, w.y));
    const winShop = band(f.x, 0.14, 0.86, w.x).mul(band(f.y, 0.3, 0.84, w.y));
    const winOffice = band(f.x, 0.2, 0.8, w.x).mul(band(f.y, 0.08, 0.93, w.y));
    const winPlain = band(f.x, 0.28, 0.72, w.x).mul(band(f.y, 0.36, 0.78, w.y));
    // Shopfronts: the ground floor of shops and podiums is nearly all glass.
    const ground = cell.y.lessThan(0.5);
    const storefront = band(f.x, 0.04, 0.96, w.x).mul(band(f.y, 0.04, 0.78, w.y));
    let win = select(isStyle(0), winGlass, select(isStyle(1), winApt, select(isStyle(2), winShop, select(isStyle(3), winOffice, winPlain))));
    win = select(ground.and(isStyle(2).or(isStyle(0))), storefront, win);
    win = select(roof, float(0), win).toVar();

    // Apartment balconies: a pale band of railing under each row of windows, and unit walls every two bays.
    const rail = isStyle(1).and(roof.not()).select(band(f.y, 0.04, 0.3, w.y), float(0));
    // Office fins stand proud and catch the light.
    const fin = isStyle(3).and(roof.not()).select(float(1).sub(band(f.x, 0.16, 0.84, w.x)), float(0));

    const p = positionWorld;
    const grime = noiseTex.sample(vec2(p.x.add(p.z), p.y.mul(0.15)).div(23)).g.sub(0.5);
    const blotch = noiseTex.sample(p.xz.add(vec2(p.y.mul(0.7), 0)).div(41)).r.sub(0.5);
    const wall0 = base.mul(grime.mul(0.32).add(1)).mul(blotch.mul(0.2).add(1));
    const wall1 = mix(wall0, wall0.mul(1.18).add(0.03), rail);
    const wall2 = mix(wall1, wall1.mul(1.12), fin);
    // A little darker where the walls meet the pavement.
    const wall = wall2.mul(smoothstep(0.0, 2.5, st.y).mul(0.25).add(0.75));
    const roofCol = C(0x77746d).mul(noiseTex.sample(p.xz.div(19)).r.mul(0.5).add(0.75));

    // Glass: towers carry a tinted mirror, everything else darker panes.
    const hWin = hash21(cell.add(vec2(seed.mul(0.113), seed.mul(0.071))));
    const hWin2 = hash21(cell.mul(1.37).add(vec2(seed.mul(0.29), 3.1)));
    const tint = select(isStyle(0), mix(C(0x4c6a7d), C(0x6a7b78), fract(seed.mul(0.137))), mix(C(0x1c2328), C(0x2b3034), hWin2));
    const pane = tint.mul(hWin.sub(0.5).mul(0.18).add(1));

    m.colorNode = select(roof, roofCol, mix(wall, pane, win));
    m.metalnessNode = select(roof, float(0), mix(float(0.02), select(isStyle(0), float(0.78), float(0.35)), win));
    m.roughnessNode = select(roof, float(0.92), mix(float(0.82), select(isStyle(0), float(0.05), float(0.12)).add(hWin2.mul(0.06)), win));

    // Night: rooms light one by one as the sky darkens; offices whole floors at a time.
    const hFloor = hash21(vec2(cell.y.mul(1.7), seed.mul(0.31)));
    const officey = isStyle(0).or(isStyle(3));
    const pick = select(officey, hFloor.mul(0.7).add(hWin.mul(0.3)), hWin);
    const on = step(pick, bld.w).mul(smoothstep(hWin2.mul(0.7), hWin2.mul(0.7).add(0.15), u.lamps));
    const warm = mix(C(0xffb468), C(0xffd9a6), hWin2);
    const cool = mix(C(0xdfe9ff), C(0xfff3dc), hWin2);
    const colour = select(officey, cool, select(hWin2.greaterThan(0.86), C(0xb9d4ff), warm));
    // soft pools of light inside the room, never a flat slab
    const room = noiseTex.sample(st.div(vec2(5.3, 3.1)).add(vec2(hWin, hWin2))).r.mul(0.9).add(0.45);
    const shopGlow = select(ground.and(isStyle(2).or(isStyle(0))), float(2.4), float(1));
    const level = hash21(cell.add(vec2(5.1, seed.mul(0.017)))).mul(0.9).add(0.35);
    const night = colour.mul(win).mul(on).mul(room).mul(level).mul(shopGlow).mul(select(officey, float(0.42), float(0.62)));
    // By day the panes mirror the sky (and the glow of the low sun), strongest at a glancing angle.
    const view = normalize(positionWorld.sub(cameraPosition));
    const nw = normalWorldGeometry;
    const refl0 = reflect(view, nw);
    const refl = vec3(refl0.x, abs(refl0.y).mul(0.8).add(0.04), refl0.z);
    const cosT = max(dot(view.negate(), nw), 0);
    const fres = float(0.06).add(float(0.94).mul(pow(float(1).sub(cosT), 4)));
    const mirror = select(isStyle(0), float(0.75), float(0.3));
    const skyGlass = atmosphere.skyReflect(refl).mul(fres).mul(mirror).mul(win).mul(float(1).sub(on.mul(0.85)));
    m.emissiveNode = night.add(skyGlass);
    return m;
  }

  // ------------------------------------------------------------------ the ground: avenue, pavements, lots
  function makeGround() {
    const m = new THREE.MeshStandardNodeMaterial();
    const r = attribute('aRoad', 'vec4');         // u across, along, kind, signed distance to the nearest cross street
    const ru = r.x, along = r.y, kind = floor(r.z.add(0.5)), dStreet = r.w;
    const isK = (k) => abs(kind.sub(k)).lessThan(0.5);
    const p = positionWorld;
    const au = abs(ru);
    const wu = fwidth(ru).add(0.004).toVar();
    const wa = fwidth(along).add(0.004).toVar();

    const n1 = noiseTex.sample(p.xz.div(37)).r.sub(0.5);
    const n2 = noiseTex.sample(p.xz.div(5.3)).g.sub(0.5);
    const n3 = noiseTex.sample(p.xz.div(0.9)).b.sub(0.5);

    // Asphalt: patched, polished in the wheel tracks.
    const laneF = fract(au.sub(MEDIAN).div(LANE_W));
    const tracks = band(laneF, 0.18, 0.34, 0.02).add(band(laneF, 0.66, 0.82, 0.02)).mul(select(au.greaterThan(MEDIAN), float(1), float(0)));
    const asphalt = C(0x3a3b3d).mul(n1.mul(0.35).add(1)).mul(n2.mul(0.25).add(1)).mul(n3.mul(0.3).add(1)).mul(float(1).sub(tracks.mul(0.12)));

    // Paint on the avenue.
    const inJunction = abs(dStreet).lessThan(CROSS_HALF + 0.6);
    const yellow = band(au, 0.08, 0.24, wu).mul(inJunction.not());
    let white = float(0);
    for (let k = 1; k < LANES; k++) {
      const x = MEDIAN + k * LANE_W;
      white = white.add(band(au, x - 0.075, x + 0.075, wu).mul(step(fract(along.div(15)), 0.4)));
    }
    white = white.add(band(au, ROAD_HALF - 0.42, ROAD_HALF - 0.27, wu));
    white = white.mul(inJunction.not());
    const ad = abs(dStreet);
    const zebra = band(ad, CROSS_HALF + 1.2, CROSS_HALF + 5.2, wa).mul(step(fract(ru.div(1.1)), 0.5)).mul(au.lessThan(ROAD_HALF - 0.5)).mul(au.greaterThan(0.4));
    // stop lines only on the side where traffic meets the junction
    const approaching = select(ru.lessThan(0), dStreet.lessThan(0), dStreet.greaterThan(0));
    const stop = band(ad, CROSS_HALF + 6.0, CROSS_HALF + 6.45, wa).mul(au.greaterThan(MEDIAN)).mul(au.lessThan(ROAD_HALF - 0.3)).mul(approaching);
    const avenuePaint = white.add(zebra).add(stop).min(1);

    // Cross streets: a centre line and a zebra in line with the avenue's pavement.
    const crossYellow = band(au, 0.06, 0.2, wu).mul(along.greaterThan(ROAD_HALF + 7));
    const crossZebra = band(along, ROAD_HALF + 1.5, ROAD_HALF + 5.5, wa).mul(step(fract(ru.div(1.1)), 0.5)).mul(au.lessThan(CROSS_HALF - 0.6));
    const crossEdge = band(au, CROSS_HALF - 0.4, CROSS_HALF - 0.27, wu).mul(along.greaterThan(ROAD_HALF + 6));

    const paintWear = smoothstep(-0.35, 0.1, n2.add(n3.mul(0.6)));
    const whitePaint = C(0xd8d5cc);
    const yellowPaint = C(0xd9a630);
    const isAvenue = isK(0), isCross = isK(3);
    const paintW = select(isAvenue, avenuePaint, select(isCross, crossZebra.add(crossEdge).min(1), float(0))).mul(paintWear);
    const paintY = select(isAvenue, yellow, select(isCross, crossYellow, float(0))).mul(paintWear);
    const road = mix(mix(asphalt, whitePaint, paintW), yellowPaint, paintY);

    // Pavements: small grey pavers with a line of tactile yellow along the kerb at crossings.
    const pv = vec2(ru, along).div(vec2(0.45, 0.9));
    const pf = fract(pv);
    const pw = fwidth(pv).add(0.01);
    const joints = float(1).sub(band(pf.x, 0.04, 0.96, pw.x).mul(band(pf.y, 0.03, 0.97, pw.y)));
    const paverTone = hash21(floor(pv)).sub(0.5);
    const walk = C(0x9b968d).mul(paverTone.mul(0.16).add(1)).mul(n1.mul(0.3).add(1)).mul(float(1).sub(joints.mul(0.28)));
    const kerb = C(0xb2aea5).mul(n2.mul(0.25).add(1));
    const tiles = fract(p.xz.div(2.4));
    const plazaJ = float(1).sub(band(tiles.x, 0.02, 0.98, 0.01).mul(band(tiles.y, 0.02, 0.98, 0.01)));
    const plaza = C(0x8e8b84).mul(n1.mul(0.4).add(1)).mul(float(1).sub(plazaJ.mul(0.2)));
    const lawn = mix(C(0x5f6536), C(0x8a7a3a), noiseTex.sample(p.xz.div(29)).g).mul(n3.mul(0.35).add(1));
    const park = mix(C(0x4e5a2e), C(0x7d6c34), noiseTex.sample(p.xz.div(61)).r).mul(n3.mul(0.35).add(1));
    const concrete = C(0x8d8a83).mul(n1.mul(0.3).add(1));

    const colour = select(isAvenue.or(isCross), road,
      select(isK(1), walk, select(isK(2), kerb, select(isK(4), plaza, select(isK(5), lawn, select(isK(6), park, concrete))))));
    m.colorNode = colour;
    const grass = isK(5).or(isK(6));
    m.roughnessNode = select(isAvenue.or(isCross), float(0.86).sub(tracks.mul(0.12)).sub(paintW.mul(0.2)), select(grass, float(0.95), float(0.88)));

    // Street lamps: a pool of warm light under each head, both sides, staggered.
    const pool = Fn(([lu]) => {
      const sideA = fract(along.div(LAMP_SPACING)).sub(0.5).mul(LAMP_SPACING);
      const sideB = fract(along.div(LAMP_SPACING).add(0.5)).sub(0.5).mul(LAMP_SPACING);
      const dA = vec2(sideA, ru.add(lu));
      const dB = vec2(sideB, ru.sub(lu));
      const sharp = exp(dot(dA, dA).mul(-1 / 70)).add(exp(dot(dB, dB).mul(-1 / 70)));
      const wide = exp(dot(dA, dA).mul(-1 / 420)).add(exp(dot(dB, dB).mul(-1 / 420)));
      return sharp.mul(0.9).add(wide.mul(0.35));
    });
    const onAvenueLine = isAvenue.or(isK(1)).or(isK(2));
    const avenuePool = select(onAvenueLine, pool(float(ROAD_HALF - 1.3)), float(0));
    // cross streets carry their own lamps every 30 m on one side
    const crossPool = select(isCross.or(isK(8)), exp(vec2(fract(along.div(30)).sub(0.5).mul(30), ru.sub(CROSS_HALF - 1)).length().pow(2).mul(-1 / 90)), float(0));
    m.emissiveNode = colour.mul(lampWarm).mul(avenuePool.add(crossPool)).mul(u.lamps).mul(1.6);
    return m;
  }

  /** The endless ground under and beyond the blocks: the city fabric fading into haze. */
  function makeFarGround() {
    const m = new THREE.MeshStandardNodeMaterial();
    const p = positionWorld;
    const n1 = noiseTex.sample(p.xz.div(97)).r.sub(0.5);
    const n2 = noiseTex.sample(p.xz.div(13)).g.sub(0.5);
    m.colorNode = C(0x5c5a55).mul(n1.mul(0.4).add(1)).mul(n2.mul(0.3).add(1));
    m.roughnessNode = float(0.95);
    // Opens over the river.
    const inRiver = p.z.greaterThan(river.band.x).and(p.z.lessThan(river.band.y));
    m.positionNode = positionLocal;
    m.maskNode = inRiver.not();
    return m;
  }

  // ------------------------------------------------------------------ street furniture (vertex coloured)
  function makeProps() {
    const m = new THREE.MeshStandardNodeMaterial();
    const col = attribute('aColor', 'vec3');
    const pr = attribute('aProp', 'vec4');        // glow kind, roughness, metalness, phase
    const kind = floor(pr.x.add(0.5));
    const isK = (k) => abs(kind.sub(k)).lessThan(0.5);
    m.colorNode = col;
    m.roughnessNode = pr.y;
    m.metalnessNode = pr.z;
    const blink = step(0.5, fract(time.mul(0.75).add(pr.w)));
    // Traffic signals: every head runs the same cycle, the avenue mostly green. aProp.w = which lamp (0 green, 1 amber, 2 red).
    const cycle = fract(time.div(34));
    const sig = floor(pr.w.add(0.5));
    const litNow = select(sig.lessThan(0.5), cycle.lessThan(0.72),
      select(sig.lessThan(1.5), cycle.greaterThanEqual(0.72).and(cycle.lessThan(0.8)), cycle.greaterThanEqual(0.8)));
    const glow = select(isK(1), lampWarm.mul(u.lamps.mul(9).add(0.05)),
      select(isK(2), C(0xff2a1a).mul(blink).mul(u.lamps.mul(30).add(2)),
        select(isK(3), col.mul(select(litNow, float(14), float(0.04))),
          select(isK(4), col.mul(u.lamps.mul(2.2).add(0.12)), vec3(0)))));
    m.emissiveNode = glow;
    return m;
  }

  // ------------------------------------------------------------------ leaves (cut-out cards)
  function makeLeaves(leafTexture) {
    const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, alphaTest: 0.45 });
    const col = attribute('aColor', 'vec3');
    const t = texture(leafTexture, uv());
    m.colorNode = t.rgb.mul(col);
    m.opacityNode = t.a;
    m.roughnessNode = float(0.8);
    // Sunlight through the canopy: the gold of ginkgo leaves glows a little against the sun.
    const toward = max(dot(normalize(p_view()), u.sunDir), 0);
    m.emissiveNode = col.mul(t.rgb).mul(u.sunColor).mul(pow(toward, 4).mul(0.35)).mul(u.sunVisible);
    return m;
  }
  const p_view = () => positionWorld.sub(cameraPosition);

  // ------------------------------------------------------------------ shop signs
  function makeSigns(atlas) {
    const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
    const t = texture(atlas, uv());
    const sg = attribute('aSign', 'vec4');        // flicker phase, brightness, -, -
    m.colorNode = t.rgb;
    m.roughnessNode = float(0.45);
    const flick = select(fract(sg.x.mul(13.1)).greaterThan(0.97), step(0.2, fract(time.mul(3.1).add(sg.x.mul(7)))), float(1));
    m.emissiveNode = t.rgb.mul(u.lamps.mul(2.6).add(0.18)).mul(sg.y).mul(flick);
    return m;
  }

  // ------------------------------------------------------------------ the river
  function makeWater() {
    const m = new THREE.MeshStandardNodeMaterial();
    const nrm = texture(textures.normal);
    const p = positionWorld;
    const t = time.mul(0.018);
    const a = nrm.sample(p.xz.div(23).add(vec2(t, t.mul(0.6)))).xy.sub(0.5);
    const b = nrm.sample(p.xz.div(7.1).sub(vec2(t.mul(1.7), t.mul(0.4)))).xy.sub(0.5);
    const slope = a.mul(0.5).add(b.mul(0.35));
    const n = normalize(vec3(slope.x.negate(), 1, slope.y.negate()));
    const view = normalize(p.sub(cameraPosition));
    const r0 = reflect(view, n);
    const r = vec3(r0.x, abs(r0.y), r0.z);
    const cosT = max(dot(view.negate(), n), 0);
    const fres = float(0.02).add(float(0.98).mul(pow(float(1).sub(cosT), 5)));
    const sky = atmosphere.skyReflect(r);
    // City lights broken into long shimmering streaks after dark.
    const streak = noiseTex.sample(vec2(p.x.div(9), p.z.div(0.6)).add(vec2(0, t.mul(20)))).b;
    const lights = smoothstep(0.72, 0.9, streak).mul(u.lamps).mul(smoothstep(30, 300, length(p.sub(cameraPosition))));
    m.colorNode = C(0x1e2a2c);
    m.roughnessNode = float(1);
    m.metalnessNode = float(0);
    m.emissiveNode = sky.mul(fres.mul(0.85).add(0.06)).add(C(0xffc27a).mul(lights).mul(1.2));
    return m;
  }

  const leafTexture = createLeafTexture();
  return {
    river,
    building: makeBuilding(),
    ground: makeGround(),
    farGround: makeFarGround(),
    props: makeProps(),
    leaves: makeLeaves(leafTexture),
    water: makeWater(),
    makeSigns,
  };
}

/** A sheet of fan-shaped ginkgo leaves, white-ish so a vertex colour tints it, with alpha. */
function createLeafTexture() {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  x.clearRect(0, 0, size, size);
  let s = 7;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < 520; i++) {
    const cx = size * (0.08 + rnd() * 0.84), cy = size * (0.08 + rnd() * 0.84);
    const dx = cx / size - 0.5, dy = cy / size - 0.5;
    if (dx * dx + dy * dy > 0.2) continue;
    const r = 9 + rnd() * 11;
    const ang = rnd() * Math.PI * 2;
    const tone = 170 + Math.floor(rnd() * 85);
    x.save();
    x.translate(cx, cy);
    x.rotate(ang);
    x.fillStyle = `rgb(${tone},${tone},${Math.floor(tone * (0.82 + rnd() * 0.18))})`;
    x.beginPath();
    x.moveTo(0, 0);
    x.arc(0, 0, r, -Math.PI * 0.85, -Math.PI * 0.15);
    x.closePath();
    x.fill();
    x.strokeStyle = `rgba(90,80,50,0.5)`;
    x.lineWidth = 1;
    x.beginPath(); x.moveTo(0, 0); x.lineTo(0, r * 0.45); x.stroke();
    x.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  return tex;
}
