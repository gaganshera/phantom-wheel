import { describe, expect, it } from 'vitest';
import { CAR, Car } from '../src/game/car';
import { autopilot, carOnGrid, finalScore, GRID, layCourse, Race, RACE, type RaceEvent } from '../src/game/race';
import { curvatureAt } from '../src/game/road';
import { PushDetector } from '../src/steering';
import { ObjectTracker } from '../src/vision/fuse';

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
type Driver = (car: Car, race: Race) => number;

/** Runs a whole race with steering that arrives `delay` seconds late. */
function run(seed: number, driver: Driver, { delay = 0.25, nitro = true } = {}) {
  const car = carOnGrid(), race = new Race(seed), dt = 1 / 60;
  const queue: number[] = Array(Math.round(delay / dt)).fill(0);
  const events: RaceEvent[] = [];
  let place = 0;
  for (let t = 0; t < 240 && !race.finished; t += dt) {
    queue.push(driver(car, race));
    if (nitro && car.onRoad && car.speed > 32) race.boost(car);
    car.update(queue.shift()!, 1, dt);
    events.push(...race.update(car, dt));
    place = race.place(car);
  }
  return { car, race, place, time: race.time, hits: race.hits, stars: race.stars, finished: race.finished, events };
}
const careful: Driver = (car, race) => autopilot(car, race, curvatureAt);
/** Stays on the road but looks at nothing else. */
const careless: Driver = (car) => autopilot(car, null, curvatureAt);

describe('course', () => {
  it.each(SEEDS)('always leaves a wide enough gap (course %i)', (seed) => {
    const items = layCourse(seed);
    for (const { s } of items.filter((item) => item.kind === 'barrier')) {
      const blocked = items.filter((item) => item.kind === 'barrier' && Math.abs(item.s - s) < 10).map((item) => item.offset);
      let widest = 0, open = 0;
      for (let x = -4.5; x <= 4.5; x += 0.1) {
        open = blocked.some((b) => Math.abs(b - x) < 1.8) ? 0 : open + 0.1;
        widest = Math.max(widest, open);
      }
      expect(widest).toBeGreaterThan(2.4);
    }
  });

  it('has a good mix of things on it', () => {
    for (const seed of SEEDS) {
      const count = (kind: string) => layCourse(seed).filter((item) => item.kind === kind).length;
      expect(count('nitro')).toBeGreaterThanOrEqual(5);
      expect(count('star')).toBeGreaterThanOrEqual(16);
      expect(count('barrier')).toBeGreaterThanOrEqual(8);
    }
  });
});

