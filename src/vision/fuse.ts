import { findGrain, type Zone } from './grain';
import { corners, findPaper, luminance, SHARES, wrapLine, type Frame } from './paper';
import type { Point, Source, Tracking } from './types';

const DEG = Math.PI / 180;
const MAX_TILT = 80 * DEG;
/** Forget where the object was after this long without any cue. */
const MEMORY_MS = 600;
/** Hand positions older than this no longer describe where the hands are. */
const FRESH_MS = 160;
/** How long the object may be followed on its own once hands slip out of sight. */
const NO_HANDS_MS = 1500;
const ONE_HAND_MS = 4000;
/** Hand positions arrive late, so remember where the object pointed for this long. */
const HISTORY_MS = 500;
/** Fastest anyone turns the object, in radians per millisecond. */
const FASTEST_TURN = 0.0065;

/** Compares a size with its own recent average. Each cue measures size differently, so each has one. */
class Closeness {
  private usual = 0;
  private now = 0;
  private at = -Infinity;

  add(size: number, time: number) {
    const dt = time - this.at;
    if (dt > 1500) this.usual = this.now = size;
    this.now += (size - this.now) * Math.min(1, dt / 60);
    // Slow to follow a push, quicker to follow the object moving away again.
    this.usual += (this.now - this.usual) * Math.min(1, dt / (this.now > this.usual ? 3500 : 900));
    this.at = time;
  }

  read(time: number) {
    return time - this.at < 200 && this.usual ? this.now / this.usual : null;
  }
}

/**
 * Combines every cue into one tilt. Pictures and hand positions arrive separately,
 * so a slow hand reading never holds up a quick look at the object.
 */
export class ObjectTracker {
  private angle = 0;
  private center: Point | null = null;
  private seenAt = -Infinity;
  /** Distance between the hands in pixels. */
  private span = 0;
  /** Where the hands put the object, when both were last visible. */
  private bothAt = -Infinity;
  private oneAt = -Infinity;
  private handAngle: number | null = null;
  private handAt = -Infinity;
  /** Hands rarely sit level with what they hold; learned while both can be seen. */
  private bias = 0;
  private biasLearned = true;
  /** Recent readings of the object itself, oldest first. */
  private history: { time: number; angle: number }[] = [];
  private palms: Point[] = [];
  /** The one visible hand, in pixels, and which end of the object it holds. */
  private single: { hand: Point; side: -1 | 1 } | null = null;
  private objectAt = -Infinity;
  /** Length divided by height of the sheet being followed. */
  private shape: number | null = null;
  private source: Source = 'hands';
  private readonly sheetSize = new Closeness();
  private readonly handSize = new Closeness();
  private share: number = SHARES[0];
  private misses = 0;
  private width = 320;
  private height = 240;

  /** `palms` are 0..1 camera coordinates. */
  setHands(palms: Point[], time: number) {
    this.palms = palms;
    const { width: w, height: h } = this;
    const at = palms.map((p) => ({ x: p.x * w, y: p.y * h })).sort((p, q) => p.x - q.x);
    if (time - this.seenAt > MEMORY_MS && time - this.bothAt > MEMORY_MS && time - this.oneAt > MEMORY_MS) this.span = 0;

    this.single = null;
    if (at.length === 2 && Math.hypot(at[1].x - at[0].x, at[1].y - at[0].y) > w * 0.12) {
      const [a, b] = at;
      this.span = Math.hypot(b.x - a.x, b.y - a.y);
      this.handSize.add(this.span, time);
      this.handAngle = Math.atan2(b.y - a.y, b.x - a.x);
      this.center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      this.handAt = this.bothAt = this.oneAt = time;
      this.biasLearned = false;
    } else if (at.length === 1 && !this.span) {
      // Only one hand found so far. Players sit facing the camera, so expect the other
      // one mirrored across the picture; the object's edges must then agree.
      const side = at[0].x < w / 2 ? -1 : 1;
      const span = Math.abs(w / 2 - at[0].x) * 2;
      if (span > w * 0.2 && span < w * 0.75) {
        this.span = span;
        this.center = { x: w / 2, y: at[0].y };
        this.single = { hand: at[0], side };
        this.oneAt = time;
      }
    } else if (at.length && this.span && this.center) {
      // One hand hidden: it still swings around the middle of the object.
      const hand = at.length === 1 ? at[0] : { x: (at[0].x + at[1].x) / 2, y: (at[0].y + at[1].y) / 2 };
      const side = hand.x < this.center.x ? -1 : 1;
      const angle = Math.atan2(side * (hand.y - this.center.y), side * (hand.x - this.center.x));
      const reach = Math.hypot(hand.x - this.center.x, hand.y - this.center.y);
      if (reach > this.span * 0.25 && reach < this.span * 0.85) {
        this.single = { hand, side };
        this.oneAt = time;
        if (time - this.bothAt < ONE_HAND_MS) {
          this.handAngle = angle;
          this.handAt = time;
        }
      }
    }
  }

