/**
 * Follows how a held thing turns from one picture to the next, by matching small patches of it.
 * It does not matter what the thing is: a page, a cover, a box or two bare fists all have some
 * detail that moves along with the hands.
 */
import type { Point } from './types';

/** An upright or turned box in the picture to look for detail in. `held` marks the hands, which surely move with the object. `unsure` marks what may be only background: it is compared with the hands, never followed. */
export interface Patchwork { center: Point; angle: number; halfW: number; halfH: number; held: boolean; unsure?: boolean }
/** Movement since the last picture: a turn and a stretch about `about`, then a shift. */
export interface Motion { turn: number; stretch: number; about: Point; shift: Point; /** Share of patches that agree. */ agree: number; /** How widely the patches are spread, in pixels: a wide spread tells a turn more surely. */ spread: number }

/** `together` is the share of the area between the hands that moves with them, when that can be told. */
export interface Followed { motion: Motion; together: number | null }

interface Level { data: Float32Array; w: number; h: number }
const REACH = 4; // patches are 9 pixels wide
const LEVELS = 3;
const CELL = 11;

function half({ data, w, h }: Level): Level {
  const nw = w >> 1, nh = h >> 1, out = new Float32Array(nw * nh);
  for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
    const i = y * 2 * w + x * 2;
    out[y * nw + x] = (data[i] + data[i + 1] + data[i + w] + data[i + w + 1]) / 4;
  }
  return { data: out, w: nw, h: nh };
}

/** Lightly blurred copy, then smaller and smaller ones for following quick movement. */
function pyramid(lum: Uint8Array, w: number, h: number): Level[] {
  const soft = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    soft[i] = (4 * lum[i] + 2 * (lum[i - 1] + lum[i + 1] + lum[i - w] + lum[i + w]) + lum[i - w - 1] + lum[i - w + 1] + lum[i + w - 1] + lum[i + w + 1]) / 16;
  }
  const levels: Level[] = [{ data: soft, w, h }];
  while (levels.length < LEVELS) levels.push(half(levels[levels.length - 1]));
  return levels;
}

const sample = ({ data, w }: Level, x: number, y: number) => {
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
  return (data[i] * (1 - fx) + data[i + 1] * fx) * (1 - fy) + (data[i + w] * (1 - fx) + data[i + w + 1] * fx) * fy;
};

interface Pair { from: Point; to: Point; weight: number }

export class MotionTracker {
  private last: Level[] | null = null;

  /** Compares with the last picture. `guess` is where a point probably went. Returns null if too little can be followed. */
  update(lum: Uint8Array, w: number, h: number, areas: Patchwork[], guess: (p: Point) => Point): Followed | null {
    const now = pyramid(lum, w, h), last = this.last;
    this.last = now;
    if (!last || last[0].w !== w || last[0].h !== h || !areas.length) return null;
    const all: Pair[] = [];
    for (const { x, y, weight } of this.details(last[0], areas)) {
      const from = { x, y }, to = this.match(last, now, from, guess(from));
      if (to) all.push({ from, to, weight });
    }
    const pairs = all.filter((p) => p.weight >= 1), held = all.filter((p) => p.weight > 1), between = all.filter((p) => p.weight <= 1);
    const hands = held.length < 8 ? null : agreeOn(held);
    // One hand alone is too small to tell a turn by, so it needs the object's help.
    if (!hands || hands.agree < 0.5 || areas.filter((area) => area.held).length < 2) {
      const motion = pairs.length < 8 ? null : agreeOn(pairs);
      // A movement that leaves the hands behind belongs to the background.
      const along = motion ? held.filter(({ from, to }) => { const p = carry(motion, from); return Math.hypot(p.x - to.x, p.y - to.y) < 1.8; }).length : 0;
      return motion && (held.length < 6 || along > held.length / 2) ? { motion, together: null } : null;
    }
    // Does whatever is between the hands move with them? Only a real movement can tell.
    const told = between.filter(({ from }) => { const p = carry(hands, from); return Math.hypot(p.x - from.x, p.y - from.y) > 2; });
    const together = told.length < 5 ? null
      : told.filter(({ from, to }) => { const p = carry(hands, from); return Math.hypot(p.x - to.x, p.y - to.y) < 1.8; }).length / told.length;
    // More of the object steadies the reading, but clothes behind bare hands would spoil it.
    const whole = together !== null && together < 0.5 ? null : agreeOn(pairs);
    return { motion: whole && whole.agree > 0.5 ? whole : hands, together };
  }