describe('race', () => {
  it('rewards good driving', () => {
    const good = SEEDS.map((seed) => run(seed, careful));
    const plain = SEEDS.map((seed) => run(seed, careful, { nitro: false }));
    const slow = SEEDS.map((seed) => run(seed, careful, { delay: 0.4 }));
    const bad = SEEDS.map((seed) => run(seed, careless, { nitro: false }));
    const show = (name: string, list: typeof good) => console.log(name.padEnd(9), list.map((r) => `#${r.place} ${r.time.toFixed(0)}s ${r.hits}h ${r.stars}*`).join('  '));
    show('careful', good); show('no nitro', plain); show('slowhands', slow); show('careless', bad);
    const average = (list: typeof good) => list.reduce((sum, r) => sum + r.place, 0) / list.length;
    expect([...good, ...plain, ...bad].every((r) => r.finished)).toBe(true);
    expect(average(good)).toBeLessThan(2);
    expect(average(plain)).toBeGreaterThan(average(good));
    expect(average(slow)).toBeLessThan(3.5);
    expect(average(bad)).toBeGreaterThan(average(good) + 0.5);
    // Hits are gentle on speed, so dodging has to pay off in points.
    const points = (list: typeof good) => list.reduce((sum, r) => sum + finalScore(r.place, r.stars, r.hits), 0) / list.length;
    expect(points(good)).toBeGreaterThan(points(bad) * 3);
    expect(points(plain)).toBeGreaterThan(points(bad) * 2);
    for (const r of good) expect(r.time).toBeGreaterThan(55);
    for (const r of bad) expect(r.time).toBeLessThan(120);
  });

  it('spends nitro only when there is some', () => {
    const car = new Car(), race = new Race(1);
    expect(race.boost(car)).toBe(true);
    expect(race.boost(car)).toBe(false);
    car.boost = 0;
    expect(race.boost(car)).toBe(false);
  });

  it('gets back up to speed quickly after a hit', () => {
    for (const [kind, lowest, seconds] of [['barrier', 0.55, 0.75], ['cone', 0.85, 0.25]] as const) {
      const car = new Car(), race = new Race(1);
      race.rivals.length = 0;
      race.items.splice(0, race.items.length, { kind, s: 20, offset: 0, hitAt: null });
      car.s = 19;
      car.speed = CAR.topSpeed;
      race.update(car, 1 / 60);
      expect(race.hits).toBe(1);
      expect(car.speed).toBeGreaterThan(CAR.topSpeed * lowest);
      let time = 0;
      for (; car.speed < CAR.topSpeed * 0.98; time += 1 / 60) car.update(0, 1, 1 / 60);
      expect(time).toBeLessThan(seconds);
    }
  });

  it('forgives a trip onto the grass, but the road stays faster', () => {
    const distance = (offRoadSeconds: number) => {
      const car = new Car();
      let slowest = CAR.topSpeed;
      car.speed = CAR.topSpeed;
      for (let t = 0; t < 8; t += 1 / 60) {
        car.offset = t < offRoadSeconds ? 7 : 0;
        car.angle = 0;
        car.update(0, 1, 1 / 60);
        slowest = Math.min(slowest, car.speed);
      }
      return { slowest, lost: CAR.topSpeed * 8 - car.s };
    };
    const brief = distance(0.6), long = distance(8);
    expect(brief.slowest).toBeGreaterThan(CAR.topSpeed * 0.85);
    expect(brief.lost).toBeLessThan(4);
    expect(long.slowest).toBeGreaterThan(CAR.topSpeed * 0.7);
    expect(long.lost).toBeGreaterThan(50);
  });

  it('lines everyone up behind the start line without touching', () => {
    for (const { s } of GRID) expect(s + 2.75).toBeLessThan(RACE.startLine - 1.2);
    for (const a of GRID) for (const b of GRID) if (a !== b) expect(Math.abs(a.s - b.s) > 5 || Math.abs(a.offset - b.offset) > 2.2).toBe(true);
    const race = new Race(1);
    expect(race.place(carOnGrid())).toBe(6);
    expect(race.update(carOnGrid(), 0)).toEqual([]);
  });

  it('ranks all six cars in the order they come home', () => {
    for (const seed of SEEDS) for (const driver of [careful, careless]) {
      const { car, race, place } = run(seed, driver);
      const times = race.results.map((result) => result.time);
      expect(times).toHaveLength(6);
      expect(times).toEqual([...times].sort((a, b) => a - b));
      expect(race.results[place - 1]).toMatchObject({ paint: null, time: race.time });
      // The table must not change as the others drive on.
      const before = structuredClone(race.results);
      for (let i = 0; i < 300; i++) { car.update(autopilot(car, null, curvatureAt), 0.6, 1 / 60); race.update(car, 1 / 60); }
      expect(race.results).toEqual(before);
      expect(race.place(car)).toBe(place);
    }
  });

  it('has rivals follow the slowing car after the finish instead of driving through it', () => {
    let closest = Infinity, followed = 0;
    for (const seed of SEEDS) {
      const { car, race } = run(seed, careful), behind = race.rivals.filter((rival) => rival.s < car.s - 4.3);
      for (let i = 0; i < 600; i++) {
        car.update(autopilot(car, null, curvatureAt), 0.6, 1 / 60);
        race.update(car, 1 / 60);
        for (const rival of race.rivals) if (Math.abs(rival.s - car.s) < 4) closest = Math.min(closest, Math.abs(rival.offset - car.offset));
      }
      for (const rival of behind) expect(rival.s).toBeLessThan(car.s - 4.3);
      followed += behind.length;
    }
    expect(followed).toBeGreaterThan(10);
    expect(closest).toBeGreaterThan(1.8);
  });

  it('ends at the finish line', () => {
    const car = new Car(), race = new Race(1);
    car.s = RACE.length;
    expect(race.update(car, 0.016)).toContain('finish');
    const time = race.time;
    race.update(car, 0.016);
    expect(race.time).toBe(time);
  });
});

describe('push for nitro', () => {
  /** Feeds hand positions at a changing distance and counts the pushes noticed. */
  function pushes(scaleAt: (ms: number) => number, tiltAt = (_ms: number) => 0) {
    const tracker = new ObjectTracker(), detector = new PushDetector();
    let seed = 11, count = 0;
    const jitter = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.012;
    for (let ms = 0; ms < 9000; ms += 40) {
      const half = 0.2 * scaleAt(ms), a = tiltAt(ms);
      tracker.setHands([-1, 1].map((side) => ({
        x: 0.5 + side * half * Math.cos(a) + jitter(), y: 0.6 + side * half * Math.sin(a) * (4 / 3) + jitter(),
      })), ms);
      const reading = tracker.fromHands(ms);
      if (reading && detector.update(reading.closeness, ms)) count++;
    }
    return count;
  }
  const bump = (ms: number, at: number) => 1 + 0.35 * Math.exp(-(((ms - at) / 260) ** 2));

  it('notices each push once', () => {
    expect(pushes((ms) => bump(ms, 3000) * bump(ms, 6500))).toBe(2);
  });

  it('ignores steering, swaying and slowly leaning in', () => {
    expect(pushes(() => 1, (ms) => 0.6 * Math.sin(ms / 400))).toBe(0);
    expect(pushes((ms) => 1 + 0.05 * Math.sin(ms / 700))).toBe(0);
    expect(pushes((ms) => 1 + ms / 40000)).toBe(0);
  });
});
