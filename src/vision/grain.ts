/**
 * Reads the direction of a flat object from everything printed on it and around it:
 * its edges, ruled lines, text, a spiral binding. Works for any colour of paper,
 * card, notebook or box, because a held rectangle has nearly all its detail running
 * in two directions at right angles.
 */
import type { Point } from './types';

export interface Zone {
  center: Point;
  angle: number;
  w: number;
  h: number;
}

const DEG = Math.PI / 180;
/** Limits for the brightness change that counts as camera grain; the real level is measured. */
const NOISE_MIN = 2;
const NOISE_MAX = 9;
const PER_DEGREE = 2;

/** Blurs one patch, which removes grain and the pixel steps that would skew shallow angles. */
function soften(lum: Uint8Array, width: number, x0: number, y0: number, w: number, h: number): Float32Array {
  const rows = new Float32Array(w * h), out = new Float32Array(w * h);
  const at = (v: number, max: number) => (v < 0 ? 0 : v > max ? max : v);
  for (let y = 0; y < h; y++) {
    const from = (y0 + y) * width + x0;
    for (let x = 0; x < w; x++) {
      const a = lum[from + at(x - 2, w - 1)], b = lum[from + at(x - 1, w - 1)], c = lum[from + x];
      const d = lum[from + at(x + 1, w - 1)], e = lum[from + at(x + 2, w - 1)];
      rows[y * w + x] = (a + e + 4 * (b + d) + 6 * c) / 16;
    }
  }
  for (let y = 0; y < h; y++) {
    const a = at(y - 2, h - 1) * w, b = at(y - 1, h - 1) * w, c = y * w, d = at(y + 1, h - 1) * w, e = at(y + 2, h - 1) * w;
    for (let x = 0; x < w; x++) out[c + x] = (rows[a + x] + rows[e + x] + 4 * (rows[b + x] + rows[d + x]) + 6 * rows[c + x]) / 16;
  }
  return out;
}

/** Best angle within `reach` of `zone.angle`, or null if nothing stands out. */
export function findGrain(lum: Uint8Array, width: number, height: number, zone: Zone, reach: number): number | null {
  const c = Math.cos(zone.angle), s = Math.sin(zone.angle);
  const halfW = zone.w / 2, halfH = zone.h / 2;
  const boundX = Math.abs(halfW * c) + Math.abs(halfH * s), boundY = Math.abs(halfW * s) + Math.abs(halfH * c);
  const x0 = Math.max(2, Math.ceil(zone.center.x - boundX)), x1 = Math.min(width - 3, Math.floor(zone.center.x + boundX));
  const y0 = Math.max(2, Math.ceil(zone.center.y - boundY)), y1 = Math.min(height - 3, Math.floor(zone.center.y + boundY));

  const pw = x1 - x0 + 3, ph = y1 - y0 + 3;
  if (pw < 12 || ph < 12) return null;
  const patch = soften(lum, width, x0 - 1, y0 - 1, pw, ph);
  const room = pw * ph;
  const strengths = new Float32Array(room), turns = new Float32Array(room);
  const levels = new Uint32Array(64);
  let area = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - zone.center.x, dy = y - zone.center.y;
      if (Math.abs(dx * c + dy * s) > halfW || Math.abs(-dx * s + dy * c) > halfH) continue;
      const i = (y - y0 + 1) * pw + x - x0 + 1;
      const a = patch[i - pw - 1], b = patch[i - pw], d = patch[i - pw + 1];
      const e = patch[i - 1], f = patch[i + 1];
      const g = patch[i + pw - 1], h = patch[i + pw], k = patch[i + pw + 1];
      // Scharr gradient: keeps its direction accurate at every angle.
      const gx = (3 * (d + k - a - g) + 10 * (f - e)) / 32;
      const gy = (3 * (g + k - a - d) + 10 * (h - b)) / 32;
      const strength = Math.hypot(gx, gy) * 2;
      // Fold onto 0..90 degrees, so all four sides vote together.
      let turn = (Math.atan2(gy, gx) - zone.angle) / DEG % 90;
      if (turn < 0) turn += 90;
      strengths[area] = strength;
      turns[area++] = turn;
      levels[Math.min(63, Math.floor(strength * 4))]++;
    }
  }
  if (area < 400) return null;

  // Most of any surface is plain, so the typical change is the camera's own grain.
  let typical = 0;
  for (let sum = 0; typical < 63 && sum < area * 0.45; typical++) sum += levels[typical];
  const noise = Math.min(NOISE_MAX, Math.max(NOISE_MIN, typical * 0.65));
  const strong = noise * 6.5; // stops bold edges from drowning out faint ruled lines
  const bins = new Float32Array(90 * PER_DEGREE);
  let total = 0;
  for (let i = 0; i < area; i++) {
    if (strengths[i] < noise) continue;
    const weight = Math.min(strengths[i], strong) - noise * 0.6;
    bins[Math.min(bins.length - 1, Math.floor(turns[i] * PER_DEGREE))] += weight;
    total += weight;
  }
  if (total < area * noise * 0.06) return null;

  const n = bins.length, spread = 3 * PER_DEGREE;
  let bestMass = 0, best = 0;
  const limit = Math.round((reach / DEG) * PER_DEGREE);
  for (let k = -limit; k <= limit; k++) {
    let mass = 0;
    for (let j = -spread; j <= spread; j++) mass += bins[(k + j + n * 2) % n] * (1 - Math.abs(j) / (spread + 1));
    if (mass > bestMass) { bestMass = mass; best = k; }
  }
  // Random clutter puts under 4% of its weight here.
  if (bestMass < total * 0.13 || Math.abs(best) === limit) return null;

  let sum = 0, moment = 0;
  for (let j = -spread; j <= spread; j++) {
    const v = bins[(best + j + n * 2) % n];
    sum += v;
    moment += v * (best + j + 0.5);
  }
  return zone.angle + (moment / sum / PER_DEGREE) * DEG;
}