  /** The most detailed spot in each cell of a grid laid over the areas. */
  private details(level: Level, areas: Patchwork[]) {
    const { data, w, h } = level, best = new Map<number, { x: number; y: number; score: number; weight: number }>();
    const edge = REACH + 3;
    for (const { center, angle, halfW, halfH, held, unsure } of areas) {
      const c = Math.cos(angle), s = Math.sin(angle), bx = Math.abs(halfW * c) + Math.abs(halfH * s), by = Math.abs(halfW * s) + Math.abs(halfH * c);
      const x1 = Math.min(w - edge, center.x + bx), y1 = Math.min(h - edge, center.y + by);
      for (let y = Math.max(edge, Math.ceil(center.y - by)); y < y1; y += 2) for (let x = Math.max(edge, Math.ceil(center.x - bx)); x < x1; x += 2) {
        const dx = x - center.x, dy = y - center.y;
        if (Math.abs(dx * c + dy * s) > halfW || Math.abs(dy * c - dx * s) > halfH) continue;
        let xx = 0, yy = 0, xy = 0;
        for (let j = -2; j <= 2; j += 2) for (let i = -2; i <= 2; i += 2) {
          const k = (y + j) * w + x + i, gx = data[k + 1] - data[k - 1], gy = data[k + w] - data[k - w];
          xx += gx * gx; yy += gy * gy; xy += gx * gy;
        }
        // Detail in two directions can be followed; a lone straight edge slides along itself.
        const score = (xx + yy) / 2 - Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy);
        if (score < 40) continue;
        const cell = Math.floor(y / CELL) * 1000 + Math.floor(x / CELL), known = best.get(cell);
        if (!known || (held && known.weight <= 1) || (score > known.score && held === known.weight > 1)) best.set(cell, { x, y, score, weight: held ? 3 : unsure ? 0.5 : 1 });
      }
    }
    const found = [...best.values()].sort((a, b) => b.score * b.weight - a.score * a.weight);
    // Bold clothes must not crowd out the finer detail of the hands.
    return [...found.filter((spot) => spot.weight >= 1).slice(0, 90), ...found.filter((spot) => spot.weight < 1).slice(0, 25)];
  }

  /** Finds where a patch went, from the coarsest copy to the finest. */
  private match(last: Level[], now: Level[], from: Point, guess: Point): Point | null {
    let dx = guess.x - from.x, dy = guess.y - from.y;
    for (let n = LEVELS - 1; n >= 0; n--) {
      const a = last[n], b = now[n], k = 1 / (1 << n), px = from.x * k, py = from.y * k, r = REACH;
      if (px < r + 2 || py < r + 2 || px > a.w - r - 3 || py > a.h - r - 3) continue;
      let u = dx * k, v = dy * k, xx = 0, yy = 0, xy = 0;
      const size = (2 * r + 1) ** 2, old = new Float32Array(size), gxs = new Float32Array(size), gys = new Float32Array(size);
      for (let j = -r, m = 0; j <= r; j++) for (let i = -r; i <= r; i++, m++) {
        const x = px + i, y = py + j;
        old[m] = sample(a, x, y);
        const gx = gxs[m] = (sample(a, x + 1, y) - sample(a, x - 1, y)) / 2, gy = gys[m] = (sample(a, x, y + 1) - sample(a, x, y - 1)) / 2;
        xx += gx * gx; yy += gy * gy; xy += gx * gy;
      }
      const det = xx * yy - xy * xy;
      if (det < 1) { if (n === 0) return null; continue; }
      for (let step = 0; step < 6; step++) {
        const x = px + u, y = py + v;
        if (x < r + 1 || y < r + 1 || x > b.w - r - 2 || y > b.h - r - 2) return null;
        // Allow for the light changing evenly across the patch.
        let mean = 0;
        const off = new Float32Array(size);
        for (let j = -r, m = 0; j <= r; j++) for (let i = -r; i <= r; i++, m++) mean += off[m] = old[m] - sample(b, x + i, y + j);
        mean /= size;
        let ex = 0, ey = 0;
        for (let m = 0; m < size; m++) { ex += (off[m] - mean) * gxs[m]; ey += (off[m] - mean) * gys[m]; }
        const su = (yy * ex - xy * ey) / det, sv = (xx * ey - xy * ex) / det;
        u += su; v += sv;
        if (su * su + sv * sv < 0.0009) break;
      }
      dx = u / k; dy = v / k;
    }
    const to = { x: from.x + dx, y: from.y + dy }, a = last[0], b = now[0], r = REACH;
    if (to.x < r + 1 || to.y < r + 1 || to.x > b.w - r - 2 || to.y > b.h - r - 2) return null;
    let miss = 0, mean = 0;
    for (let j = -r; j <= r; j += 2) for (let i = -r; i <= r; i += 2) mean += (sample(a, from.x + i, from.y + j) - sample(b, to.x + i, to.y + j)) / 25;
    for (let j = -r; j <= r; j += 2) for (let i = -r; i <= r; i += 2) miss += Math.abs(sample(a, from.x + i, from.y + j) - sample(b, to.x + i, to.y + j) - mean) / 25;
    return miss < 12 ? to : null;
  }
}