  /** True while pictures alone are enough, so hand positions need not be reported. */
  followingObject(time: number) {
    return time - this.objectAt < FRESH_MS / 2;
  }

  /** The hands' own estimate, for when the latest picture showed nothing usable. */
  fromHands(time: number): Tracking | null {
    if (this.handAngle === null || time - this.handAt > FRESH_MS) return null;
    return this.report(this.handsNow(), 'hands', time, null, null);
  }

  /** Where the object pointed at an earlier moment, if it was being followed then. */
  private angleAt(time: number): number | null {
    const next = this.history.findIndex((entry) => entry.time >= time);
    if (next < 0) return null;
    const b = this.history[next], a = this.history[next - 1];
    if (!a || a.time < time - 100) return b.time - time < 20 ? b.angle : null;
    return a.angle + wrapLine(b.angle - a.angle) * ((time - a.time) / (b.time - a.time));
  }

  /** The hands' angle, brought up to date with how far the object has turned since they were seen. */
  private handsNow(): number {
    const then = this.angleAt(this.handAt);
    const turned = then === null ? 0 : wrapLine(this.history[this.history.length - 1].angle - then);
    return wrapLine(this.handAngle! - this.bias + turned);
  }

  update(frame: Frame, time: number): Tracking | null {
    const { width: w, height: h } = frame;
    this.width = w;
    this.height = h;
    if (time - this.seenAt > MEMORY_MS) {
      this.angle = 0;
      this.shape = null;
      if (time - this.bothAt > MEMORY_MS && time - this.oneAt > MEMORY_MS) this.center = null;
    }
    const handsNow = this.handAngle !== null && time - this.handAt < FRESH_MS;
    const bothNow = handsNow && time - this.bothAt < FRESH_MS;
    const expected = handsNow ? this.handsNow() : this.angle;
    const image = luminance(frame);
    // Busy computers skip pictures. The longer the gap, the further it may have turned.
    const gap = time - this.objectAt;
    const extraTurn = gap < MEMORY_MS ? Math.max(0, gap - 50) * FASTEST_TURN : 0;

    // Look for a pale sheet. Once it is clear there is none, only check now and then.
    // While following something, try a few cut-offs per picture so no picture takes long.
    const all = [this.share, ...SHARES.filter((share) => share !== this.share)];
    const turn = (step: number) => SHARES[(this.misses * 2 + step) % SHARES.length];
    const shares = this.misses >= 12 ? [turn(0)] : time - this.objectAt < MEMORY_MS ? [this.share, turn(0), turn(1)] : all;
    let hands: [Point, Point] | null = null;
    if (bothNow && this.center) {
      const along = expected + this.bias;
      const dx = (Math.cos(along) * this.span) / 2, dy = (Math.sin(along) * this.span) / 2;
      hands = [{ x: this.center.x - dx, y: this.center.y - dy }, { x: this.center.x + dx, y: this.center.y + dy }];
    }
    let found = findPaper(image, w, h, {
      angle: expected,
      hands, last: this.center, shares, within: time - this.seenAt < MEMORY_MS ? w * 0.13 : Infinity,
      turn: Math.min(1.4, 0.45 + extraTurn), shape: gap > 60 ? this.shape : null,
    });
    if (found && !found.line && this.source === 'edges' && time - this.objectAt < FRESH_MS && this.center) {
      // Already following an object's edges: a pale patch that points elsewhere is background.
      const check = findGrain(image.lum, w, h, this.zone(expected), 16 * DEG);
      if (check !== null && Math.abs(wrapLine(check - found.rect.angle)) > 4 * DEG) found = null;
    }
    this.misses = found ? 0 : this.misses + 1;
    if (found) {
      this.share = found.share;
      this.center = found.rect.center;
      const { rect, line } = found;
      this.sheetSize.add(Math.sqrt(rect.w * rect.h), time);
      const shape = rect.w / rect.h;
      this.shape = this.shape === null ? shape : this.shape + (shape - this.shape) * 0.1;
      return this.fromObject(line?.angle ?? rect.angle, line ? 'line' : 'paper', time, corners(rect), line?.ends ?? null);
    }

    // Anything else flat: read its direction between the hands, or where they last were.
    const holding = time - this.bothAt < NO_HANDS_MS || time - this.oneAt < NO_HANDS_MS;
    if (this.span && this.center && holding) {
      const zone = this.zone(expected);
      const angle = findGrain(image.lum, w, h, zone, Math.min(40 * DEG, (bothNow ? 16 : 22) * DEG + extraTurn));
      if (angle !== null) {
        if (this.single && time - this.oneAt < FRESH_MS) {
          // Work out the middle from the visible hand, so the object can be moved around.
          const { hand, side } = this.single, reach = (-side * this.span) / 2;
          const x = hand.x + Math.cos(angle + this.bias) * reach, y = hand.y + Math.sin(angle + this.bias) * reach;
          this.center = { x: this.center.x + (x - this.center.x) * 0.3, y: this.center.y + (y - this.center.y) * 0.3 };
        }
        return this.fromObject(angle, 'edges', time, corners({ ...zone, angle }), null);
      }
    }
    return this.fromHands(time);
  }

