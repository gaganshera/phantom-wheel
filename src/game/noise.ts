/** Small repeatable noise helpers used to generate the scenery. */
export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export function hash(x: number, y = 0): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 0..1, smooth. `wrap` makes it tile every `wrap` units. */
export function noise(x: number, y: number, wrap = 0): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const w = (v: number) => (wrap ? ((v % wrap) + wrap) % wrap : v);
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  return mix(
    mix(hash(w(ix), w(iy)), hash(w(ix + 1), w(iy)), u),
    mix(hash(w(ix), w(iy + 1)), hash(w(ix + 1), w(iy + 1)), u), v);
}

export function fbm(x: number, y: number, octaves = 4, wrap = 0): number {
  let sum = 0, gain = 0.5, total = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise(x + i * 17 * (wrap ? 0 : 1), y, wrap) * gain;
    total += gain;
    x *= 2; y *= 2; wrap *= 2; gain *= 0.5;
  }
  return sum / total;
}

/** A stream of random numbers from a seed. */
export function randomFrom(seed: number) {
  let n = 0;
  return () => hash(seed, n++);
}
