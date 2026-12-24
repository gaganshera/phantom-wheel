import { describe, expect, it } from 'vitest';
import { Car } from '../src/game/car';
import { Ghost, Recorder } from '../src/game/ghost';
import { layCourse, Race } from '../src/game/race';

describe('ghost car', () => {
  const car = new Car(), recorder = new Recorder(), seen: number[] = [];
  for (let i = 0; i <= 1200; i++) {
    recorder.add(i / 60, car);
    seen.push(car.s);
    car.update(0, 1, 1 / 60);
  }
  const ghost = new Ghost(recorder.finish(20));

  it('is where the car was at each moment', () => {
    for (const i of [0, 77, 400, 1003]) expect(ghost.at(i / 60)!.s).toBeCloseTo(seen[i], 0);
  });

  it('knows when it passed each point, and stops at the end of its run', () => {
    for (const i of [120, 600, 1100]) expect(ghost.timeAt(seen[i])).toBeCloseTo(i / 60, 1);
    expect(ghost.at(25)).toBeNull();
  });
});

describe('jumping and hooting', () => {
  it('clears a barrier in the air, and hits it on the ground', () => {
    const outcome = (jumpAt: number) => {
      const race = new Race(4), car = new Car(), barrier = race.items.find(({ kind }) => kind === 'barrier')!;
      race.rivals.length = 0;
      car.s = barrier.s - 40;
      car.speed = 40;
      const events: string[] = [];
      while (car.s < barrier.s + 12) {
        car.offset = barrier.offset;
        if (car.s > barrier.s - jumpAt) car.jump();
        car.update(0, 1, 1 / 60);
        events.push(...race.update(car, 1 / 60));
      }
      return events;
    };
    expect(outcome(-99)).toContain('barrier');
    // Any lift within a comfortable stretch before the barrier does it.
    for (const early of [10, 16, 22, 28]) expect(outcome(early)).not.toContain('barrier');
  });

  it('gives high stars only to those who jump', () => {
    const high = layCourse(4).filter(({ up }) => up);
    expect(high.length).toBeGreaterThan(5);
    for (const lift of [0, 1.2]) {
      const race = new Race(4), car = new Car();
      race.rivals.length = 0;
      Object.assign(car, { s: high[0].s, offset: high[0].offset, lift });
      expect(race.update(car, 0.016).includes('star')).toBe(lift > 0);
    }
  });

  it('makes the car in front move over', () => {
    const across = (honk: boolean) => {
      const race = new Race(2), car = new Car(), [rival] = race.rivals;
      race.rivals.length = 1;
      race.items.length = 0;
      Object.assign(rival, { s: 20, offset: -3, lane: 0, speed: 36 });
      Object.assign(car, { s: 0, offset: -3, speed: 36 });
      if (honk) expect(race.honk(car)).toBe(1);
      for (let i = 0; i < 90; i++) { car.s += 0.6; race.update(car, 1 / 60); }
      return Math.abs(rival.offset - car.offset);
    };
    expect(across(false)).toBeLessThan(0.5);
    expect(across(true)).toBeGreaterThan(2);
  });
});
