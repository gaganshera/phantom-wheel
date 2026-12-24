import { CAR, Car } from './car';
import { randomFrom } from './noise';
import { rightLimit } from './places';

export const RACE = {
  length: 2900,
  /** The start line, just ahead of the first car on the grid. */
  startLine: 48,
  lanes: [-3, 0, 3],
  startCharges: 1,
  maxCharges: 3,
  boostSeconds: 2,
};

/** The other racers, from last to first on the grid. */
export const RIVALS = [
  { name: 'Indigo', paint: 0x0b3fa8, pace: 36 }, { name: 'Saffron', paint: 0xe08a00, pace: 37.2 }, { name: 'Juniper', paint: 0x0d6b48, pace: 38.3 },
  { name: 'Pearl', paint: 0xc9c6bd, pace: 39.2 }, { name: 'Graphite', paint: 0x2a2c34, pace: 39.8 },
];

/** Where each car waits for the start. The player has the last place. */
export const GRID = [{ s: 0, offset: 2.4 }, ...RIVALS.map((_, i) => ({ s: 10 + i * 8, offset: i % 2 ? 2.4 : -2.4 }))];

export function carOnGrid(): Car {
  const car = new Car();
  car.offset = GRID[0].offset;
  return car;
}

export type ItemKind = 'star' | 'nitro' | 'cone' | 'barrier';
export interface Item {
  kind: ItemKind;
  s: number;
  offset: number;
  /** Stars this high can only be reached by jumping. */
  up?: number;
  /** Race time when the player touched it. */
  hitAt: number | null;
}

export interface Rival {
  s: number;
  offset: number;
  angle: number;
  speed: number;
  pace: number;
  lane: number;
  /** Keeps out of the player's way until this race time, after being hooted at. */
  yieldUntil: number;
  /** Race time at the finish line. */
  finishedAt: number | null;
}

export interface Result { name: string; paint: number | null; time: number }

export type RaceEvent = ItemKind | 'bump' | 'boost' | 'finish';

/** How close, along and across the road, counts as touching. */
const TOUCH: Record<ItemKind, [number, number]> = {
  star: [2.6, 1.7], nitro: [2.6, 1.8], cone: [2.2, 1.15], barrier: [2.3, 1.8],
};
/** Jumping this high clears them, in metres. */
const CLEARS = { cone: 0.35, barrier: 0.55 };

/** Lays out obstacles and pickups. One lane always stays clear, never far from the last one. */
export function layCourse(seed: number): Item[] {
  const random = randomFrom(seed);
  const items: Item[] = [];
  const add = (kind: ItemKind, s: number, lane: number) => items.push({ kind, s, offset: RACE.lanes[lane], hitAt: null });
  let clear = 1, lastNitro = -90;
  for (let s = 230; s < RACE.length - 110; s += 78 + random() * 28) {
    clear = Math.max(0, Math.min(2, clear + Math.floor(random() * 3) - 1));
    const others = [0, 1, 2].filter((lane) => lane !== clear);
    const blocked = others[Math.floor(random() * 2)];
    const kind = random();
    if (s - lastNitro > 400) {
      add('nitro', s, clear);
      lastNitro = s;
    } else if (kind < 0.42) {
      for (let i = 0; i < 4; i++) add('star', s + i * 8, clear);
    }
    if (kind < 0.25 || (kind > 0.42 && kind < 0.76)) {
      add('barrier', s, blocked);
      // Both side lanes blocked would leave too narrow a gap in the middle.
      if (clear !== 1 && random() < 0.45) add('barrier', s, others.find((lane) => lane !== blocked)!);
    } else if (kind >= 0.76) {
      for (let i = 0; i < 4; i++) add('cone', s + i * 4.5, blocked);
    }
  }
  // Some barriers have stars above them, for those who jump.
  for (const { s, offset } of items.filter(({ kind }) => kind === 'barrier')) {
    if (random() < 0.4) for (const [along, up] of [[-6, 0.9], [0, 1.35], [6, 0.9]]) items.push({ kind: 'star', s: s + along, offset, up, hitAt: null });
  }
  return items;
}

export class Race {
  time = 0;
  stars = 0;
  hits = 0;
  charges = RACE.startCharges;
  finished = false;
  /** Everyone in finishing order, once the player is home. The player is the one without a paint. */
  results: Result[] = [];
  readonly items: Item[];
  readonly rivals: Rival[];
  private bumpedAt = -Infinity;

