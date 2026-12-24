import { describe, expect, it } from 'vitest';
import { TUNING } from '../src/steering';
import { ObjectTracker } from '../src/vision/fuse';
import type { Frame } from '../src/vision/paper';
import type { Point } from '../src/vision/types';
import { draw, type Shot } from './draw';

const DEG = Math.PI / 180;
const angles = [-60, -45, -30, -15, -5, 0, 5, 15, 30, 45, 60];

/** Sweeps from level to the target angle, as a player would, and reads the last frame. */
function sweep(shot: Shot) {
  const tracker = new ObjectTracker();
  let result = null;
  for (let i = 0; i <= 8; i++) {
    const at = { ...shot, angle: (shot.angle * i) / 8 };
    result = tracker.update(draw(at), i * 33);
  }
  return result;
}

const palms = (angle: number, span = 0.42) => [-1, 1].map((side) => ({
  x: 0.5 + (side * span * Math.cos(angle * DEG)) / 2,
  y: 0.6 + (side * span * Math.sin(angle * DEG) * (320 / 240)) / 2,
}));

/** One picture with the hands found in it. */
function once(frame: Frame, hands: Point[]) {
  const tracker = new ObjectTracker();
  tracker.setHands(hands, 0);
  return tracker.update(frame, 0);
}

