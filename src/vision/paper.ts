/**
 * Finds a sheet of light paper and, if there is one, a dark line drawn across it.
 *
 * Works on a small RGBA frame (about 320 px wide) with no dependencies, so it can
 * be tested with generated images. All angles here are image angles in radians,
 * y pointing down, in the range (-90°, 90°].
 */
import type { Point } from './types';

export interface Frame {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface Rect {
  center: Point;
  /** Direction of the `w` side. */
  angle: number;
  w: number;
  h: number;
}

export interface PaperResult {
  rect: Rect;
  /** Brightness cut-off that worked, to try first on the next frame. */
  share: number;
  line: { angle: number; ends: [Point, Point] } | null;
}

export interface Hints {
  /** Best guess of the image angle, used to tell the sheet's sides apart. */
  angle: number;
  /** Two hand positions in frame pixels, when both are visible. */
  hands: [Point, Point] | null;
  /** Where the sheet was in the previous frame. */
  last: Point | null;
  /** Already following something: ignore sheets further than this from `last`, or turned far from `angle`. */
  within: number;
  /** Furthest it may have turned since the last look, in radians. */
  turn: number;
  /** Its length divided by its height, to tell the sides apart after a gap in the pictures. */
  shape: number | null;
  /** Brightness cut-offs to try, best guess first. */
  shares: readonly number[];
}

export const SHARES = [0.92, 0.84, 0.76, 0.68, 0.6, 0.52, 0.44] as const;

const DEG = Math.PI / 180;
const MAX_SATURATION = 0.32;
const MIN_AREA = 0.02;
const MAX_AREA = 0.7;
/** Share of its bounding box a sheet must fill. An oval, such as a face, fills 0.79. */
const MIN_FILL = 0.84;
const CLOSE_RADIUS = 3;

/** Wraps to (-90°, 90°]: a line has no direction. */
export function wrapLine(a: number): number {
  a %= Math.PI;
  if (a > Math.PI / 2) a -= Math.PI;
  if (a <= -Math.PI / 2) a += Math.PI;
  return a;
}

export function luminance({ data, width, height }: Frame) {
  const n = width * height;
  const lum = new Uint8Array(n);
  const pale = new Uint8Array(n);
  const warmth = new Int8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = data[p], g = data[p + 1], b = data[p + 2];
    const max = Math.max(r, g, b);
    lum[i] = (r * 77 + g * 150 + b * 29) >> 8;
    pale[i] = max > 0 && (max - Math.min(r, g, b)) / max < MAX_SATURATION ? 1 : 0;
    warmth[i] = max > 0 ? ((r - b) * 100) / max : 0;
  }
  return { lum, pale, warmth };
}

/** One pass of a box max (grow) or min (shrink) filter along one axis. */
function boxFilter(src: Uint8Array, w: number, h: number, r: number, horizontal: boolean, grow: boolean) {
  const out = new Uint8Array(src.length);
  const [lines, len, step, stride] = horizontal ? [h, w, 1, w] : [w, h, w, 1];
  for (let l = 0; l < lines; l++) {
    const base = l * stride;
    let count = 0;
    for (let i = 0; i < Math.min(r, len); i++) count += src[base + i * step];
    for (let i = 0; i < len; i++) {
      if (i + r < len) count += src[base + (i + r) * step];
      if (i - r - 1 >= 0) count -= src[base + (i - r - 1) * step];
      const size = Math.min(len - 1, i + r) - Math.max(0, i - r) + 1;
      out[base + i * step] = grow ? +(count > 0) : +(count === size);
    }
  }
  return out;
}

/** Bridges thin gaps, so a line drawn edge to edge does not cut the sheet in two. */
function close(mask: Uint8Array, w: number, h: number, r: number) {
  let m = boxFilter(mask, w, h, r, true, true);
  m = boxFilter(m, w, h, r, false, true);
  m = boxFilter(m, w, h, r, true, false);
  return boxFilter(m, w, h, r, false, false);
}

/** Leftmost and rightmost pixel of every row of one connected region. */
interface Region {
  area: number;
  edge: Point[];
}

