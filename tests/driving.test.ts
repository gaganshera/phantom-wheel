import { describe, expect, it } from 'vitest';
import { Car } from '../src/game/car';
import { curvatureAt } from '../src/game/road';
import { Steering, tiltToSteer, TUNING } from '../src/steering';

const DEG = Math.PI / 180;

function calibrated(tilt: number) {
  const steering = new Steering();
  steering.startCalibration();
  let time = 0;
  while (steering.calibrate(tilt, 'line', time) < 1) time += 33;
  return { steering, time };
}

describe('steering', () => {
  it('ignores small wobbles and limits big tilts', () => {
    expect(tiltToSteer(2 * DEG)).toBe(0);
    expect(tiltToSteer(80 * DEG)).toBe(1);
    expect(tiltToSteer(-20 * DEG)).toBeLessThan(-0.2);
  });

  it('treats the calibrated position as straight ahead', () => {
    const { steering, time } = calibrated(8 * DEG);
    for (let i = 1; i < 30; i++) steering.observe(8 * DEG, 'line', time + i * 33);
    expect(steering.steer(time + 29 * 33)).toBe(0);
  });

  it('restarts calibration when the paper moves', () => {
    const steering = new Steering();
    steering.startCalibration();
    for (let t = 0; t < 2900; t += 33) steering.calibrate(0, 'line', t);
    expect(steering.calibrate(20 * DEG, 'line', 2930)).toBe(0);
  });

  it('holds, then straightens, when the paper disappears', () => {
    const { steering, time } = calibrated(0);
    let t = time;
    for (let i = 0; i < 30; i++) steering.observe(30 * DEG, 'line', (t += 33));
    const before = steering.steer(t);
    expect(before).toBeGreaterThan(0.5);
    expect(steering.steer(t + 200)).toBe(before);
    expect(steering.steer(t + TUNING.straightMs)).toBe(0);
  });
});

describe('response', () => {
  /** Follows a swinging tilt seen through a camera whose frames are `age` ms old, with jitter. */
  function follow(age: number) {
    const { steering, time } = calibrated(0);
    const tilt = (ms: number) => 20 * DEG * Math.sin((ms / 1000) * 3);
    let seed = 3;
    const jitter = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 1.6 * DEG;
    let error = 0, count = 0;
    for (let now = 0; now < 6000; now += 33) {
      if (now >= age) steering.observe(tilt(now - age) + jitter(), 'hands', time + now - age);
      if (now > 1000) { error += (steering.angle(time + now) - tilt(now)) ** 2; count++; }
    }
    return Math.sqrt(error / count) / DEG;
  }

  it('keeps up with a moving hand', () => {
    expect(follow(35)).toBeLessThan(2.5);
    expect(follow(80)).toBeLessThan(4.5);
  });

  it('stays still when the hands only tremble', () => {
    const { steering, time } = calibrated(0);
    let seed = 5, most = 0;
    for (let i = 1; i < 200; i++) {
      seed = (seed * 16807) % 2147483647;
      steering.observe((seed / 2147483647 - 0.5) * 1.6 * DEG, 'hands', time + i * 33);
      most = Math.max(most, Math.abs(steering.angle(time + i * 33 + 30)));
    }
    expect(most / DEG).toBeLessThan(1.5);
    expect(steering.steer(time + 199 * 33 + 30)).toBe(0);
  });
});

/** Drives 60 s. The driver looks ahead and reacts late, like a person watching a screen. */
function drive(steerFor: (car: Car) => number, delayMs: number) {
  const car = new Car();
  const dt = 1 / 60;
  const queue: number[] = Array(Math.round(delayMs / 1000 / dt)).fill(0);
  let onRoad = 0;
  for (let t = 0; t < 60; t += dt) {
    queue.push(Math.max(-1, Math.min(1, steerFor(car))));
    car.update(queue.shift()!, 1, dt);
    if (car.onRoad) onRoad += dt;
  }
  return onRoad / 60;
}

describe('car', () => {
  it('can be kept on the road with a 300 ms reaction delay', () => {
    const share = drive((car) => curvatureAt(car.s + 14) * 12 - car.offset * 0.08 - car.angle * 0.5, 300);
    expect(share).toBeGreaterThan(0.99);
  });

  it('leaves the road if nobody steers', () => {
    expect(drive(() => 0, 0)).toBeLessThan(0.85);
  });

  it('turns right for positive steering', () => {
    const car = new Car();
    for (let i = 0; i < 120; i++) car.update(0.5, 1, 1 / 60);
    expect(car.offset).toBeGreaterThan(1);
  });
});
