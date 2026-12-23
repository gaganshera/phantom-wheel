import { describe, expect, it } from 'vitest';
import { Sharpness } from '../src/game/sharpness';

const run = (sharpness: Sharpness, seconds: number, dt: (value: number) => number) => {
  let changes = 0;
  for (let t = 0; t < seconds;) { const step = dt(sharpness.value); t += step; if (sharpness.update(step)) changes++; }
  return changes;
};

describe('sharpness', () => {
  it('ignores stutters while loading', () => {
    const sharpness = new Sharpness();
    run(sharpness, 3.5, () => 0.05);
    run(sharpness, 20, () => 1 / 60);
    expect(sharpness.value).toBe(1);
  });

  it('lowers when slow and returns to full once smooth', () => {
    const sharpness = new Sharpness();
    run(sharpness, 12, () => 0.03);
    expect(sharpness.value).toBeLessThan(0.8);
    run(sharpness, 90, () => 1 / 60);
    expect(sharpness.value).toBe(1);
  });

  it('settles instead of flicking up and down when full sharpness is too much', () => {
    const sharpness = new Sharpness();
    const slowWhenSharp = (value: number) => (value > 0.9 ? 0.026 : 1 / 60);
    run(sharpness, 120, slowWhenSharp);
    expect(run(sharpness, 60, slowWhenSharp)).toBeLessThanOrEqual(2);
    expect(sharpness.value).toBeGreaterThanOrEqual(0.72);
  });
});