function regions(mask: Uint8Array, w: number, h: number): Region[] {
  const seen = new Uint8Array(mask.length);
  const stack = new Int32Array(mask.length);
  const found: Region[] = [];
  const left = new Int32Array(h);
  const right = new Int32Array(h);
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    left.fill(w);
    right.fill(-1);
    let top = 0, area = 0;
    stack[top++] = start;
    seen[start] = 1;
    while (top > 0) {
      const i = stack[--top];
      const x = i % w, y = (i / w) | 0;
      area++;
      if (x < left[y]) left[y] = x;
      if (x > right[y]) right[y] = x;
      if (x > 0 && mask[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack[top++] = i - 1; }
      if (x < w - 1 && mask[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack[top++] = i + 1; }
      if (y > 0 && mask[i - w] && !seen[i - w]) { seen[i - w] = 1; stack[top++] = i - w; }
      if (y < h - 1 && mask[i + w] && !seen[i + w]) { seen[i + w] = 1; stack[top++] = i + w; }
    }
    if (area < MIN_AREA * w * h || area > MAX_AREA * w * h) continue;
    const edge: Point[] = [];
    for (let y = 0; y < h; y++) {
      if (right[y] < 0) continue;
      edge.push({ x: left[y], y }, { x: right[y], y });
    }
    found.push({ area, edge });
  }
  return found;
}

function convexHull(points: Point[]): Point[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: Point[]) => {
    const out: Point[] = [];
    for (const q of list) {
      while (out.length > 1 && cross(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return [...half(p), ...half(p.reverse())];
}

/** Smallest rectangle around the points. */
export function minAreaRect(points: Point[]): Rect | null {
  const hull = convexHull(points);
  if (hull.length < 3) return null;
  let best: Rect | null = null;
  let bestArea = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length];
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const c = Math.cos(angle), s = Math.sin(angle);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of hull) {
      const u = p.x * c + p.y * s, v = -p.x * s + p.y * c;
      if (u < u0) u0 = u;
      if (u > u1) u1 = u;
      if (v < v0) v0 = v;
      if (v > v1) v1 = v;
    }
    const area = (u1 - u0) * (v1 - v0);
    if (area < bestArea) {
      bestArea = area;
      const u = (u0 + u1) / 2, v = (v0 + v1) / 2;
      best = { center: { x: u * c - v * s, y: u * s + v * c }, angle, w: u1 - u0, h: v1 - v0 };
    }
  }
  return best;
}

/** Names the sides so that `w` is the one closest to the expected angle. */
function orient(rect: Rect, expected: number): Rect {
  const along = wrapLine(rect.angle);
  const across = wrapLine(rect.angle + Math.PI / 2);
  return Math.abs(wrapLine(along - expected)) <= Math.abs(wrapLine(across - expected))
    ? { ...rect, angle: along }
    : { ...rect, angle: across, w: rect.h, h: rect.w };
}

/** Names the sides by the sheet's known shape, for when it may have turned too far to go by angle. */
function orientByShape(rect: Rect, shape: number): Rect {
  const along = { ...rect, angle: wrapLine(rect.angle) };
  const across = { ...rect, angle: wrapLine(rect.angle + Math.PI / 2), w: rect.h, h: rect.w };
  const miss = (r: Rect) => Math.abs(Math.log(r.w / r.h / shape));
  return miss(along) <= miss(across) ? along : across;
}

export function corners({ center, angle, w, h }: Rect): Point[] {
  const c = Math.cos(angle), s = Math.sin(angle);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => ({
    x: center.x + (i * w * c - j * h * s) / 2,
    y: center.y + (i * w * s + j * h * c) / 2,
  }));
}

/**
 * Looks for a dark line with light paper on both sides of it, inside `rect`.
 * Shadows, sleeves and fingers fail the "light on both sides" test.
 */