/** Turn and stretch that carry the weighted points across, by least squares. */
function fit(pairs: Pair[]): Motion | null {
  let sum = 0, fx = 0, fy = 0, tx = 0, ty = 0;
  for (const { from, to, weight: k } of pairs) { sum += k; fx += from.x * k; fy += from.y * k; tx += to.x * k; ty += to.y * k; }
  fx /= sum; fy /= sum; tx /= sum; ty /= sum;
  let dot = 0, cross = 0, size = 0;
  for (const { from, to, weight: k } of pairs) {
    const ax = from.x - fx, ay = from.y - fy, bx = to.x - tx, by = to.y - ty;
    dot += k * (ax * bx + ay * by); cross += k * (ax * by - ay * bx); size += k * (ax * ax + ay * ay);
  }
  if (size < 1) return null;
  return { turn: Math.atan2(cross, dot), stretch: Math.hypot(dot, cross) / size, about: { x: fx, y: fy }, shift: { x: tx - fx, y: ty - fy }, agree: 1, spread: Math.sqrt(size / sum) };
}

export function carry({ turn, stretch, about, shift }: Motion, p: Point): Point {
  const c = Math.cos(turn) * stretch, s = Math.sin(turn) * stretch, x = p.x - about.x, y = p.y - about.y;
  return { x: about.x + shift.x + x * c - y * s, y: about.y + shift.y + x * s + y * c };
}

/** The one movement most patches share. Patches on the background, or matched wrongly, are outvoted. */
function agreeOn(pairs: Pair[]): Motion | null {
  const all = pairs.reduce((sum, p) => sum + p.weight, 0);
  const near = (motion: Motion, limit: number) => pairs.filter(({ from, to }) => { const p = carry(motion, from); return (p.x - to.x) ** 2 + (p.y - to.y) ** 2 < limit * limit; });
  let best: Pair[] = [], most = 0, seed = 17;
  const pick = () => (seed = (seed * 16807) % 2147483647) % pairs.length;
  for (let i = 0; i < 70; i++) {
    const a = pairs[pick()], b = pairs[pick()];
    if ((a.from.x - b.from.x) ** 2 + (a.from.y - b.from.y) ** 2 < 400) continue;
    const motion = fit([{ ...a, weight: 1 }, { ...b, weight: 1 }]);
    if (!motion || Math.abs(motion.turn) > 0.5 || motion.stretch < 0.8 || motion.stretch > 1.25) continue;
    const group = near(motion, 1.6), votes = group.reduce((sum, p) => sum + p.weight, 0);
    if (votes > most) { most = votes; best = group; }
  }
  if (best.length < 7 || most < all * 0.3) return null;
  let motion = fit(best);
  for (let i = 0; i < 2 && motion; i++) { const group = near(motion, 1.3); if (group.length < 7) return null; best = group; motion = fit(group); }
  if (!motion) return null;
  motion.agree = best.reduce((sum, p) => sum + p.weight, 0) / all;
  return motion;
}
