// The traffic signals at every junction. One clock drives both what the lamps show (in the props shader)
// and what the drivers and walkers do, so a car never runs a light that is lit red.
//
// Each junction runs the same 60 s cycle from its own offset:
//   avenue green · avenue amber · all red · cross street green (and the avenue's zebras walk) · cross amber · all red
// A loose green wave: each junction's offset is fixed when it is first asked for (as its stretch of city is
// built, far ahead), from when the hero would reach it at its cruising speed, aimed at early green for most
// and at the cross street's green for about one in five. Fixed once given, so the lamps (baked into the geometry) and the drivers
// always agree; a stop at a red only shifts the junctions that are built after it.
import { uniform } from 'three/tsl';

export const PERIOD = 60;
export const PHASE = { AV_AMBER: 0.55, ALL_RED_1: 0.6, CROSS_GREEN: 0.64, CROSS_AMBER: 0.9, ALL_RED_2: 0.95 };
export const OFFSET_STEPS = 64;
const WAVE_SPEED = 15;

/** Seconds of signal time; set once a frame. The shader reads it as a uniform. */
export const signalTime = uniform(0);

const hash = (x) => {
  const s = Math.sin(x * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
};

const hero = { z: 600, t: 0, speed: WAVE_SPEED };
const offsets = new Map();

/** Where the hero is now and how fast it means to go, for the offsets of junctions not yet given one. */
export function noteHero(z, t, cruise) {
  hero.z = z; hero.t = t; hero.speed = Math.max(5, cruise || WAVE_SPEED);
}

/** Offset of the junction at z, in steps of 1/OFFSET_STEPS of the cycle (an integer, so the shader agrees exactly). */
export function offsetFor(sz) {
  const key = Math.round(sz * 10);
  let o = offsets.get(key);
  if (o === undefined) {
    const arrive = (hero.t + (sz - hero.z) / hero.speed) / PERIOD;
    // phase on arrival: mostly early green; about one in five in the cross street's green, so the wait at
    // that red (8-17 s) has its traffic going past
    const h = hash(Math.round(sz));
    const aim = h < 0.8 ? (h / 0.8) * 0.4 : 0.72 + ((h - 0.8) / 0.2) * 0.14;
    const f = arrive - aim;
    o = Math.round((f - Math.floor(f)) * OFFSET_STEPS) % OFFSET_STEPS;
    offsets.set(key, o);
  }
  return o;
}

/** Fraction through the cycle at junction z. */
export function phaseAt(sz, t = signalTime.value) {
  const f = t / PERIOD - offsetFor(sz) / OFFSET_STEPS;
  return f - Math.floor(f);
}

/** 'green' | 'amber' | 'red' for avenue traffic (cross = false) or cross-street traffic (cross = true). */
export function lightAt(sz, cross = false, t = signalTime.value) {
  const p = phaseAt(sz, t);
  if (!cross) return p < PHASE.AV_AMBER ? 'green' : p < PHASE.ALL_RED_1 ? 'amber' : 'red';
  return p >= PHASE.CROSS_GREEN && p < PHASE.CROSS_AMBER ? 'green' : p >= PHASE.CROSS_AMBER && p < PHASE.ALL_RED_2 ? 'amber' : 'red';
}

/** Seconds since the walk phase across the avenue began, or -1 outside it. */
export function walkTime(sz, t = signalTime.value) {
  const p = phaseAt(sz, t);
  return p >= PHASE.CROSS_GREEN && p < PHASE.CROSS_AMBER ? (p - PHASE.CROSS_GREEN) * PERIOD : -1;
}
