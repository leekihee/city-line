// Small math helpers shared by the main thread and the chunk workers.
export const PI = Math.PI;
export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const saturate = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) => saturate((v - a) / (b - a));
/** GLSL-style smoothstep. Also works with edge0 > edge1 (falling edge). */
export const smoothstep = (e0, e1, v) => {
  const t = saturate((v - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
export const smootherstep = (e0, e1, v) => {
  const t = saturate((v - e0) / (e1 - e0));
  return t * t * t * (t * (t * 6 - 15) + 10);
};
/** 1 inside [a, b], easing to 0 over `fade` metres outside. */
export const bandEnvelope = (v, a, b, fade) => smoothstep(a - fade, a, v) * (1 - smoothstep(b, b + fade, v));
export const deg = (d) => (d * Math.PI) / 180;
/** sRGB byte hex to linear RGB triple (vertex colours are interpreted as linear). */
export const lin = (hex) => {
  const c = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map((v) => v / 255);
  return c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
};
export const mix3 = (out, a, b, t) => {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
};