  constructor(seed: number) {
    this.items = layCourse(seed);
    this.rivals = RIVALS.map(({ pace }, i) => ({
      ...GRID[i + 1], angle: 0, speed: 0, pace, lane: i % 2 ? 2 : 0, yieldUntil: 0, finishedAt: null,
    }));
  }

  place(car: Car) {
    if (this.finished) return 1 + this.results.findIndex((result) => result.paint === null);
    return 1 + this.rivals.filter((rival) => rival.s > car.s).length;
  }

  /** Spends a charge on a burst of speed. Returns false if there is none to spend. */
  boost(car: Car): boolean {
    if (this.finished || this.charges < 1 || car.boost > 0) return false;
    this.charges--;
    car.boost = RACE.boostSeconds;
    return true;
  }

  /** Cars just ahead move out of the way. Returns how many heard it. */
  honk(car: Car): number {
    const near = this.rivals.filter((rival) => rival.s > car.s - 2 && rival.s < car.s + 45 && Math.abs(rival.offset - car.offset) < 2.4);
    for (const rival of near) rival.yieldUntil = this.time + 2.5;
    return near.length;
  }

  /** Call after the car has moved. */
  update(car: Car, dt: number): RaceEvent[] {
    const events: RaceEvent[] = [];
    if (!this.finished) this.time += dt;
    for (const rival of this.rivals) this.drive(rival, car, dt);
    if (this.finished) return events;
    for (const rival of this.rivals) {
      if (rival.s >= RACE.length) rival.finishedAt ??= this.time - (rival.s - RACE.length) / Math.max(1, rival.speed);
    }

    for (const item of this.items) {
      const [along, across] = TOUCH[item.kind];
      if (item.hitAt !== null || Math.abs(item.s - car.s) > along || Math.abs(item.offset - car.offset) > across) continue;
      if ((item.kind === 'cone' || item.kind === 'barrier') && car.lift > CLEARS[item.kind]) continue;
      if (item.up && car.lift < item.up * 0.45) continue;
      item.hitAt = this.time;
      events.push(item.kind);
      if (item.kind === 'star') this.stars++;
      else if (item.kind === 'nitro') this.charges = Math.min(RACE.maxCharges, this.charges + 1);
      else if (item.kind === 'barrier' || car.boost <= 0) {
        // Nitro smashes straight through cones.
        this.hits++;
        car.slow(item.kind === 'barrier' ? 0.6 : 0.88);
      }
    }
    for (const rival of this.rivals) if (this.touch(rival, car)) events.push('bump');
    if (car.s >= RACE.length) {
      this.time -= (car.s - RACE.length) / Math.max(1, car.speed);
      this.results = this.rank();
      this.finished = true;
      events.push('finish');
    }
    return events;
  }

  /** Finishing order. Anyone still on the road gets the time they are heading for. */
  private rank(): Result[] {
    const rivals = this.rivals.map((rival, i) => ({
      name: RIVALS[i].name, paint: RIVALS[i].paint as number | null,
      time: rival.finishedAt ?? this.time + (RACE.length - rival.s) / rival.pace,
    }));
    return [{ name: 'You', paint: null, time: this.time }, ...rivals].sort((a, b) => a.time - b.time);
  }

  private blockedAhead(rival: Rival, lane: number) {
    const offset = RACE.lanes[lane];
    return this.items.some((item) => item.hitAt === null && (item.kind === 'barrier' || item.kind === 'cone')
        && item.s > rival.s - 3 && item.s < rival.s + 80 && Math.abs(item.offset - offset) < 1.5)
      || this.rivals.some((other) => other !== rival && other.s > rival.s - 5 && other.s < rival.s + 16
        && Math.abs(other.offset - offset) < 1.8);
  }

