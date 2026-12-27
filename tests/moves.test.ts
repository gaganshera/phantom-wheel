import { describe, expect, it } from 'vitest';
import { LiftDetector, MouthHorn, PushDetector } from '../src/steering';
import { ObjectTracker } from '../src/vision/fuse';
import { fists, grips, photograph, THINGS, type Pose } from './held';

const STEP = 33;
/** Bare fists, by how far apart they are in centimetres. */
const APART: Record<string, number> = { 'fists together': 10, 'fists apart': 32 };

interface Trouble {
  /** Hands are not found while they move up or down faster than this, in centimetres per second. */
  blurredAbove?: number;
  /** Moments when one hand is mistaken for the face. */
  mistaken?: (ms: number) => boolean;
}

/** Plays a movement in front of a drawn camera and lists what the game would do. */
function play(grip: string, seconds: number, move: (ms: number) => Pose, { blurredAbove = Infinity, mistaken = () => false }: Trouble = {}) {
  const poseAt = (ms: number): Pose => ({ apart: APART[grip], ...move(ms) });
  const thing = THINGS[grip] ?? null, tracker = new ObjectTracker(), lift = new LiftDetector(), push = new PushDetector();
  let seed = 5, jumps = 0, nitro = 0;
  const jitter = () => (((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5) * 0.02;
  for (let i = 0; i * STEP < seconds * 1000; i++) {
    const ms = i * STEP;
    if (i > 2 && i % 2 === 0) {
      const at = ms - 70, pose = poseAt(at), both = thing ? grips(thing, pose) : fists(pose);
      const size = (thing ? 0.137 : 0.085) * (52 / (pose.z ?? 52));
      const speed = Math.abs((poseAt(at + 20).y ?? 0) - (poseAt(at - 20).y ?? 0)) / 0.04;
      if (mistaken(at)) both[1] = { x: 0.5, y: 0.26 };
      tracker.setHands(speed > blurredAbove ? [] : both.map((p) => ({ x: p.x + jitter(), y: p.y + jitter(), size })), at);
    }
    const reading = tracker.update(photograph({ thing }, poseAt, ms), ms);
    if (!reading) continue;
    if (push.update(reading.closeness, ms)) nitro++;
    if (lift.update(reading, ms)) jumps++;
  }
  return { jumps, nitro };
}

/** 0 before, 1 between, easing over `ease` milliseconds. */
const hold = (ms: number, from: number, to: number, ease: number) => Math.min(1, Math.max(0, (ms - from) / ease)) * Math.min(1, Math.max(0, (to - ms) / ease));
const steering = (ms: number) => 22 * Math.sin(ms / 420);

describe('lifting and lowering what is held', { timeout: 40_000 }, () => {
  it.each(['white paper', 'picture cover', 'fists together', 'fists apart'])('jumps once for each quick lift (%s)', (name) => {
    const seen = play(name, 4.4, (ms) => ({ turn: steering(ms), y: 7 - 12 * hold(ms, 1800, 2400, 210) - 12 * hold(ms, 3200, 3800, 210) }));
    expect(seen).toEqual({ jumps: 2, nitro: 0 });
  });

  // As filmed: fists go from the lap to beside the face in a fifth of a second, again and again, and come down slower.
  it.each(['white paper', 'picture cover', 'fists together', 'fists apart'])('jumps for every quick raise that is only a blur on the way (%s)', (name) => {
    const raised = (ms: number, from: number) => Math.min(1, Math.max(0, (ms - from) / 170)) * Math.min(1, Math.max(0, (from + 950 - ms) / 450));
    const seen = play(name, 5.6, (ms) => ({ turn: steering(ms) * 0.6, y: 10 - 20 * (raised(ms, 1700) + raised(ms, 2950) + raised(ms, 4200)) }), { blurredAbove: 40 });
    expect(seen).toEqual({ jumps: 3, nitro: 0 });
  });

  it.each(['white paper', 'picture cover', 'fists together', 'fists apart'])('does nothing when one hand is mistaken for the face (%s)', (name) => {
    const seen = play(name, 4.2, (ms) => ({ turn: steering(ms), y: 8 }), { mistaken: (ms) => ms > 1500 && ms % 900 < 200 });
    expect(seen.jumps).toBe(0);
  });

  it.each([['white paper', 700], ['ruled notebook', 1700], ['fists together', 1200], ['fists apart', 900]] as const)('does nothing when it dips and comes back up (%s, %i ms)', (name, dip) => {
    const seen = play(name, 4.2, (ms) => ({ turn: steering(ms) * 0.6, y: 3 + 12 * hold(ms, 1600, 1600 + dip, 250) }));
    expect(seen).toEqual({ jumps: 0, nitro: 0 });
  });

  it('still jumps after the player has settled into holding it lower', () => {
    const seen = play('white paper', 10, (ms) => ({ turn: steering(ms) * 0.6, y: 1 + 11 * hold(ms, 1600, 99999, 900) - 12 * hold(ms, 8400, 9000, 210) }));
    expect(seen).toEqual({ jumps: 1, nitro: 0 });
  });

  it.each(['white paper', 'picture cover', 'fists together', 'fists apart'])('counts a push as nitro only, whatever the steering and swaying (%s)', (name) => {
    const seen = play(name, 4.2, (ms) => ({ turn: 34 * Math.sin(ms / 300), x: 3 * Math.sin(ms / 800), y: 8 + 2.5 * Math.sin(ms / 600), z: 52 - 15 * hold(ms, 2400, 2950, 230) }));
    expect(seen).toEqual({ jumps: 0, nitro: 1 });
  });
});

describe('bare hands', { timeout: 40_000 }, () => {
  it.each(['fists together', 'fists apart'])('takes no notice when the hands drift apart and back (%s)', (grip) => {
    const seen = play(grip, 3.6, (ms) => ({ turn: steering(ms) * 0.6, y: 7, apart: APART[grip] + 9 * hold(ms, 1500, 2700, 350) }));
    expect(seen).toEqual({ jumps: 0, nitro: 0 });
  });
});

describe('mouth horn', () => {
  const heard = (openAt: (ms: number) => number) => {
    const horn = new MouthHorn();
    return Array.from({ length: 40 }, (_, i) => horn.update(openAt(i * 100), i * 100));
  };

  it('sounds while the mouth is wide open', () => {
    const sounding = heard((ms) => (ms > 1000 && ms < 2500 ? 0.75 : 0.03));
    expect(sounding.indexOf(true) * 100).toBeLessThanOrEqual(1300);
    expect(sounding.lastIndexOf(true) * 100).toBeLessThanOrEqual(2500);
    expect(sounding.filter(Boolean).length).toBeGreaterThan(11);
  });

  it('stays quiet while the player talks', () => {
    expect(heard((ms) => 0.22 + 0.2 * Math.sin(ms / 90)).some(Boolean)).toBe(false);
  });
});
