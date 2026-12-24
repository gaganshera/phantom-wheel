import type { Car } from './car';

/** Seconds between the moments that are kept. */
const STEP = 0.1;
const SAVED = 'paper-steering-ghost';

export interface Moment { s: number; offset: number; angle: number; lift: number }
/** One run, as rows of distance, offset, angle and height. */
export interface Run { time: number; track: number[] }
const FIELDS = 4;

/** Writes down where the car is as it races. */
export class Recorder {
  private readonly track: number[] = [];

  add(time: number, { s, offset, angle, lift }: Car) {
    while (this.track.length / FIELDS * STEP <= time) this.track.push(round(s, 100), round(offset, 100), round(angle, 1000), round(lift, 100));
  }

  finish(time: number): Run {
    return { time, track: this.track };
  }
}

/** Plays an earlier run back. */
export class Ghost {
  readonly run: Run;

  constructor(run: Run) {
    this.run = run;
  }

  /** Where the ghost is at this race time, or null once its run is over. */
  at(time: number): Moment | null {
    const { track } = this.run, i = Math.max(0, time) / STEP, a = Math.floor(i) * FIELDS, part = i - Math.floor(i);
    if (a + FIELDS * 2 > track.length) return null;
    const [s, offset, angle, lift] = [0, 1, 2, 3].map((k) => track[a + k] + (track[a + k + FIELDS] - track[a + k]) * part);
    return { s, offset, angle, lift };
  }

  /** Race time at which the ghost reached this distance. */
  timeAt(s: number): number {
    const { track } = this.run;
    let low = 0, high = track.length / FIELDS - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (track[middle * FIELDS] < s) low = middle + 1;
      else high = middle;
    }
    if (low === 0) return 0;
    const before = track[(low - 1) * FIELDS], after = track[low * FIELDS];
    return (low - 1 + Math.max(0, Math.min(1, (s - before) / Math.max(0.01, after - before)))) * STEP;
  }
}

export function loadGhost(): Ghost | null {
  try {
    const run = JSON.parse(localStorage.getItem(SAVED) ?? 'null') as Run | null;
    const usable = run && run.time > 0 && Array.isArray(run.track) && run.track.length >= FIELDS * 20 && run.track.length % FIELDS === 0 && run.track.every(Number.isFinite);
    return usable ? new Ghost(run) : null;
  } catch { return null; }
}

/** Keeps the run if it is the fastest so far. */
export function saveGhost(run: Run) {
  const best = loadGhost();
  if (best && best.run.time <= run.time) return;
  try {
    localStorage.setItem(SAVED, JSON.stringify(run));
  } catch { /* private window: the ghost is just not kept */ }
}

const round = (value: number, parts: number) => Math.round(value * parts) / parts;
