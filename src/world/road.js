// The avenue's centre line: x = X(z), level ground (y = 0). Arc length is tabulated so vehicles can be
// placed exactly. Long gentle bends; dead straight across rivers so the bridge runs true.
import { smoothstep, lerp } from '../core/math.js';
import { LAYOUT_BEGIN_Z } from './config.js';

const ARC_STEP = 1;
const X_STEP = 2;

export function createRoad(layout, noise) {
  const rawSlope = (z) => 0.07 * noise.noise1(z / 1400, 3) + 0.025 * noise.noise1(z / 520, 8);

  function slopeAt(z) {
    let slope = rawSlope(z);
    const river = layout.riverNear(z, 260);
    if (river) {
      const zc = (river.z0 + river.z1) / 2;
      const half = (river.z1 - river.z0) / 2;
      const w = smoothstep(half + 260, half + 40, Math.abs(z - zc));
      slope = lerp(slope, 0, w);
    }
    return slope;
  }

  const xs = [0];
  function ensureX(i) {
    while (xs.length <= i) {
      const z = LAYOUT_BEGIN_Z + (xs.length - 1) * X_STEP;
      xs.push(xs[xs.length - 1] + slopeAt(z + X_STEP / 2) * X_STEP);
    }
  }
  function X(z) {
    const f = Math.max(1, (z - LAYOUT_BEGIN_Z) / X_STEP);
    const i = Math.floor(f);
    ensureX(i + 2);
    const t = f - i;
    const p0 = xs[i - 1], p1 = xs[i], p2 = xs[i + 1], p3 = xs[i + 2];
    return p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
  }
  const slopeX = (z) => (X(z + 1) - X(z - 1)) / 2;

  const arc = [0];
  let lastX = X(LAYOUT_BEGIN_Z);
  function extendArc() {
    const z = LAYOUT_BEGIN_Z + arc.length * ARC_STEP;
    const x = X(z);
    arc.push(arc[arc.length - 1] + Math.hypot(x - lastX, ARC_STEP));
    lastX = x;
  }
  function sOfZ(z) {
    const f = Math.max(0, (z - LAYOUT_BEGIN_Z) / ARC_STEP);
    const i = Math.floor(f);
    while (arc.length <= i + 1) extendArc();
    return arc[i] + (arc[i + 1] - arc[i]) * (f - i);
  }
  function zOfS(s) {
    while (arc[arc.length - 1] <= s) extendArc();
    let lo = 0, hi = arc.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (arc[mid] <= s) lo = mid; else hi = mid;
    }
    const span = arc[hi] - arc[lo] || 1;
    return LAYOUT_BEGIN_Z + (lo + (s - arc[lo]) / span) * ARC_STEP;
  }

  /** Frame at depth z: position, unit forward tangent and unit +X-side normal (true world coords). */
  function frameZ(z, out = {}) {
    const dx = slopeX(z);
    const len = Math.hypot(dx, 1);
    out.z = z; out.x = X(z); out.y = 0;
    out.tx = dx / len; out.tz = 1 / len;
    out.sx = 1 / len; out.sz = -dx / len;
    out.heading = Math.atan2(dx, 1);
    return out;
  }
  function frameAt(s, out = {}) { frameZ(zOfS(s), out); out.s = s; return out; }

  /** World point at depth z, lateral offset u (along the +X-side normal), height y. */
  function point(z, u, y = 0, out = {}) {
    const dx = slopeX(z);
    const len = Math.hypot(dx, 1);
    out.x = X(z) + u / len;
    out.y = y;
    out.z = z - (u * dx) / len;
    return out;
  }

  return { X, slopeX, sOfZ, zOfS, frameAt, frameZ, point };
}
