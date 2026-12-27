import { findGrain, type Zone } from './grain';
import { carry, MotionTracker, type Motion, type Patchwork } from './motion';
import { corners, findPaper, luminance, SHARES, wrapLine, type Frame } from './paper';
import type { Palm, Point, Source, Tracking } from './types';

const DEG = Math.PI / 180;
const MAX_TILT = 80 * DEG;
/** Forget where the object was after this long without any cue. */
const MEMORY_MS = 600;
/** Hand positions older than this no longer describe where the hands are. */
const FRESH_MS = 160;
/** How long movement alone may carry the angle, with nothing to confirm it. */
const COAST_MS = 800;
/** A hand the model loses sight of is nearly always still there, so keep following it this long. */
const GHOST_MS = 700;
/** Largest single correction while the angle is well known, so nothing is felt as a jerk. */
const EASE = 1.5 * DEG;
/** How long the object may be followed on its own once hands slip out of sight. */
const NO_HANDS_MS = 1500;
const ONE_HAND_MS = 4000;
/** Hand positions arrive late, so remember where the object pointed for this long. */
const HISTORY_MS = 500;
/** Fastest anyone turns the object, in radians per millisecond. */
const FASTEST_TURN = 0.0065;

type Cue = Source | 'one hand';
/** How far each cue usually strays from the truth. */
const STRAY: Record<Cue, number> = { line: 1 * DEG, paper: 1.5 * DEG, edges: 2.5 * DEG, hands: 2.5 * DEG, 'one hand': 6 * DEG };
/** Cues can sit at a steady angle to each other, but not more than this. */
const MAX_OFFSET = 25 * DEG;

/** What is known about one cue. */
interface Standing { offset: number; at: number; wander: number; strikes: number }

/**
 * Tells a held object from a pattern behind it, such as a striped shirt or a shelf: the
 * object turns when the hands turn, and the background does not.
 */
class Loyalty {
  private trace: { time: number; reading: number; turned: number }[] = [];
  private moved = 0;
  private followed = 0;
  private proofs = 0;

  add(reading: number, turned: number, time: number) {
    this.trace = this.trace.filter((entry) => time - entry.time < 300);
    const old = this.trace.find((entry) => time - entry.time < 230);
    this.trace.push({ time, reading, turned });
    if (!old || time - old.time < 90) return;
    const expected = turned - old.turned, got = wrapLine(reading - old.reading);
    this.moved = this.moved * 0.95 + expected * expected;
    this.followed = this.followed * 0.95 + expected * Math.max(-2 * Math.abs(expected), Math.min(2 * Math.abs(expected), got));
    this.proofs = this.moved > (6 * DEG) ** 2 && this.followed > this.moved * 0.75 ? this.proofs + 1 : 0;
  }

  /** Movement could not be followed for a moment, so older readings cannot be compared. */
  interrupt() {
    this.trace = [];
  }

  /** It has clearly been turning with the hands. */
  get proven() {
    return this.proofs >= 4;
  }

  get doubtful() {
    return this.moved > (3 * DEG) ** 2 && this.followed < this.moved * 0.6;
  }
}

/** Compares a size with its own recent average. Each cue measures size differently, so each has one. */
class Closeness {
  private usual = 0;
  private now = 0;
  private at = -Infinity;