describe('paper tracking', { timeout: 30_000 }, () => {
  it.each(angles)('reads the drawn line at %i°', (angle) => {
    const result = sweep({ angle })!;
    expect(result.source).toBe('line');
    expect(Math.abs(result.tilt / DEG + angle)).toBeLessThan(1.5);
  });

  it.each(angles)('reads blank paper at %i°', (angle) => {
    const result = sweep({ angle, line: false })!;
    expect(result.source).toBe('paper');
    expect(Math.abs(result.tilt / DEG + angle)).toBeLessThan(2.5);
  });

  it.each<[string, Shot]>([
    ['dim light', { angle: 20, light: 0.45, noise: 9 }],
    ['strong light', { angle: -20, light: 1.15 }],
    ['far away', { angle: 20, width: 76, height: 54, lineThickness: 3 }],
    ['close up', { angle: -20, width: 210, height: 148, lineThickness: 9 }],
    ['off to one side', { angle: 25, x: 95, y: 120 }],
    ['a square sheet', { angle: -25, width: 100, height: 100 }],
    ['an upright sheet', { angle: 20, width: 80, height: 113 }],
    ['blank paper in dim light', { angle: 20, light: 0.45, noise: 9, line: false }],
  ])('copes with %s', (_, shot) => {
    const result = sweep(shot)!;
    expect(result).not.toBeNull();
    expect(Math.abs(result.tilt / DEG + shot.angle)).toBeLessThan(3);
  });

  it.each([-25, 0, 25])('finds the line against a white wall once it has turned with the hands, at %i°', (angle) => {
    const tracker = new ObjectTracker();
    let result: ReturnType<ObjectTracker['update']> = null;
    for (let i = 0; i <= 40; i++) {
      const turnAt = (n: number) => angle + (n < 30 ? 14 * Math.sin((n / 30) * Math.PI * 2) : 0);
      tracker.setHands(palms(turnAt(i - 2)), i * 33 - 60);
      result = tracker.update(draw({ angle: turnAt(i), wall: [236, 235, 230], soft: true }), i * 33);
    }
    expect(result!.source).toBe('line');
    expect(Math.abs(result!.tilt / DEG + angle)).toBeLessThan(2);
  });

  const things: [string, Shot][] = [
    ['a ruled notebook', { angle: 0, line: false, ruled: true }],
    ['a ruled notebook against a pale wall', { angle: 0, line: false, ruled: true, wall: [222, 220, 214] }],
    ['brown cardboard', { angle: 0, line: false, page: [168, 126, 82] }],
    ['a dark book', { angle: 0, line: false, page: [58, 30, 34] }],
    ['a blue folder in dim light', { angle: 0, line: false, page: [60, 110, 180], light: 0.55 }],
  ];

  it.each(things)('follows %s through a full swing', (_, thing) => {
    const tracker = new ObjectTracker(), errors: number[] = [];
    for (let i = 0; i <= 40; i++) {
      const angle = 30 * Math.sin(i / 6), time = i * 33;
      // The hands are seen late, and sit 5 degrees off the object.
      tracker.setHands(palms(30 * Math.sin((i - 2) / 6) + 5), time - 60);
      const result = tracker.update(draw({ ...thing, angle, soft: true }), time);
      expect(result, `frame ${i}`).not.toBeNull();
      if (i > 8) errors.push(result!.tilt / DEG + angle);
    }
    // Holding it straight before the race cancels a steady offset, but not a wandering one.
    const middle = [...errors].sort((a, b) => a - b)[errors.length >> 1];
    expect(Math.abs(middle)).toBeLessThan(6);
    for (const error of errors) expect(Math.abs(error - middle)).toBeLessThan(4);
  });

  it.each(things)('keeps following %s while the hands are hidden', (_, thing) => {
    const tracker = new ObjectTracker();
    let gap = 0; // the game steers on through gaps shorter than holdMs
    for (let i = 0; i <= 60; i++) {
      const angle = 22 * Math.sin(i / 9), time = i * 33;
      // One hand slips out of sight, then both, for 1.3 s in all.
      const seen = i < 20 ? palms(angle) : i < 35 ? palms(angle).slice(0, 1) : [];
      tracker.setHands(seen, time - 30);
      const result = tracker.update(draw({ ...thing, angle, soft: true }), time);
      gap = result ? 0 : gap + 33;
      expect(gap, `gap at frame ${i}`).toBeLessThan(TUNING.holdMs);
      if (result) expect(Math.abs(result.tilt / DEG + angle), `${result.source}, frame ${i}`).toBeLessThan(6);
    }
  });

  it.each(things)('starts with %s when only one hand is found', (_, thing) => {
    const tracker = new ObjectTracker();
    let seen = 0;
    for (let i = 0; i <= 45; i++) {
      const angle = i < 10 ? 0 : 22 * Math.sin((i - 10) / 9), time = i * 33;
      tracker.setHands(palms(angle).slice(1), time - 30);
      const result = tracker.update(draw({ ...thing, angle, soft: true }), time);
      if (!result) continue;
      seen++;
      expect(Math.abs(result.tilt / DEG + angle), `${result.source}, frame ${i}`).toBeLessThan(6);
    }
    expect(seen).toBeGreaterThan(40);
  });

  it('lets go once the object has been put down', () => {
    const tracker = new ObjectTracker();
    let result = null;
    const [held, empty] = [true, false].map((paper) => draw({ angle: 0, paper, page: [58, 30, 34], line: false, soft: true }));
    for (let i = 0; i <= 100; i++) {
      const holding = i < 20;
      tracker.setHands(holding ? palms(0) : [], i * 33 - 30);
      result = tracker.update(holding ? held : empty, i * 33);
    }
    expect(result).toBeNull();
  });

  it('falls back to the hands when it cannot see the sheet', () => {
    const result = once(draw({ angle: 0, paper: false }), palms(18))!;
    expect(result.source).toBe('hands');
    expect(result.tilt / DEG).toBeCloseTo(-18, 0);
  });

  it('reports nothing when there is no paper', () => {
    expect(once(draw({ angle: 0, paper: false }), [])).toBeNull();
  });

  it('sees a notebook through pale fists, without finding the hands', () => {
    const tracker = new ObjectTracker();
    let missed = 0;
    for (let i = 0; i <= 50; i++) {
      const angle = i < 8 ? 0 : 25 * Math.sin((i - 8) / 9);
      const result = tracker.update(draw({ angle, line: false, ruled: true, fists: true, soft: true }), i * 33);
      if (!result) missed++;
      else expect(Math.abs(result.tilt / DEG + angle), `${result.source}, frame ${i}`).toBeLessThan(6);
    }
    expect(missed).toBeLessThan(4);
  });

  it.each([true, false])('keeps up with fast swings while hand positions arrive late (pale fists: %s)', (fists) => {
    const tracker = new ObjectTracker();
    const angleAt = (ms: number) => 30 * Math.sin(ms / 160);
    const palms = (ms: number) => [-1, 1].map((side) => {
      const a = angleAt(ms) * DEG;
      return { x: (160 + side * 68 * Math.cos(a)) / 320, y: (144 + side * 68 * Math.sin(a)) / 240 };
    });
    for (let i = 0; i < 32; i++) {
      const ms = i * 33;
      if (i > 3 && i % 3 === 0) tracker.setHands(palms(ms - 100), ms - 100);
      const result = tracker.update(draw({ angle: angleAt(ms), line: false, ruled: true, fists, soft: true }), ms);
      expect(result, `frame ${i}`).not.toBeNull();
      expect(Math.abs(result!.tilt / DEG + angleAt(ms)), `${result!.source}, frame ${i}`).toBeLessThan(6);
    }
  });

  it.each([100, 200])('finds the paper again at once after a %i ms gap in the pictures', (gap) => {
    const tracker = new ObjectTracker();
    const angleAt = (ms: number) => 30 * Math.sin(ms / 160);
    for (let i = 0, ms = 0; i < 30; i++, ms += i % 6 ? 33 : gap) {
      const result = tracker.update(draw({ angle: angleAt(ms), line: false, ruled: true, soft: true }), ms);
      expect(result, `frame ${i}`).not.toBeNull();
      expect(Math.abs(result!.tilt / DEG + angleAt(ms)), `${result!.source}, frame ${i}`).toBeLessThan(6);
    }
  });

  it('keeps up when the paper is snapped from side to side faster than the camera can follow', () => {
    const tracker = new ObjectTracker();
    let angle = 0, missed = 0;
    for (let i = 0; i < 90; i++) {
      angle += ((i < 12 ? 0 : Math.floor(i / 12) % 2 ? 35 : -30) - angle) * 0.4;
      const result = tracker.update(draw({ angle, line: false, ruled: true, fists: true, soft: true }), i * 33);
      if (!result) missed++;
      else expect(Math.abs(result.tilt / DEG + angle), `frame ${i}`).toBeLessThan(6);
    }
    expect(missed).toBeLessThan(3);
  });

  it('does not take a pale face for paper', () => {
    for (const light of [0.4, 0.55, 0.7, 1, 1.15]) {
      expect(once(draw({ angle: 0, paper: false, light, face: [214, 196, 184], soft: true }), []), `light ${light}`).toBeNull();
    }
  });

  it('is not fooled by unevenly lit walls', () => {
    for (const light of [0.4, 0.6, 0.8, 1, 1.15]) {
      for (const noise of [0, 1, 3, 6, 10]) {
        const frame = draw({ angle: 0, paper: false, light, noise });
        expect(once(frame, []), `light ${light}, noise ${noise}`).toBeNull();
      }
    }
  });

  it('is fast enough for live video', () => {
    const tracker = new ObjectTracker();
    const frame = draw({ angle: 12 });
    tracker.update(frame, 0);
    const start = performance.now();
    for (let i = 1; i <= 30; i++) tracker.update(frame, i * 33);
    const each = (performance.now() - start) / 30;
    console.log(`paper tracking: ${each.toFixed(1)} ms per frame`);
    expect(each).toBeLessThan(33);
  });
});
