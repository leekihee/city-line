// The far country beyond the streamed terrain: four ridge lines painted into the sky itself, so they can
// never cut through the land, show a seam or run out, and the lake mirrors them for free.
//
// Each skyline is tiling noise read on a ring around the traveller. The ring's centre creeps along with
// the camera (slower for the farther ridges), which gives a gentle, believable parallax that never slides:
// the offset is wrapped on the CPU in double precision, so it stays exact hundreds of kilometres down the
// line and takes no notice of the floating origin.
//
// Each layer farther off stands a little higher, keeps less of its own colour and takes more of the air's,
// which is already warmer and brighter toward the sun. Mist lies at the foot of every ridge, so each crest
// stands out against the pale gap behind the one in front of it.
import * as THREE from 'three/webgpu';
import { If, float, abs, dot, max, mix, pow, exp, smoothstep, texture, normalize, vec2 } from 'three/tsl';
import { g } from './globals.js';

/**
 * ring: radius of the sampling ring in noise tiles; tile: metres of country one tile stands for;
 * drift: share of the camera's travel the ring follows; base and rise: crest elevation in radians;
 * air: how much of the haze colour the layer has taken on; woods: height of the tree line on its crest.
 */
export const RIDGE_LAYERS = [
  { ring: 0.52, tile: 9200, drift: 0.5, base: 0.040, rise: 0.038, air: 0.31, woods: 0.0030, at: [0.13, 0.71] },
  { ring: 0.60, tile: 11500, drift: 0.4, base: 0.056, rise: 0.046, air: 0.53, woods: 0.0017, at: [0.57, 0.23] },
  { ring: 0.46, tile: 15000, drift: 0.32, base: 0.071, rise: 0.056, air: 0.72, woods: 0, at: [0.31, 0.47] },
  { ring: 0.40, tile: 19000, drift: 0.26, base: 0.084, rise: 0.068, air: 0.86, woods: 0, at: [0.83, 0.05] },
];

/** No crest, with its woods, reaches this elevation. */
const HIGHEST = Math.max(...RIDGE_LAYERS.map((layer) => layer.base + layer.rise + layer.woods * 2)) + 0.004;

export function createFarRidges({ u, textures, sunFlat, hazeColor }) {
  const noise = texture(textures.noise);
  const shift = RIDGE_LAYERS.map((layer) => g(new THREE.Vector2(...layer.at)));

  /** Crest elevation (radians, close enough to the ray's y) of one layer toward flat direction h. */
  const crest = (i, h, toward) => {
    const layer = RIDGE_LAYERS[i];
    const p = h.mul(layer.ring).add(shift[i]).toVar();
    // A blurred mip for the farther ranges: no detail there that could crawl as the ring moves.
    const s = noise.sample(p).level(i < 2 ? 1.0 : 1.4).toVar();
    const broad = smoothstep(0.22, 0.8, s.r);
    const peaks = float(1).sub(abs(s.g.mul(2).sub(1)));
    const shape = broad.mul(0.78).add(peaks.mul(peaks).mul(0.22));
    // The ranges step down into a saddle under the sun, so the glow pours through the gap.
    const saddle = float(1).sub(exp(toward.sub(1).mul(16)).mul(0.46));
    const height = shape.mul(layer.rise).add(layer.base).mul(saddle).toVar();
    // Rounded crowns along the nearer crests; sampled in step with the ridge so they travel with it.
    // The mist below is measured from the bare crest, or every tree would draw a streak down through it.
    const serrated = layer.woods
      ? height.add(noise.sample(p.mul(7)).level(0.6).b.sub(0.45).mul(layer.woods * 2.2).mul(smoothstep(0.34, 0.62, s.g).mul(0.75).add(0.25)))
      : height;
    return { height, serrated, p };
  };

  /**
   * Lays the ridges over a sky colour. rd: unit view ray; sky: colour behind them; pixel: width of one
   * pixel in radians (for a soft one-pixel edge).
   */
  const paint = (rd, sky, pixel) => {
    const flat = normalize(rd.xz.add(vec2(1e-5, 0))).toVar();
    const toward = dot(flat, sunFlat).toVar();
    const nearSun = pow(max(toward, 0.0), 5).toVar();
    const air = hazeColor(rd).toVar();
    const mu = max(dot(rd, u.sunDir), 0).toVar();
    const el = rd.y.toVar();
    // Dark wooded hill colour before the air gets to it: warm earth by day, blue-black by night.
    const land = u.groundBounce.mul(0.42).add(u.fogAway.mul(0.07)).toVar();
    const colour = sky.toVar();
    // Most of the sky stands clear above every crest, so it pays for none of this.
    If(el.lessThan(HIGHEST), () => {
      for (let i = RIDGE_LAYERS.length - 1; i >= 0; i--) {
        const layer = RIDGE_LAYERS[i];
        const ridge = crest(i, flat, toward);
        const under = ridge.height.sub(el).toVar();
        const cover = smoothstep(pixel.negate(), pixel, ridge.serrated.sub(el));
        // The air thickens and lights up toward the sun, so the same ridge goes pale gold there.
        const amount = float(layer.air).add(nearSun.mul((1 - layer.air) * 0.42));
        // Woods, bare tops and gullies: broad patches on the two nearer ranges, fading with the air.
        const ground = i < 2
          ? land.mul(noise.sample(ridge.p.mul(5).add(vec2(el.mul(9.0), el.mul(-23.0)))).level(1.0).g.sub(0.5).mul(1.1).add(1))
          : land;
        const body = mix(ground, air, amount).toVar();
        // Mist pooled in the valley at its foot.
        const mist = air.mul(1.06).add(u.glow.mul(nearSun).mul(0.05));
        // Thinner at the foot of the nearest range, or it lies along the land's edge as one flat pale bar.
        const pooled = [0.46, 0.6, 0.72, 0.74][i];
        const patchy = noise.sample(ridge.p.mul(2.3).add(vec2(el.mul(5.0), el.mul(-11.0)))).level(1.2).r.mul(0.7).add(0.65);
        body.assign(mix(body, mist, smoothstep(0.003, 0.03 + i * 0.004, under).mul(pooled).mul(patchy).saturate()));
        // A breath of light along the crest where it stands against the sun.
        body.addAssign(u.glow.mul(u.glowStrength).mul(pow(mu, 22)).mul(exp(max(under, 0).mul(-420))).mul((1 - layer.air) * 0.42));
        // Nothing keeps its own colour at the horizon itself: it meets the fog on the far terrain.
        body.assign(mix(body, air, smoothstep(0.011, -0.002, el)));
        colour.assign(mix(colour, body, cover));
      }
    });
    return colour;
  };

  return {
    paint,
    /** Moves every ring with the camera. cameraTrue is the camera in true (unshifted) world metres. */
    follow(cameraTrue) {
      for (let i = 0; i < RIDGE_LAYERS.length; i++) {
        const layer = RIDGE_LAYERS[i];
        const x = (cameraTrue.x * layer.drift) / layer.tile + layer.at[0];
        const z = (cameraTrue.z * layer.drift) / layer.tile + layer.at[1];
        shift[i].value.set(x - Math.floor(x), z - Math.floor(z));
      }
    },
  };
}