  add(size: number, time: number) {
    const dt = time - this.at;
    // Hands coming back into view start afresh, or raising them would look like a push.
    if (dt > 300) this.usual = this.now = size;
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
 * Keeps one running angle. Movement between pictures carries it along at once, and every
 * other cue only nudges it, by as much as that cue has earned. Nothing ever takes over from
 * anything else, so the steering does not jump when one cue comes or goes.
 */
export class ObjectTracker {
  private angle = 0;
  /** How uncertain the angle is, squared. Infinite when nothing is being followed. */
  private doubt = Infinity;
  private readonly cues = new Map<Cue, Standing>();
  private readonly loyalty: Record<'line' | 'paper' | 'edges', Loyalty> = { line: new Loyalty(), paper: new Loyalty(), edges: new Loyalty() };
  /** All turning seen so far, before any correction. */
  private turned = 0;
  /** The cue the others are lined up with. */
  private anchor: Cue | null = null;
  private center: Point | null = null;
  /** Height of the object in pixels from the top. Followed like the angle: movement carries it, sightings nudge it. */
  private level: number | null = null;
  /** Hands and the middle of the sheet can be at different heights. */
  private readonly levels = new Map<'hands' | 'sheet', number>();
  /** Heights of the left and right hand when they last agreed with it. */
  private handsWere: [number, number] = [0, 0];
  private seenAt = -Infinity;
  /** When a cue last confirmed the angle. */
  private confirmedAt = -Infinity;
  /** Distance between the hands in pixels. */
  private span = 0;
  /** Width of a hand in pixels, if known. */
  private handWidth = 0;
  /** The same without the flicker, for judging heights. */
  private steadyWidth = 0;
  private bothAt = -Infinity;
  private oneAt = -Infinity;
  private handAngle: number | null = null;
  private handAt = -Infinity;
  private handUsed = true;
  /** Recent angles, oldest first. */
  private history: { time: number; angle: number }[] = [];
  private readonly mover = new MotionTracker();
  private moves: { time: number; motion: Motion }[] = [];
  /** Share of what is between the hands that has been moving with them, 0 to 1. */
  private holding = 0.5;
  /** Whether something is held between the hands, or they are bare. Null until it is clear. */
  private object: boolean | null = null;
  private looks = 0;
  private palms: Point[] = [];
  /** Visible hands in pixels, carried along to the latest picture. */
  private live: Point[] = [];
  /** Whether movement could be followed into the latest picture. */
  private moving = false;
  /** Pictures in a row where the movement had to be assumed. */
  private assumed = 0;
  /** Which end of the object the one visible hand holds. */
  private side: -1 | 1 | null = null;
  private sheet: { w: number; h: number; time: number } | null = null;
  private objectAt = -Infinity;
  private pictureAt = -Infinity;
  /** Length divided by height of the sheet being followed. */
  private shape: number | null = null;
  private source: Source = 'hands';
  private readonly sheetSize = new Closeness();
  /** Distance between the hands, and the size of the hands themselves. */
  private readonly handSize = new Closeness();
  private readonly palmSize = new Closeness();
  private near = { closeness: 1, time: -Infinity };
  private share: number = SHARES[0];
  private misses = 0;
  private width = 320;
  private height = 240;

  /** `palms` are 0..1 camera coordinates. */
  setHands(palms: Palm[], time: number) {
    this.palms = palms;
    const { width: w, height: h } = this;
    const at = palms.map((p) => ({ x: p.x * w, y: p.y * h })).sort((p, q) => p.x - q.x);
    if (time - this.seenAt > MEMORY_MS && time - this.bothAt > MEMORY_MS && time - this.oneAt > MEMORY_MS) this.span = 0;

    // The picture they were seen in is already old: move them on with everything since.
    const since = this.moves.filter((move) => move.time > time);
    const now = (p: Point) => since.reduce((q, { motion }) => carry(motion, q), p);
    const before = this.live;
    this.live = at.map(now);
    this.side = null;
    if (at.length === 2 && Math.hypot(at[1].x - at[0].x, at[1].y - at[0].y) > w * 0.08) {
      const [a, b] = at;
      this.span = Math.hypot(b.x - a.x, b.y - a.y);
      const width = palms.reduce((sum, p) => sum + (p.size ?? 0), 0) / 2 * w;
      if (width) {
        this.handWidth = width;
        this.palmSize.add(width, time);
        this.steadyWidth += (width - this.steadyWidth) * (this.steadyWidth ? 0.2 : 1);
      }
      this.handSize.add(this.span, time);
      this.handAngle = Math.atan2(b.y - a.y, b.x - a.x);
      this.center = now({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      this.sight('hands', this.center.y, [a.y, b.y]);
      this.handAt = this.bothAt = this.oneAt = time;
      this.handUsed = false;
    } else if (at.length === 0) {
      this.live = time - this.oneAt < GHOST_MS ? before : [];
    } else if (at.length === 1 && !this.span) {
      // Only one hand found so far. Players sit facing the camera, so expect the other
      // one mirrored across the picture; the object's edges must then agree.
      const side = at[0].x < w / 2 ? -1 : 1;
      const span = Math.abs(w / 2 - at[0].x) * 2;
      if (span > w * 0.2 && span < w * 0.75) {
        this.span = span;
        this.center = { x: w / 2, y: at[0].y };
        this.side = side;
        this.oneAt = time;
      }
    } else if (at.length && this.span && this.center) {
      // One hand hidden: it still swings around the middle of the object.
      const hand = at.length === 1 ? this.live[0] : { x: (this.live[0].x + this.live[1].x) / 2, y: (this.live[0].y + this.live[1].y) / 2 };
      const [a, b] = before, ghost = before.length === 2 && time - this.bothAt < GHOST_MS && near(a, hand) !== near(b, hand) ? (near(a, hand) < near(b, hand) ? b : a) : null;
      this.live = ghost ? [hand, ghost].sort((p, q) => p.x - q.x) : [hand];
      const side = hand.x < this.center.x ? -1 : 1;
      const angle = Math.atan2(side * (hand.y - this.center.y), side * (hand.x - this.center.x));
      const reach = Math.hypot(hand.x - this.center.x, hand.y - this.center.y);
      if (reach > this.span * 0.25 && reach < this.span * 0.85) {
        this.side = side;
        this.oneAt = time;
        if (time - this.bothAt < ONE_HAND_MS) {
          // Worked out for the latest picture, so undo the turning since.
          this.handAngle = wrapLine(angle - since.reduce((sum, { motion }) => sum + motion.turn, 0));
          this.handAt = time;
          this.handUsed = false;
        }
      }
    }
  }

  /**
   * Lets one sighting correct the height: a little if it nearly agrees, at once if both `hands` have
   * plainly gone elsewhere. Fists raised quickly are a blur that cannot be followed on the way.
   */
  private sight(cue: 'hands' | 'sheet', y: number, hands?: [number, number]) {
    if (this.level === null) {
      this.levels.clear();
      this.level = y;
    }
    let offset = this.levels.get(cue), most = this.width * 0.02;
    if (offset === undefined) this.levels.set(cue, offset = y - this.level);
    const off = y - offset - this.level, far = Math.max(this.width * 0.04, this.steadyWidth * 0.4);
    if (hands) {
      if (Math.abs(off) < far) this.handsWere = hands;
      const [less, more] = hands.map((at, i) => (at - this.handsWere[i]) * Math.sign(off)).sort((p, q) => p - q);
      if (more > far && less > more / 3) {
        this.handsWere = hands;
        this.level += off;
        return;
      }
      // Only one of them went: more likely a face or an elbow mistaken for a hand.
      if (more > far) most = this.width * 0.003;
    }
    this.level += clamp(off * 0.25, most);
    this.levels.set(cue, offset + off * 0.02);
  }

  /** True while pictures are being followed, so hand positions need not be reported. */
  followingObject(time: number) {
    return time - this.seenAt < FRESH_MS / 2;
  }

  /** The hands' own estimate, for when no picture has been usable. */
  fromHands(time: number): Tracking | null {
    if (this.handAngle === null || time - this.handAt > FRESH_MS) return null;
    if (this.doubt < Infinity && time - this.pictureAt < FRESH_MS) return this.report('hands', time, null, null);
    this.angle = wrapLine(this.handAngle - (this.cues.get('hands')?.offset ?? 0));
    return this.report('hands', time, null, null);
  }

  /** Where the object pointed at an earlier moment, if it was being followed then. */
  private angleAt(time: number): number | null {
    const next = this.history.findIndex((entry) => entry.time >= time);
    if (next < 0) return null;
    const b = this.history[next], a = this.history[next - 1];
    if (!a || a.time < time - 100) return b.time - time < 40 ? b.angle : null;
    return a.angle + wrapLine(b.angle - a.angle) * ((time - a.time) / (b.time - a.time));
  }

  /** Lets one cue correct the angle. `then` is the angle at the moment the cue describes. */
  private correct(cue: Cue, reading: number, then: number, time: number): boolean {
    let known = this.cues.get(cue);
    if (this.doubt === Infinity) {
      if (!known) this.cues.set(cue, known = { offset: 0, at: time, wander: 0, strikes: 0 });
      if (!this.anchor || !this.cues.has(this.anchor)) this.anchor = cue;
      this.angle = wrapLine(reading - known.offset);
      this.doubt = (2 * STRAY[cue]) ** 2;
      known.at = this.confirmedAt = time;
      return true;
    }
    if (!known) {
      const offset = wrapLine(reading - then);
      if (Math.abs(offset) > MAX_OFFSET) return false;
      this.cues.set(cue, known = { offset, at: time, wander: 0, strikes: 0 });
    }
    let ease = this.moving ? Math.max(EASE, Math.sqrt(this.doubt) * 0.8) : Infinity;
    const off = wrapLine(reading - known.offset - then);
    const spread = Math.max(STRAY[cue] ** 2, known.wander);
    if (Math.abs(off) > 2 * DEG + 2.5 * Math.sqrt(this.doubt + STRAY[cue] ** 2)) {
      // Out of line. Believe it only if it insists, and the hands do not say otherwise.
      if (time - known.at > 300) known.strikes = 0;
      known.at = time;
      // Two that agree outvote one: a hand may let go, and a pattern may belong to the background.
      const fine = (other: Cue) => { const it = this.cues.get(other); return !!it && !it.strikes && time - it.at < 250; };
      const denied = cue === 'hands' || cue === 'one hand' ? fine('line') || fine('paper') || fine('edges') : fine('hands');
      if (++known.strikes < (denied ? 9 : cue === 'hands' ? 2 : 5)) return false;
      this.doubt = off * off;
      ease = Math.max(ease, 3 * DEG, Math.abs(off) * 0.5);
    }
    known.strikes = 0;
    // Further off than expected: the angle has drifted, so listen more.
    this.doubt += Math.max(0, off * off - this.doubt - spread) * 0.3;
    const gain = this.doubt / (this.doubt + spread);
    known.wander += (Math.max(0, off * off - this.doubt) - known.wander) * 0.06;
    const turn = clamp(off * gain, ease);
    this.turnBy(turn);
    this.doubt *= 1 - turn / (off || 1);
    if (this.anchor === null || time - (this.cues.get(this.anchor)?.at ?? -Infinity) > NO_HANDS_MS) this.anchor = cue;
    if (cue !== this.anchor) known.offset = clamp(known.offset + off * (1 - gain) * 0.04, MAX_OFFSET);
    known.at = this.confirmedAt = time;
    return true;
  }

  /** Corrections apply to the recent past too, so a late reading is not counted twice. */
  private turnBy(turn: number) {
    this.angle = wrapLine(this.angle + turn);
    for (const entry of this.history) entry.angle = wrapLine(entry.angle + turn);
  }

  /** Carries everything along with the movement since the last picture. */
  private follow(lum: Uint8Array, w: number, h: number, time: number) {
    const gap = time - this.pictureAt;
    this.pictureAt = time;
    const areas: Patchwork[] = [];
    if (this.doubt < Infinity) {
      const wide = this.handWidth || this.span * 0.25, r = Math.max(9, Math.min(w * 0.09, wide * 0.5));
      if (time - this.oneAt < NO_HANDS_MS) for (const hand of this.live) areas.push({ center: hand, angle: 0, halfW: r, halfH: r, held: true });
      if (this.sheet && this.center && time - this.sheet.time < 300) areas.push({ center: this.center, angle: this.angle, halfW: this.sheet.w / 2, halfH: this.sheet.h / 2, held: false });
      else if (this.center && this.span && !this.joined) areas.push({ center: this.center, angle: this.angle, halfW: this.span * 0.5, halfH: this.span * 0.36, held: false, unsure: this.unproven(time) });
    }
    const before = this.moves[this.moves.length - 1];
    const guess = before && gap < 70 && this.moves.length > 1 && time - before.time < 80 ? (p: Point) => carry(before.motion, p) : (p: Point) => p;
    const found = this.mover.update(lum, w, h, areas, guess);
    this.moves = this.moves.filter((move) => time - move.time < HISTORY_MS);
    this.moving = !!found && gap <= 250;
    if (!found || gap > 250) {
      this.doubt += (Math.min(gap, 250) * FASTEST_TURN) ** 2;
      for (const each of Object.values(this.loyalty)) each.interrupt();
      if (before && gap < 70 && ++this.assumed <= 3) {
        // Very quick swings blur the picture. Hands do not stop dead, so expect more of the same.
        const motion = { ...before.motion, turn: before.motion.turn * 0.85, stretch: 1, about: carry(before.motion, before.motion.about) };
        this.shift(motion, time);
      }
      return false;
    }
    const { motion, together } = found;
    if (together !== null) this.judge(together);
    this.assumed = 0;
    this.shift(motion, time);
    this.turned += motion.turn;
    // Fewer patches agreeing, or a faster turn, leaves more room for error.
    this.doubt += (0.35 * DEG * Math.max(1, 25 / motion.spread) + Math.abs(motion.turn) * 0.12 + (motion.agree < 0.5 ? 2 * DEG : 0)) ** 2;
    return true;
  }

  private shift(motion: Motion, time: number) {
    this.moves.push({ time, motion });
    this.angle = wrapLine(this.angle + motion.turn);
    this.live = this.live.map((p) => carry(motion, p));
    if (!this.center) return;
    const next = carry(motion, this.center);
    if (this.level !== null) this.level += next.y - this.center.y;
    this.center = next;
  }

  /** Fists held together, with no room for anything between them. */
  private get joined() {
    return this.handWidth > 0 && this.span < this.handWidth * 1.9;
  }

  /**
   * True while both hands are in view and nothing between them has been seen to move with them.
   * It may be only the player's clothes, so the hands alone steer.
   */
  private unproven(time: number) {
    return time - this.bothAt < NO_HANDS_MS && (this.joined || !this.object);
  }

  /** Works out from real movement whether the hands hold something, so nobody has to say. */
  private judge(together: number) {
    this.holding += (together - this.holding) * 0.15;
    if (this.holding > 0.65) this.object = true;
    else if (this.holding < 0.35 && !Object.values(this.loyalty).some((each) => each.proven)) this.object = false;
  }

  update(frame: Frame, time: number): Tracking | null {
    const { width: w, height: h } = frame;
    this.width = w;
    this.height = h;
    if (time - this.seenAt > MEMORY_MS) {
      this.angle = 0;
      this.doubt = Infinity;
      this.shape = this.sheet = this.level = null;
      this.history = [];
      this.holding = 0.5;
      this.object = null;
      if (time - this.bothAt > MEMORY_MS && time - this.oneAt > MEMORY_MS) this.center = null;
    }
    const image = luminance(frame);
    const gap = time - this.pictureAt;
    const moved = this.follow(image.lum, w, h, time);
    this.history = this.history.filter((entry) => time - entry.time < HISTORY_MS && entry.time < time);
    if (this.doubt < Infinity) this.history.push({ time, angle: this.angle });

    const handsNow = this.handAngle !== null && time - this.handAt < FRESH_MS;
    const lost = this.doubt === Infinity;
    if (!lost) this.useHands(time);
    if (lost && handsNow) this.angle = wrapLine(this.handAngle! - (this.cues.get('hands')?.offset ?? 0));

    const seen = this.look(image, w, h, time, moved ? 0 : gap);
    if (seen) {
      this.loyalty[seen.source].add(seen.angle, this.turned, time);
      // Folds and zips can turn along with the arms for a moment, so the detail around them must not disagree.
      if (this.loyalty[seen.source].proven && this.holding > 0.35) this.object = true;
    }
    if (seen && !seen.trial && !this.loyalty[seen.source].doubtful && this.correct(seen.source, seen.angle, this.angle, time)) {
      if (lost) this.history.push({ time, angle: this.angle });
      this.objectAt = time;
      if (lost) this.useHands(time);
      return this.report(seen.source, time, seen.outline, seen.line);
    }
    if (lost) this.useHands(time);
    if (this.doubt === Infinity || time - this.confirmedAt > (moved ? COAST_MS : FRESH_MS)) return null;
    return this.report(handsNow ? 'hands' : this.source, time, null, null);
  }

  private useHands(time: number) {
    if (this.handUsed || this.handAngle === null || time - this.handAt > FRESH_MS * 1.5) return;
    this.handUsed = true;
    const then = this.angleAt(this.handAt);
    this.correct(this.handAt === this.bothAt ? 'hands' : 'one hand', this.handAngle, then ?? this.angle, time);
  }

  /** Looks for the object itself in the picture. `blind` is how long nothing could be followed. */
  private look({ lum, ...rest }: ReturnType<typeof luminance>, w: number, h: number, time: number, blind: number) {
    if (this.joined && this.unproven(time)) return null;
    // Nothing is taken from what it finds until that has proved to belong to the hands.
    const trial = this.unproven(time);
    if (trial && ++this.looks % 2) return null;
    const image = { lum, ...rest };
    const bothNow = time - this.bothAt < FRESH_MS;
    const expect = (cue: Cue) => this.angle + (this.cues.get(cue)?.offset ?? 0);
    // Busy computers skip pictures. The longer the gap, the further it may have turned.
    // The same goes for an angle that nothing has confirmed for a while.
    const unsure = this.doubt < Infinity ? Math.max(0, Math.sqrt(this.doubt) - 5 * DEG) * 3 : 0;
    const extraTurn = Math.max(unsure, blind && blind < MEMORY_MS ? Math.max(0, blind - 50) * FASTEST_TURN : 0);

    // Look for a pale sheet. Once it is clear there is none, only check now and then.
    // While following something, try a few cut-offs per picture so no picture takes long.
    const all = [this.share, ...SHARES.filter((share) => share !== this.share)];
    const turn = (step: number) => SHARES[(this.misses * 2 + step) % SHARES.length];
    const shares = this.misses >= 12 ? [turn(0)] : time - this.objectAt < MEMORY_MS ? [this.share, turn(0), turn(1)] : all;
    const hands: [Point, Point] | null = bothNow && this.live.length === 2 ? [this.live[0], this.live[1]] : null;
    let found = findPaper(image, w, h, {
      angle: expect('paper'),
      hands, last: this.center, shares, within: time - this.seenAt < MEMORY_MS ? w * 0.13 : Infinity,
      turn: Math.min(1.4, 0.45 + extraTurn), shape: blind > 60 ? this.shape : null,
    });
    if (found && !found.line && this.source === 'edges' && time - this.objectAt < FRESH_MS && this.center) {
      // Already following an object's edges: a pale patch that points elsewhere is background.
      const check = findGrain(lum, w, h, this.zone(expect('edges')), 16 * DEG);
      if (check !== null && Math.abs(wrapLine(check - found.rect.angle)) > 4 * DEG) found = null;
    }
    this.misses = found ? 0 : this.misses + 1;
    if (found) {
      const { rect, line } = found;
      if (trial) return { angle: line?.angle ?? rect.angle, source: line ? 'line' as const : 'paper' as const, outline: null, line: null, trial };
      this.share = found.share;
      this.center = rect.center;
      this.sight('sheet', rect.center.y);
      this.sheet = { w: rect.w, h: rect.h, time };
      this.sheetSize.add(Math.sqrt(rect.w * rect.h), time);
      const shape = rect.w / rect.h;
      this.shape = this.shape === null ? shape : this.shape + (shape - this.shape) * 0.1;
      return { angle: line?.angle ?? rect.angle, source: line ? 'line' as const : 'paper' as const, outline: corners(rect), line: line?.ends ?? null, trial };
    }

    // Anything else flat: read its direction between the hands, or where they last were.
    const recent = time - this.bothAt < NO_HANDS_MS || time - this.oneAt < NO_HANDS_MS;
    if (!this.span || !this.center || !recent) return null;
    const zone = this.zone(expect('edges'));
    const angle = findGrain(lum, w, h, zone, Math.min(40 * DEG, (bothNow ? 16 : 22) * DEG + extraTurn));
    if (angle === null) return null;
    const hand = this.side === 1 ? this.live[this.live.length - 1] : this.live[0];
    if (this.side && hand && time - this.oneAt < FRESH_MS) {
      // Work out the middle from the visible hand, so the object can be moved around.
      const along = this.angle + (this.cues.get('hands')?.offset ?? 0), reach = (-this.side * this.span) / 2;
      const x = hand.x + Math.cos(along) * reach, y = hand.y + Math.sin(along) * reach;
      this.center = { x: this.center.x + (x - this.center.x) * 0.3, y: this.center.y + (y - this.center.y) * 0.3 };
    }
    return { angle, source: 'edges' as const, outline: corners({ ...zone, angle }), line: null, trial };
  }

  /** The area between the hands. */
  private zone(angle: number): Zone {
    return { center: this.center!, angle, w: this.span * 0.86, h: this.span * 0.8 };
  }

  private report(source: Source, time: number, outline: Point[] | null, line: [Point, Point] | null): Tracking | null {
    if (Math.abs(this.angle) > MAX_TILT) return null;
    this.source = source;
    this.seenAt = time;
    const unit = (p: Point) => ({ x: p.x / this.width, y: p.y / this.height });
    return {
      // The camera faces the player, so their right turn looks like a left one.
      tilt: -this.angle,
      source,
      closeness: this.nearness(time),
      level: -(this.level ?? this.center?.y ?? 0) / this.width,
      hand: (this.steadyWidth || this.span * 0.3 || this.width * 0.1) / this.width,
      outline: outline && outline.map(unit),
      line: line && [unit(line[0]), unit(line[1])],
    };
  }

  /** Bare hands can drift apart, so coming closer must make the hands themselves look bigger too. */
  private nearness(time: number) {
    const apart = this.handSize.read(time), palms = this.palmSize.read(time);
    const now = apart === null ? this.sheetSize.read(time) : palms === null ? apart : Math.min(apart, palms * 1.04);
    if (now !== null) this.near = { closeness: now, time };
    // A hand out of view for a moment is no sign that the player moved back.
    return time - this.near.time < 1000 ? this.near.closeness : 1;
  }

  get handPoints() {
    return this.palms;
  }
}

const near = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value));