  private drive(rival: Rival, car: Car, dt: number) {
    if (this.blockedAhead(rival, rival.lane)) {
      const free = [0, 1, 2].filter((lane) => !this.blockedAhead(rival, lane))
        .sort((a, b) => Math.abs(RACE.lanes[a] - rival.offset) - Math.abs(RACE.lanes[b] - rival.offset));
      if (free.length) rival.lane = free[0];
    }
    if (rival.yieldUntil > this.time && Math.abs(RACE.lanes[rival.lane] - car.offset) < 2.2) {
      const free = [0, 1, 2].filter((lane) => Math.abs(RACE.lanes[lane] - car.offset) >= 2.2 && !this.blockedAhead(rival, lane))
        .sort((a, b) => Math.abs(RACE.lanes[a] - rival.offset) - Math.abs(RACE.lanes[b] - rival.offset));
      if (free.length) rival.lane = free[0];
    }
    // Rivals ease off a little when far ahead and push when behind, to keep it close.
    const lead = Math.max(-1, Math.min(1, (rival.s - car.s) / 215));
    let target = rival.pace * (1 - lead * 0.09);
    const ahead = this.rivals.find((other) => other !== rival && other.s > rival.s && other.s < rival.s + 8
      && Math.abs(other.offset - rival.offset) < 1.8);
    if (ahead) target = Math.min(target, ahead.speed * 0.95);
    // After the finish, everyone behind the player slows down and follows.
    const home = this.finished && rival.s < car.s;
    if (home) target = Math.min(target, Math.max(0, car.speed + (car.s - rival.s - 10) * 0.7));
    rival.speed += Math.max((home ? -40 : -16) * dt, Math.min(9.6 * dt, target - rival.speed));

    const want = RACE.lanes[rival.lane] - rival.offset;
    const sideways = Math.max(-3.2, Math.min(3.2, want * 1.6)) * (rival.yieldUntil > this.time ? 1.5 : 1) * Math.min(1, rival.speed / 10);
    rival.offset += sideways * dt;
    rival.angle += (Math.atan2(sideways, Math.max(6, rival.speed)) - rival.angle) * Math.min(1, dt * 8);
    rival.s += rival.speed * dt;
  }

  /** Cars push each other aside, and whoever is behind loses speed. */
  private touch(rival: Rival, car: Car): boolean {
    const along = rival.s - car.s, across = rival.offset - car.offset;
    if (car.lift > 1.05 || Math.abs(along) > 4.3 || Math.abs(across) > 1.95) return false;
    const push = (1.95 - Math.abs(across)) * 0.5 * (Math.sign(across) || 1);
    if (Math.abs(across) > 1.15 || Math.abs(along) < 2.5) {
      car.offset = Math.max(-CAR.railLimit, Math.min(rightLimit(car.s), car.offset - push));
      rival.offset += push;
      car.slow(0.985);
    } else if (along > 0) {
      car.slow(Math.min(1, (rival.speed * 0.86) / Math.max(1, car.speed)));
      rival.speed += 1.5;
      car.s = Math.min(car.s, rival.s - 4.3);
    } else {
      rival.speed = Math.min(rival.speed, car.speed * 0.86);
      rival.s = car.s - 4.3;
    }
    if (this.time - this.bumpedAt < 0.9) return false;
    this.bumpedAt = this.time;
    return true;
  }
}

export const POINTS = { place: 100, star: 25, hit: -25, clean: 200 };

/** Final score: finishing place and stars, less a little for each hit, and a bonus for a clean run. */
export function finalScore(place: number, stars: number, hits: number) {
  return Math.max(0, (7 - place) * POINTS.place + stars * POINTS.star + hits * POINTS.hit + (hits === 0 ? POINTS.clean : 0));
}

/**
 * Steers around obstacles and towards pickups, from -1 to 1. Used behind the menus
 * and by the tests, so it only knows what a player can see.
 */
export function autopilot(car: Car, race: Race | null, curvature: (s: number) => number): number {
  let target = 0;
  if (race) {
    const costs = RACE.lanes.map((lane) => {
      let cost = Math.abs(lane - car.offset) * 0.25;
      for (const item of race.items) {
        const ahead = item.s - car.s;
        if (item.hitAt !== null || item.up || ahead < -2 || ahead > 95 || Math.abs(item.offset - lane) > 1.5) continue;
        cost += (item.kind === 'barrier' ? 40 : item.kind === 'cone' ? 12 : item.kind === 'nitro' ? -5 : -2) * (1 - Math.max(0, ahead) / 138);
      }
      for (const rival of race.rivals) {
        const ahead = rival.s - car.s;
        if (ahead > -4 && ahead < 36 && Math.abs(rival.offset - lane) < 1.9) cost += 14 * (1 - Math.max(0, ahead) / 55);
      }
      return cost;
    });
    target = RACE.lanes[costs.indexOf(Math.min(...costs))];
  }
  return Math.max(-1, Math.min(1, curvature(car.s + 14) * 12.5 - (car.offset - target) * 0.14 - car.angle * 0.75));
}
