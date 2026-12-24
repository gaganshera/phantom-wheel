import { describe, expect, it } from 'vitest';
import { ObjectTracker } from '../src/vision/fuse';
import type { Frame } from '../src/vision/paper';
import { fists, grips, photograph, THINGS, type Pose } from './held';

const DEG = Math.PI / 180, STEP = 33, FRAMES = 75;

/** Bare fists, by how far apart they are in centimetres. */
const APART: Record<string, number> = { 'fists together': 10, 'fists apart': 32 };
const poseAt = (ms: number): Pose => {
  const t = Math.max(0, ms - 500) / 1000;
  return { turn: 24 * Math.sin(t * 3.4), x: 2 * Math.sin(ms / 900), y: 6 + Math.sin(ms / 700), z: 52 };
};

/** Drawing the pictures is slow, so each object is drawn once. */
const drawn = new Map<string, Frame[]>();
function pictures(name: string) {
  let frames = drawn.get(name);
  if (!frames) drawn.set(name, frames = Array.from({ length: FRAMES }, (_, i) => photograph({ thing: THINGS[name] ?? null }, (ms) => ({ ...poseAt(ms), apart: APART[name] }), i * STEP)));
  return frames;
}

/** Swings something in a realistic room and returns how far each reading strays from its own centre. */
function swing(name: string, handsSeen: (frame: number) => number) {
  const thing = THINGS[name] ?? null, tracker = new ObjectTracker();
  let seed = 5;
  const jitter = () => (((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5) * 0.02;
  const errors: number[] = [];
  let missed = 0;
  for (let i = 0; i < FRAMES; i++) {
    const ms = i * STEP;
    if (i > 2 && i % 2 === 0) {
      const at = ms - 70, both = thing ? grips(thing, poseAt(at)) : fists({ ...poseAt(at), apart: APART[name] });
      // How wide a hand looks at this distance; closed fists look narrower.
      const size = thing ? 0.137 : 0.085;
      tracker.setHands(both.slice(0, handsSeen(i)).map((p) => ({ x: p.x + jitter(), y: p.y + jitter(), size })), at);
    }
    const result = tracker.update(pictures(name)[i], ms);
    if (i < 6) continue;
    if (result) errors.push(-result.tilt / DEG - poseAt(ms).turn);
    else missed++;
  }
  const middle = [...errors].sort((a, b) => a - b)[errors.length >> 1];
  const strays = errors.map((e) => Math.abs(e - middle)).sort((a, b) => a - b);
  const jumps = errors.filter((e, i) => i && Math.abs(e - errors[i - 1]) > 5).length;
  return { worst: strays[Math.floor(strays.length * 0.95)], jumps, missed };
}

describe('holding real things in a cluttered room', { timeout: 30_000 }, () => {
  it.each(['fists together', 'fists apart', 'plain dark book', 'picture cover', 'open book', 'ruled notebook', 'dark tablet'])('follows %s smoothly', (name) => {
    const { worst, jumps, missed } = swing(name, () => 2);
    // Drawn fists far apart have little detail to follow. Filmed ones stay within 2 degrees.
    expect(worst).toBeLessThan(name === 'fists apart' ? 6.5 : 5);
    expect(jumps).toBe(0);
    expect(missed).toBe(0);
  });

  it.each(['plain dark book', 'picture cover'])('keeps following %s while a hand slips out of sight', (name) => {
    const { worst, missed } = swing(name, (i) => (i % 40 > 28 ? 1 : 2));
    expect(worst).toBeLessThan(7);
    expect(missed).toBe(0);
  });
});
