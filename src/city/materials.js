// Every surface of the city: towers and their windows, the avenue and its paint, pavements, lawns, street
// furniture, shop signs, leaves and the river. All read the one atmosphere, so the windows light as the
// sky darkens and the lamp pools on the asphalt come up with the street lamps.
import * as THREE from 'three/webgpu';
import {
  Fn, attribute, vec2, vec3, vec4, float, floor, fract, sin, dot, mix, step, smoothstep, select, abs, max, min,
  positionWorld, normalWorldGeometry, texture, fwidth, exp, time, cameraPosition, normalize, reflect, pow, length,
  uniform, uv, positionLocal, cos, cross, transformNormalToView, mrt, PI, packNormalToRGB, normalView,
} from 'three/tsl';
import { lin } from '../core/math.js';
import {
  LANE_W, LANES, MEDIAN, ROAD_HALF, LAMP_SPACING, CROSS_HALF, WALK_OUT,
} from '../world/config.js';
import { g } from '../render/globals.js';
import { signalTime, PERIOD, PHASE, OFFSET_STEPS } from '../world/signals.js';

export const STYLE = { GLASS: 0, APARTMENT: 1, SHOP: 2, OFFICE: 3, PLAIN: 4, RIBBON: 5, BRICK: 6, PANEL: 7, BLANK: 8 };
export const GROUND = { AVENUE: 0, WALK: 1, KERB: 2, CROSS: 3, PLAZA: 4, LAWN: 5, PARK: 6, CONCRETE: 7, CROSSWALK: 8 };
export const GLOW = { NONE: 0, LAMP: 1, AVIATION: 2, SIGNAL: 3, SOFT: 4 };

const C = (hex) => vec3(...lin(hex));
const hash21 = (p) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453));
/** 1 inside [a, b] along f, with edges softened to one pixel. */
const band = (f, a, b, w) => smoothstep(float(a).sub(w), float(a).add(w), f).mul(smoothstep(float(b).add(w), float(b).sub(w), f));