function findLine(lum: Uint8Array, width: number, height: number, rect: Rect): PaperResult['line'] {
  const c = Math.cos(rect.angle), s = Math.sin(rect.angle);
  const at = (u: number, v: number) => {
    const x = Math.round(rect.center.x + u * c - v * s);
    const y = Math.round(rect.center.y + u * s + v * c);
    return x < 0 || y < 0 || x >= width || y >= height ? -1 : lum[y * width + x];
  };
  const halfU = rect.w * 0.42, halfV = rect.h * 0.38;
  if (halfU < 12 || halfV < 6) return null;

  const histogram = new Uint32Array(256);
  let total = 0;
  for (let v = -halfV; v <= halfV; v += 2) {
    for (let u = -halfU; u <= halfU; u += 2) {
      const l = at(u, v);
      if (l >= 0) { histogram[l]++; total++; }
    }
  }
  let white = 255;
  for (let sum = 0; white > 0 && sum < total * 0.3; white--) sum += histogram[white];
  const dark = white * 0.72, light = white * 0.84;

  const gap = Math.max(4, rect.h * 0.09);
  const us: number[] = [], vs: number[] = [];
  for (let v = -halfV; v <= halfV; v++) {
    for (let u = -halfU; u <= halfU; u++) {
      const l = at(u, v);
      if (l < 0 || l > dark) continue;
      if (at(u, v - gap) > light && at(u, v + gap) > light) { us.push(u); vs.push(v); }
    }
  }
  if (us.length < halfU * 0.6) return null;

  // Vote for the straight line most of those pixels agree on.
  let bestVotes = 0, bestAngle = 0, bestRho = 0;
  const offset = Math.ceil(halfU + halfV);
  const votes = new Uint16Array(offset * 2 + 2);
  for (let deg = -24; deg <= 24; deg += 1.5) {
    const cc = Math.cos(deg * DEG), ss = Math.sin(deg * DEG);
    votes.fill(0);
    for (let i = 0; i < us.length; i++) votes[Math.round(-us[i] * ss + vs[i] * cc) + offset]++;
    for (let k = 1; k < votes.length - 1; k++) {
      const sum = votes[k - 1] + votes[k] + votes[k + 1];
      if (sum > bestVotes) { bestVotes = sum; bestAngle = deg * DEG; bestRho = k - offset; }
    }
  }

  // Refine with a least-squares fit, and check the line really spans the sheet.
  const cc = Math.cos(bestAngle), ss = Math.sin(bestAngle);
  const bins = new Uint8Array(24);
  let n = 0, su = 0, sv = 0, suu = 0, suv = 0, svv = 0;
  for (let i = 0; i < us.length; i++) {
    const u = us[i], v = vs[i];
    if (Math.abs(-u * ss + v * cc - bestRho) > 3) continue;
    n++; su += u; sv += v; suu += u * u; suv += u * v; svv += v * v;
    bins[Math.min(23, Math.floor(((u + halfU) / (2 * halfU)) * 24))] = 1;
  }
  if (n < 8 || bins.reduce((a, b) => a + b, 0) < 13) return null;
  const mu = su / n, mv = sv / n;
  const fit = 0.5 * Math.atan2(2 * (suv / n - mu * mv), suu / n - mu * mu - (svv / n - mv * mv));
  const angle = wrapLine(rect.angle + fit);
  const mid = { x: rect.center.x + mu * c - mv * s, y: rect.center.y + mu * s + mv * c };
  const dx = Math.cos(angle) * halfU, dy = Math.sin(angle) * halfU;
  return { angle, ends: [{ x: mid.x - dx, y: mid.y - dy }, { x: mid.x + dx, y: mid.y + dy }] };
}

/** Counts sides where it gets clearly darker just outside, unlike a patch of lit wall. */
function crispSides(lum: Uint8Array, width: number, height: number, rect: Rect): number {
  const points = corners(rect);
  const at = (x: number, y: number) => {
    const px = Math.round(x), py = Math.round(y);
    return px < 0 || py < 0 || px >= width || py >= height ? -1 : lum[py * width + px];
  };
  let sides = 0;
  for (let i = 0; i < 4; i++) {
    const a = points[i], b = points[(i + 1) % 4];
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const ux = (b.x - a.x) / length, uy = (b.y - a.y) / length;
    let crisp = 0;
    for (let k = 1; k <= 16; k++) {
      const x = a.x + (b.x - a.x) * (k / 17), y = a.y + (b.y - a.y) * (k / 17);
      // Corners run clockwise on screen, so (uy, -ux) points outwards.
      const inside = at(x - uy * 5, y + ux * 5), outside = at(x + uy * 4, y - ux * 4);
      if (outside >= 0 && inside - outside > inside * 0.09) crisp++;
    }
    if (crisp >= 10) sides++;
  }
  return sides;
}

/** Keeps only pixels with the same tint as the middle of the shape, where the sheet is. */
function sameTint(mask: Uint8Array, warmth: Int8Array, w: number, h: number, shape: Rect): Uint8Array {
  const reach = Math.min(shape.w, shape.h) * 0.22;
  const levels = new Uint32Array(256);
  let count = 0;
  for (let y = Math.max(0, Math.ceil(shape.center.y - reach)); y <= Math.min(h - 1, shape.center.y + reach); y++) {
    for (let x = Math.max(0, Math.ceil(shape.center.x - reach)); x <= Math.min(w - 1, shape.center.x + reach); x++) {
      if (mask[y * w + x]) { levels[warmth[y * w + x] + 128]++; count++; }
    }
  }
  let middle = 0;
  for (let sum = 0; middle < 255 && sum < count / 2; middle++) sum += levels[middle];
  middle -= 129;
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < out.length; i++) out[i] = mask[i] && Math.abs(warmth[i] - middle) <= 8 ? 1 : 0;
  return out;
}