  /** The area between the hands. */
  private zone(angle: number): Zone {
    return { center: this.center!, angle, w: this.span * 0.86, h: this.span * 0.8 };
  }

  private fromObject(angle: number, source: Source, time: number, outline: Point[], line: [Point, Point] | null) {
    this.objectAt = time;
    this.history = this.history.filter((entry) => time - entry.time < HISTORY_MS && entry.time < time);
    this.history.push({ time, angle });
    const then = this.biasLearned ? null : this.angleAt(this.bothAt);
    if (then !== null && this.handAt === this.bothAt) {
      const off = wrapLine(this.handAngle! - then);
      if (Math.abs(off) < 25 * DEG) this.bias += (off - this.bias) * 0.12;
      this.biasLearned = true;
    }
    return this.report(angle, source, time, outline, line);
  }

  private report(angle: number, source: Source, time: number, outline: Point[] | null, line: [Point, Point] | null): Tracking | null {
    if (Math.abs(angle) > MAX_TILT) return null;
    this.angle = angle;
    this.source = source;
    this.seenAt = time;
    const unit = (p: Point) => ({ x: p.x / this.width, y: p.y / this.height });
    return {
      // The camera faces the player, so their right turn looks like a left one.
      tilt: -angle,
      source,
      closeness: this.handSize.read(time) ?? this.sheetSize.read(time) ?? 1,
      outline: outline && outline.map(unit),
      line: line && [unit(line[0]), unit(line[1])],
    };
  }

  get handPoints() {
    return this.palms;
  }
}
