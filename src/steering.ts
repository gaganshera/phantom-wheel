const DEG = Math.PI / 180;

export const TUNING = {
  /** Tilts smaller than this are treated as straight. */
  deadZone: 3 * DEG,
  /** Tilt that gives full lock at sensitivity 1. */
  fullLock: 38 * DEG,
  /** Above 1 makes small tilts gentler. */
  curve: 1.25,
  /** Keep steering through a dropout this long. */
  holdMs: 250,
  /** Ease back to straight by this point. */
  straightMs: 700,
  /** Pause the race after this long without the paper. */
  pauseMs: 1500,
  calibrationMs: 3000,
  /** Look ahead by the age of the camera frame, up to this much. */
  maxLeadMs: 90,
  /** How much bigger the object must look to count as pushed forward. */
  push: 1.17,
  /** Heights are in hand widths, so they mean the same near the camera and far from it. */
  lift: { height: 0.85, within: 500, rise: 0.8 },
  /** How quickly the height the player normally holds it at follows them, in ms. */
  settleMs: 4000,
  /** How much the paper may wander while calibrating. */
  steady: 5 * DEG,
};

/** One Euro filter: steady when still, quick when moving. */
export class OneEuro {
  private value: number | null = null;
  private speed = 0;
  private last = 0;
  private time = 0;
  private readonly minCutoff: number;
  private readonly beta: number;

  constructor(minCutoff = 2.2, beta = 5) {
    this.minCutoff = minCutoff;
    this.beta = beta;
  }

  /** Smoothed rate of change per second. */
  get rate() {
    return this.speed;
  }

  reset() {
    this.value = null;
    this.speed = 0;
  }

  next(input: number, timeMs: number): number {
    const dt = (timeMs - this.time) / 1000;
    if (this.value === null || dt > 0.5) {
      this.value = input;
      this.speed = 0;
    } else if (dt > 0) {
      const mix = (cutoff: number) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));
      this.speed += mix(4) * ((input - this.last) / dt - this.speed);
      this.value += mix(this.minCutoff + this.beta * Math.abs(this.speed)) * (input - this.value);
    }
    this.time = timeMs;
    this.last = input;
    return this.value;
  }
}

export function tiltToSteer(tilt: number, sensitivity = 1): number {
  const size = Math.abs(tilt) - TUNING.deadZone;
  if (size <= 0) return 0;
  const share = Math.min(1, size / (TUNING.fullLock / sensitivity - TUNING.deadZone));
  return Math.sign(tilt) * share ** TUNING.curve;
}

export class Steering {
  sensitivity = 1;
  private neutral = 0;
  private filter = new OneEuro();
  private tilt = 0;
  private seenAt = -Infinity;
  private samples: { tilt: number; time: number }[] = [];

  observe(tilt: number, time: number) {
    if (time <= this.seenAt) return;
    this.tilt = this.filter.next(tilt - this.neutral, time);
    this.seenAt = time;
  }

  missingFor(now: number) {
    return now - this.seenAt;
  }

  /**
   * Tilt from the player's own straight-ahead position, as it should be right now.
   * Every camera frame is a little old, so a steady turn is carried forward by its age.
   */
  angle(now: number): number {
    const rate = this.filter.rate;
    const moving = Math.min(1, Math.max(0, (Math.abs(rate) - 0.12) / 0.4)); // ignore hand tremor
    const age = Math.min(TUNING.maxLeadMs, Math.max(0, this.missingFor(now)));
    return this.tilt + rate * moving * (age / 1000);
  }

  /** -1 (full left) to 1 (full right). */
  steer(now: number): number {
    const missing = this.missingFor(now);
    const fade = 1 - (missing - TUNING.holdMs) / (TUNING.straightMs - TUNING.holdMs);
    return tiltToSteer(this.angle(now), this.sensitivity) * Math.min(1, Math.max(0, fade));
  }

  startCalibration() {
    this.samples = [];
  }

  /** Feed raw tilts until it returns 1. Restarts whenever the paper moves too much. */
  calibrate(tilt: number, time: number): number {
    const last = this.samples.at(-1);
    if (last && time - last.time > 1000) this.samples = [];
    this.samples.push({ tilt, time });
    const middle = median(this.samples.map((s) => s.tilt));
    if (Math.abs(tilt - middle) > TUNING.steady) this.samples = [{ tilt, time }];

    const progress = Math.min(1, (time - this.samples[0].time) / TUNING.calibrationMs);
    if (progress === 1) {
      this.neutral = median(this.samples.map((s) => s.tilt));
      this.filter.reset();
      this.tilt = 0;
    }
    return progress;
  }
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

/** Spots a quick push towards the camera, once per push. */
export class PushDetector {
  private armed = true;
  private since: number | null = null;

  /** Returns true at the moment of a push. */
  update(closeness: number, time: number): boolean {
    if (closeness < 1.07) this.armed = true;
    if (closeness < TUNING.push) this.since = null;
    else this.since ??= time;
    // Must last a moment, so one odd frame does not count.
    if (!this.armed || this.since === null || time - this.since < 50) return false;
    this.armed = false;
    return true;
  }
}

/** Spots the object being lifted quickly, which jumps. */
export class LiftDetector {
  /** Where the player normally holds it. */
  private usual: number | null = null;
  private now = 0;
  private startedAt = 0;
  private at = -Infinity;
  private recent: { time: number; height: number }[] = [];
  private armed = true;
  private pushedAt = -Infinity;

  /** Returns true once, at the moment of a lift. */
  update({ level, hand, closeness }: { level: number; hand: number; closeness: number }, time: number): boolean {
    const dt = time - this.at;
    this.at = time;
    if (this.usual === null || dt > 500) {
      this.usual = this.now = level;
      this.startedAt = time;
      this.recent = [];
      this.armed = true;
    }
    this.now += (level - this.now) * Math.min(1, dt / 35);
    const height = (this.now - this.usual) / Math.max(0.03, hand);
    // Slow enough that bringing it back up after a short dip is not mistaken for a lift.
    const settle = time - this.startedAt < 1200 ? 300 : TUNING.settleMs;
    this.usual += (this.now - this.usual) * Math.min(1, dt / settle);
    // Pushing forward also moves the object in the picture, so neither that nor pulling back must jump.
    if (closeness > 1.1) this.pushedAt = time;
    const pushing = time - this.pushedAt < 350;
    this.recent = pushing ? [] : this.recent.filter((entry) => time - entry.time < TUNING.lift.within);
    const lowest = this.recent.reduce((least, entry) => Math.min(least, entry.height), height);
    this.recent.push({ time, height });

    if (height < 0.35) this.armed = true;
    const jump = this.armed && !pushing && height > TUNING.lift.height && height - lowest > TUNING.lift.rise;
    if (jump) this.armed = false;
    return jump;
  }

  reset() {
    this.usual = null;
  }
}

/** Decides when an open mouth means the horn, and not talking. */
export class MouthHorn {
  private openSince: number | null = null;
  private sounding = false;

  update(mouth: number, time: number): boolean {
    if (mouth < 0.32) {
      this.openSince = null;
      this.sounding = false;
    } else if (mouth > 0.5) {
      this.openSince ??= time;
      if (time - this.openSince >= 90) this.sounding = true;
    }
    return this.sounding;
  }
}