export function findPaper({ lum, pale, warmth }: ReturnType<typeof luminance>, w: number, h: number, hints: Hints): PaperResult | null {
  // Paper is brighter than what surrounds it, but how bright depends on the room,
  // so try several cut-offs between the darkest and brightest parts of the frame.
  const histogram = new Uint32Array(256);
  for (const l of lum) histogram[l]++;
  let top = 255;
  for (let sum = 0; top > 0 && sum < lum.length * 0.01; top--) sum += histogram[top];

  let best: PaperResult | null = null;
  let bestScore = 0;
  const mask = new Uint8Array(lum.length);
  for (const share of hints.shares) {
    const cut = top * share;
    if (cut < 45) continue;
    for (let i = 0; i < mask.length; i++) mask[i] = pale[i] && lum[i] >= cut ? 1 : 0;
    const shapes = regions(close(mask, w, h, CLOSE_RADIUS), w, h);
    const whole = shapes.length;
    for (let n = 0; n < shapes.length; n++) {
      const region = shapes[n];
      const raw = minAreaRect(region.edge);
      if (!raw) continue;
      const fill = region.area / ((raw.w + 1) * (raw.h + 1));
      const ratio = Math.max(raw.w, raw.h) / Math.max(1, Math.min(raw.w, raw.h));
      if (ratio > 3.2) continue;
      if (fill < MIN_FILL) {
        // Pale hands can merge with the sheet. Cut them off by colour and look again.
        if (fill > 0.5 && n < Math.min(whole, 4)) {
          shapes.push(...regions(close(sameTint(mask, warmth, w, h, raw), w, h, 2), w, h));
        }
        continue;
      }

      let expected = hints.angle;
      if (hints.hands) {
        const [a, b] = hints.hands;
        const span = Math.hypot(b.x - a.x, b.y - a.y);
        const off = Math.hypot(raw.center.x - (a.x + b.x) / 2, raw.center.y - (a.y + b.y) / 2);
        if (off > span * 0.6) continue; // not what the player is holding
        // A piece cut out by colour must still reach from hand to hand.
        if (n >= whole && Math.max(raw.w, raw.h) < span * 0.78) continue;
        expected = Math.atan2(b.y - a.y, b.x - a.x);
      }
      const telling = hints.shape !== null && ratio > 1.15 && Math.abs(Math.log(hints.shape)) > 0.14;
      const rect = telling ? orientByShape(raw, hints.shape!) : orient(raw, expected);
      if (hints.last && hints.within < Infinity) {
        const jump = Math.hypot(rect.center.x - hints.last.x, rect.center.y - hints.last.y);
        if (jump > hints.within || Math.abs(wrapLine(rect.angle - expected)) > hints.turn) continue;
      }
      const line = findLine(lum, w, h, rect);
      // Where a hand was cut off, that side has no clear edge.
      if (crispSides(lum, w, h, rect) < (line || n >= whole ? 2 : 3)) continue;
      let score = fill + 0.3 * Math.sqrt(region.area / (w * h));
      if (line) score += 0.6;
      if (hints.last) {
        const moved = Math.hypot(rect.center.x - hints.last.x, rect.center.y - hints.last.y);
        score += 0.4 * Math.max(0, 1 - moved / (w * 0.25));
      }
      if (score > bestScore) { bestScore = score; best = { rect, line, share }; }
    }
    // Same sheet, same place: no need to try the other cut-offs.
    if (best && hints.last && Math.hypot(best.rect.center.x - hints.last.x, best.rect.center.y - hints.last.y) < w * 0.08) break;
  }
  if (best || !hints.hands) return best;

  // The sheet blends into a pale wall or shirt: search for the line between the hands.
  const [a, b] = hints.hands;
  const span = Math.hypot(b.x - a.x, b.y - a.y);
  const rect: Rect = {
    center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    angle: wrapLine(Math.atan2(b.y - a.y, b.x - a.x)),
    w: span * 0.85,
    h: span * 0.7,
  };
  const line = findLine(lum, w, h, rect);
  return line && { rect, line, share: SHARES[0] };
}