export function createCityMaterials({ atmosphere, textures, ssr = false }) {
  const u = atmosphere.uniforms;
  const noiseTex = texture(textures.noise);
  const lampWarm = C(0xffd3a0);
  // River band (true world z, shifted to scene space each frame) so the far ground opens over the water.
  const river = { band: g(new THREE.Vector2(1e9, 1e9)) };
  // The avenue's direction near the camera (unit xz), for the lamp reflections on the wet road.
  const roadDir = g(new THREE.Vector2(0, 1));
  // Whether screen-space reflections are on: the analytic lamp streaks then give way a little.
  const ssrOn = g(0);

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

    // Window openings per style (x across the bay, y up the floor): [x0, x1, y0, y1] in cell units.
    const ground = cell.y.lessThan(0.5);
    const shopFront = ground.and(isStyle(2).or(isStyle(0)));
    // panel facades: one slot per bay, shifted floor by floor so the openings dance across the wall
    const slotX = hash21(vec2(cell.x.mul(0.71), floor(cell.y.mul(0.5)).add(seed.mul(0.37)))).mul(0.42).add(0.06);
    // BLANK: a windowless end wall (apartment gables), only its precast joints show
    const bounds = select(isStyle(8), vec4(-1, -1, -1, -1), select(shopFront, vec4(0.04, 0.96, 0.04, 0.78),
      select(isStyle(0), vec4(0.035, 0.965, 0.26, 0.97),
        select(isStyle(1), vec4(0.1, 0.9, 0.36, 0.9),
          select(isStyle(2), vec4(0.14, 0.86, 0.3, 0.84),
            select(isStyle(3), vec4(0.2, 0.8, 0.08, 0.93),
              select(isStyle(5), vec4(0.0, 1.0, 0.4, 0.88),
                select(isStyle(6), vec4(0.3, 0.7, 0.36, 0.8),
                  select(isStyle(7), vec4(slotX, slotX.add(0.42), 0.1, 0.94), vec4(0.28, 0.72, 0.36, 0.78))))))))));
    const winBox = (x0, x1, y0, y1) => band(f.x, x0, x1, w.x).mul(band(f.y, y0, y1, w.y));
    // an aluminium frame 7 cm wide inside each opening, and the reveal: the top of the opening in shade
    const fx = float(0.07).div(bayW), fy = float(0.07).div(floorH);
    const outer = winBox(bounds.x, bounds.y, bounds.z, bounds.w);
    const inner = winBox(bounds.x.add(fx), bounds.y.sub(fx), bounds.z.add(fy), bounds.w.sub(fy));
    const frame = select(roof, float(0), outer.sub(inner).max(0));
    const reveal = smoothstep(bounds.w.sub(float(0.35).div(floorH)), bounds.w.sub(fy), f.y).mul(0.55)
      .add(smoothstep(bounds.x.add(float(0.25).div(bayW)), bounds.x.add(fx), f.x).mul(0.25));
    const win = select(roof, float(0), inner).toVar();
    // Apartment balconies: a pale band of railing under each row of windows, and unit walls every two bays.
    const rail = isStyle(1).and(roof.not()).select(band(f.y, 0.04, 0.3, w.y), float(0));
    // Office fins stand proud and catch the light.
    const fin = isStyle(3).and(roof.not()).select(float(1).sub(band(f.x, 0.16, 0.84, w.x)), float(0));

    const p = positionWorld;
    const grime = noiseTex.sample(vec2(p.x.add(p.z), p.y.mul(0.15)).div(23)).g.sub(0.5);
    const blotch = noiseTex.sample(p.xz.add(vec2(p.y.mul(0.7), 0)).div(41)).r.sub(0.5);
    const wall0 = base.mul(grime.mul(0.32).add(1)).mul(blotch.mul(0.2).add(1));
    // brick: 23 cm stretchers in 7.5 cm courses, each brick its own shade, light mortar; soldier course lintels
    const course = floor(st.y.div(0.075));
    const brickU = st.x.div(0.23).add(course.mul(0.5));
    const brickId = vec2(floor(brickU), course);
    const mortar = float(1).sub(band(fract(brickU), 0.04, 0.96, fwidth(brickU)).mul(band(fract(st.y.div(0.075)), 0.1, 0.9, fwidth(st.y.div(0.075)))));
    const brickTone = hash21(brickId.add(seed)).sub(0.5).mul(0.35).add(1);
    const brickWall = mix(base.mul(brickTone), C(0xbdb5a6), mortar.mul(0.85)).mul(grime.mul(0.25).add(1));
    const lintel = isStyle(6).and(f.y.greaterThan(bounds.w)).and(f.y.lessThan(bounds.w.add(float(0.2).div(floorH))))
      .and(f.x.greaterThan(bounds.x.sub(0.03))).and(f.x.lessThan(bounds.y.add(0.03)));
    const wallB = select(isStyle(6), select(lintel, C(0xb7afa2), brickWall), wall0);
    // panel and ribbon facades: fine joints at every bay and floor
    const joint = float(1).sub(band(f.x, 0.012, 0.988, w.x).mul(band(f.y, 0.015, 0.985, w.y)));
    const wallP = select(isStyle(7).or(isStyle(5)), wallB.mul(float(1).sub(joint.mul(0.25))), select(isStyle(8), wallB.mul(float(1).sub(joint.mul(0.12))), wallB));
    const wall1 = mix(wallP, wallP.mul(1.18).add(0.03), rail);
    const wall2 = mix(wall1, wall1.mul(1.12), fin);
    // A little darker where the walls meet the pavement.
    const floorTone = hash21(vec2(cell.y.mul(0.37), seed.mul(0.21))).sub(0.5).mul(0.06).add(1);
    const wall = wall2.mul(smoothstep(0.0, 2.5, st.y).mul(0.25).add(0.75)).mul(floorTone).mul(u.wet.mul(-0.22).add(1));
    const roofCol = C(0x77746d).mul(noiseTex.sample(p.xz.div(19)).r.mul(0.5).add(0.75));

    // Glass: towers carry a tinted mirror, everything else darker panes.
    const hWin = hash21(cell.add(vec2(seed.mul(0.113), seed.mul(0.071))));
    const hWin2 = hash21(cell.mul(1.37).add(vec2(seed.mul(0.29), 3.1)));
    const tSel = fract(seed.mul(7.31));
    const towerTint = select(tSel.lessThan(0.3), mix(C(0x4c6a7d), C(0x5d7c8f), hWin2.mul(0.3)),
      select(tSel.lessThan(0.5), C(0x557a6c), select(tSel.lessThan(0.68), C(0x6f6352), select(tSel.lessThan(0.85), C(0x7d858c), C(0x2f4a66)))));
    const tint = select(isStyle(0).or(isStyle(5)), towerTint, mix(C(0x1c2328), C(0x2b3034), hWin2));
    const pane = tint.mul(hWin.sub(0.5).mul(0.18).add(1)).mul(0.4);

    const frameCol = select(isStyle(1).or(isStyle(2)).or(isStyle(6)), C(0xc9c9c4), select(isStyle(7), C(0x2a2c2e), C(0x6f7478)));
    m.colorNode = select(roof, roofCol, mix(mix(wall, pane, win), frameCol, frame));
    m.metalnessNode = select(roof, float(0), mix(mix(float(0.02), select(isStyle(0), float(0.7), float(0.25)), win), float(0.8), frame));
    m.roughnessNode = select(roof, float(0.92), mix(float(0.82), select(isStyle(0), float(0.05), float(0.1)).add(hWin2.mul(0.05)), win));

    // ---- the room behind each window (interior mapping): a box one bay wide, one floor high and a few
    // metres deep, traced from the eye, so walls, floor, ceiling and furniture shift with parallax.
    const view = normalize(positionWorld.sub(cameraPosition));
    const nw = normalWorldGeometry;
    const T = normalize(cross(nw, vec3(0, 1, 0)).add(vec3(1e-5, 0, 0)));
    const roomDepth = select(isStyle(1), float(5.5), float(7.5));
    const d = vec3(dot(view, T).div(bayW), view.y.div(floorH), max(dot(view, nw.negate()), 0.03).div(roomDepth));
    const eps = 1e-4;
    const dx = select(abs(d.x).lessThan(eps), float(eps), d.x);
    const dy = select(abs(d.y).lessThan(eps), float(eps), d.y);
    const tx = select(dx.greaterThan(0), float(1).sub(f.x).div(dx), f.x.negate().div(dx));
    const ty = select(dy.greaterThan(0), float(1).sub(f.y).div(dy), f.y.negate().div(dy));
    const tz = float(1).div(d.z);
    const tmin = min(min(tx, ty), tz);
    const hit = vec3(f.x, f.y, 0).add(d.mul(tmin));
    const onBack = tz.lessThanEqual(min(tx, ty));
    const onSide = tx.lessThan(min(ty, tz));
    const onFloor = ty.lessThan(min(tx, tz)).and(dy.lessThan(0));
    const wallC = mix(C(0xd9cfbd), C(0xb7c0c6), hWin2);
    const floorC = mix(C(0x6e5139), C(0x5b5d60), hWin);
    const ceilC = C(0xe8e6e0);
    // furniture silhouettes against the back wall: a sofa or a desk row, sometimes a tall shelf
    const officey = isStyle(0).or(isStyle(3)).or(isStyle(5)).or(isStyle(7));
    const deskRow = officey.and(hit.y.lessThan(0.3));
    const sofa = officey.not().and(hit.y.lessThan(0.3)).and(hit.x.greaterThan(hWin.mul(0.3).add(0.1))).and(hit.x.lessThan(hWin.mul(0.3).add(0.6)));
    const shelf = hit.y.lessThan(0.82).and(hit.x.greaterThan(0.78)).and(hWin2.lessThan(0.5));
    const furniture = onBack.and(deskRow.or(sofa).or(shelf));
    const surface = select(furniture, select(officey, C(0x3b3e42), C(0x4a3a30)),
      select(onBack, wallC, select(onSide, wallC.mul(0.82), select(onFloor, floorC, ceilC))));
    const depthShade = float(1).sub(hit.z.mul(0.5));
    const lightSpot = select(onFloor.or(onBack).or(onSide), exp(vec2(hit.x.sub(0.5), hit.z.sub(0.45)).dot(vec2(hit.x.sub(0.5), hit.z.sub(0.45))).mul(-6)).mul(0.9),
      exp(vec2(hit.x.sub(0.5), hit.z.sub(0.4)).dot(vec2(hit.x.sub(0.5), hit.z.sub(0.4))).mul(-22)).mul(3.5));
    // blinds drawn part-way in some windows
    const blindAt = hash21(cell.add(vec2(9.7, seed.mul(0.05)))).mul(0.5).add(0.45);
    const blind = hWin2.lessThan(select(officey, float(0.45), float(0.3))).and(f.y.greaterThan(blindAt));

    // Night: rooms light one by one as the sky darkens; offices whole floors at a time.
    const hFloor = hash21(vec2(cell.y.mul(1.7), seed.mul(0.31)));
    const pick = select(officey, hFloor.mul(0.7).add(hWin.mul(0.3)), hWin);
    const on = step(pick, bld.w).mul(smoothstep(hWin2.mul(0.7), hWin2.mul(0.7).add(0.15), u.lamps));
    const warm = mix(C(0xffb468), C(0xffd9a6), hWin2);
    const cool = mix(C(0xe6eeff), C(0xfff3dc), hWin2);
    const lampC = select(officey, cool, select(hWin2.greaterThan(0.86), C(0xc4dcff), warm));
    const shopGlow = select(ground.and(isStyle(2).or(isStyle(0))), float(2.2), float(1));
    const level = hash21(cell.add(vec2(5.1, seed.mul(0.017)))).mul(0.7).add(0.5);
    const lampLight = lampC.mul(on).mul(level).mul(shopGlow).mul(select(officey, float(0.55), float(0.7)));
    const dayLight = u.sunColor.mul(0.012).add(vec3(0.05, 0.055, 0.06)).mul(float(1).sub(u.lamps.mul(0.8)));
    const roomRad = surface.mul(depthShade).mul(lampLight.mul(lightSpot.add(0.45)).add(dayLight));
    const blindRad = C(0xd8d2c4).mul(lampLight.mul(0.7).add(dayLight.mul(1.4)));
    const inside = select(blind, blindRad, roomRad);

    // The panes mirror the sky (and the glow of the low sun), strongest at a glancing angle.
    const refl0 = reflect(view, nw);
    const refl = vec3(refl0.x, abs(refl0.y).mul(0.8).add(0.04), refl0.z);
    const cosT = max(dot(view.negate(), nw), 0);
    const fres = float(0.05).add(float(0.95).mul(pow(float(1).sub(cosT), 4)));
    const mirror = select(isStyle(0), float(0.72), select(isStyle(5), float(0.55), float(0.28)));
    const glassRefl = fres.mul(mirror).add(select(isStyle(0), float(0.12), select(isStyle(5), float(0.08), float(0.02))));
    const skyGlass = atmosphere.skyReflect(refl).mul(glassRefl);
    const throughGlass = inside.mul(float(1).sub(glassRefl).mul(select(isStyle(0), float(0.65), float(0.9))));
    m.emissiveNode = throughGlass.mul(float(1).sub(reveal)).add(skyGlass.mul(float(1).sub(reveal.mul(0.6)))).mul(win);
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
    const asphalt = C(0x4d4f52).mul(n1.mul(0.35).add(1)).mul(n2.mul(0.25).add(1)).mul(n3.mul(0.3).add(1)).mul(float(1).sub(tracks.mul(0.12)));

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
    const grass = isK(5).or(isK(6));
    const roughDry = select(isAvenue.or(isCross), float(0.86).sub(tracks.mul(0.12)).sub(paintW.mul(0.2)), select(grass, float(0.95), float(0.88)));

    // ---- rain: everything hard darkens and turns glossy; water stands in the dips, the wheel ruts and
    // the gutters, and the falling rain rings its surface.
    const wet = u.wet;
    const hard = select(grass, float(0.35), float(1));
    const pn = noiseTex.sample(p.xz.div(9.1)).r.mul(0.62).add(noiseTex.sample(p.xz.div(2.3)).g.mul(0.38));
    const gutter = smoothstep(ROAD_HALF - 1.1, ROAD_HALF - 0.15, au).mul(select(isAvenue, float(1), float(0)));
    const roadish = select(isAvenue.or(isCross), float(1), select(isK(1).or(isK(4)), float(0.55), float(0)));
    const puddle = smoothstep(0.6, 0.66, pn.add(tracks.mul(0.1)).add(gutter.mul(0.16)).add(wet.mul(0.05)))
      .mul(roadish).mul(smoothstep(0.35, 0.95, wet)).toVar();
    const wetness = wet.mul(hard);
    const colourWet = colour.mul(mix(float(1), float(0.5), wetness)).mul(mix(float(1), float(0.72), puddle));
    m.colorNode = colourWet;
    m.roughnessNode = mix(mix(roughDry, float(0.24), wetness), float(0.07), puddle);

    // rain rings: one drop per cell at a random moment, the ring spreading and fading
    const rings = Fn(([scale, seedOff]) => {
      const cp = p.xz.div(scale).add(seedOff);
      const id = floor(cp);
      const h = hash21(id);
      const centre = vec2(hash21(id.add(3.7)), hash21(id.add(9.1))).mul(0.5).add(0.25);
      const d = fract(cp).sub(centre);
      const dist = length(d).add(1e-4);
      const phase = fract(time.mul(h.mul(0.6).add(0.9)).add(h.mul(17)));
      const radius = phase.mul(0.42);
      const x = dist.sub(radius);
      const wave = sin(x.mul(46)).mul(smoothstep(0.07, 0.0, abs(x))).mul(float(1).sub(phase).pow(2));
      return d.div(dist).mul(wave);
    });
    const ripple = rings(float(0.55), vec2(0)).add(rings(float(0.37), vec2(4.3, 1.7))).mul(u.rain);
    const tilt = ripple.mul(mix(float(0.06), float(0.32), puddle)).mul(wetness);
    const nBase = normalWorldGeometry;
    const nRip = normalize(vec3(tilt.x.negate(), 1, tilt.y.negate()));
    const flat = nBase.y.greaterThan(0.5);
    const nWorld = select(flat, nRip, nBase);
    m.normalNode = transformNormalToView(nWorld);

    // what screen-space reflections may take from this surface (strength, roughness)
    if (ssr) m.mrtNode = mrt({ normal: vec4(packNormalToRGB(normalView), wetness.mul(roadish.mul(0.4).add(0.12)).add(puddle.mul(0.55)).mul(flat.select(float(1), float(0)))) });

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
    // park paths and courtyards: low lamps on a loose 26 m grid, each pool a little different
    const cellP = p.xz.div(26);
    const jitter = vec2(hash21(floor(cellP)), hash21(floor(cellP).add(7.3))).sub(0.5).mul(0.5);
    const dP = fract(cellP).sub(0.5).sub(jitter).mul(26);
    const lotPool = select(isK(4).or(isK(5)).or(isK(6)), exp(dot(dP, dP).mul(-1 / 12)).mul(hash21(floor(cellP).add(3.1)).mul(0.6).add(0.5)), float(0));

    // The lamp heads mirrored in the wet road: follow the reflected eye ray up to lamp height, find the
    // lamp nearest where it arrives on each side, and light this pixel by a sharp GGX lobe toward it.
    // At a glancing view the lobe stretches into the long streaks of a rainy night.
    const V = normalize(cameraPosition.sub(p));
    const Rr = reflect(V.negate(), nWorld);
    const HEAD = 9.25;
    const reach = float(HEAD).sub(p.y).div(max(Rr.y, 0.03));
    const across2 = vec2(roadDir.y, roadDir.x.negate());
    const qAlong = along.add(dot(Rr.xz, roadDir).mul(reach));
    const alpha = mix(float(0.16), float(0.055), puddle);
    const a2 = alpha.mul(alpha);
    const lampSpec = Fn(([offset, lu]) => {
      const k = floor(qAlong.sub(offset).div(LAMP_SPACING).add(0.5));
      const dA = k.mul(LAMP_SPACING).add(offset).sub(along);
      const dU = float(lu).sub(ru);
      const Lv = vec3(roadDir.x.mul(dA).add(across2.x.mul(dU)), float(HEAD).sub(p.y), roadDir.y.mul(dA).add(across2.y.mul(dU)));
      const dist2 = dot(Lv, Lv);
      const L = Lv.div(dist2.sqrt());
      const Hh = normalize(L.add(V));
      const nh = max(dot(nWorld, Hh), 0);
      const den = nh.mul(nh).mul(a2.sub(1)).add(1);
      const D = a2.div(den.mul(den).mul(PI));
      return D.div(dist2.mul(1 / 900).add(1));
    });
    const LU = ROAD_HALF - 1.3;
    const fresW = float(0.04).add(float(0.96).mul(pow(float(1).sub(max(V.y, 0)), 5)));
    const streaks = lampSpec(float(0), float(-LU)).add(lampSpec(float(LAMP_SPACING / 2), float(LU)))
      .mul(select(onAvenueLine, float(1), float(0))).mul(fresW).mul(wetness).mul(u.lamps)
      .mul(ssrOn.mul(-0.35).add(1)).mul(0.06);

    m.emissiveNode = colourWet.mul(lampWarm).mul(avenuePool.add(crossPool).add(lotPool.mul(0.8))).mul(u.lamps).mul(1.6)
      .add(colourWet.mul(vec3(0.05, 0.06, 0.09)).mul(u.lamps))
      .add(lampWarm.mul(streaks.min(40)));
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
    // Traffic signals, on the clock the drivers obey (world/signals.js). aProp.w packs the junction's offset,
    // whether the head faces the cross street, and which lamp: offset * 8 + cross * 4 + lamp (0 green, 1 amber, 2 red).
    const code = floor(pr.w.add(0.5));
    const off = floor(code.div(8));
    const crossHead = floor(code.sub(off.mul(8)).div(4));
    const sig = code.sub(off.mul(8)).sub(crossHead.mul(4));
    const cycle = fract(signalTime.div(PERIOD).sub(off.div(OFFSET_STEPS)));
    const inR = (a, b) => cycle.greaterThanEqual(a).and(cycle.lessThan(b));
    const greenNow = select(crossHead.greaterThan(0.5), inR(PHASE.CROSS_GREEN, PHASE.CROSS_AMBER), cycle.lessThan(PHASE.AV_AMBER));
    const amberNow = select(crossHead.greaterThan(0.5), inR(PHASE.CROSS_AMBER, PHASE.ALL_RED_2), inR(PHASE.AV_AMBER, PHASE.ALL_RED_1));
    const litNow = select(sig.lessThan(0.5), greenNow, select(sig.lessThan(1.5), amberNow, greenNow.or(amberNow).not()));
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
  function makeSigns(atlas, { cutout = false } = {}) {
    const m = new THREE.MeshStandardNodeMaterial({ side: cutout ? THREE.FrontSide : THREE.DoubleSide, alphaTest: cutout ? 0.4 : 0 });
    const t = texture(atlas, uv());
    if (cutout) m.opacityNode = t.a;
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
    const far = smoothstep(30, 300, length(p.sub(cameraPosition)));
    const lights = smoothstep(0.62, 0.88, streak).mul(u.lamps).mul(far);
    // the lit skyline mirrored low on the water: a warm band just under the horizon, broken by the ripples
    const skyline = pow(float(1).sub(abs(r.y).min(1)), 14).mul(u.lamps).mul(streak.mul(0.8).add(0.4));
    m.colorNode = C(0x18272d);
    m.roughnessNode = float(1);
    m.metalnessNode = float(0);
    m.emissiveNode = sky.mul(fres.mul(0.9).add(0.08)).add(C(0xffc27a).mul(lights).mul(2.4)).add(C(0xffb066).mul(skyline).mul(0.9));
    if (ssr) m.mrtNode = mrt({ normal: vec4(packNormalToRGB(normalView), fres.mul(0.7).add(0.15)) });
    return m;
  }

  const leafTexture = createLeafTexture();
  return {
    river,
    roadDir,
    ssrOn,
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
