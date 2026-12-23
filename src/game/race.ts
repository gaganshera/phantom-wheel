import { CAR, type Car } from './car';
import { randomFrom } from './noise';

export const RACE = {
  length: 2900,
  lanes: [-3, 0, 3],
  startCharges: 1,
  maxCharges: 3,
  boostSeconds: 2,
};

export type ItemKind = 'star' | 'nitro' | 'cone' | 'barrier';
export interface Item {
  kind: ItemKind;
  s: number;
  offset: number;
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
}

export type RaceEvent = ItemKind | 'bump' | 'boost' | 'finish';

/** How close, along and across the road, counts as touching. */
const TOUCH: Record<ItemKind, [number, number]> = {
  star: [2.6, 1.7], nitro: [2.6, 1.8], cone: [2.2, 1.15], barrier: [2.3, 1.8],
};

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
  return items;
}

export class Race {
  time = 0;
  stars = 0;
  hits = 0;
  charges = RACE.startCharges;
  finished = false;
  readonly items: Item[];
  readonly rivals: Rival[];
  private bumpedAt = -Infinity;

  constructor(seed: number) {
    this.items = layCourse(seed);
    this.rivals = [36, 37.2, 38.3, 39.2, 39.8].map((pace, i) => ({
      s: 10 + i * 8, offset: i % 2 ? 2.4 : -2.4, angle: 0, speed: 0, pace, lane: i % 2 ? 2 : 0,
    }));
  }

  place(car: Car) {
    return 1 + this.rivals.filter((rival) => rival.s > car.s).length;
  }

  /** Spends a charge on a burst of speed. Returns false if there is none to spend. */
  boost(car: Car): boolean {
    if (this.finished || this.charges < 1 || car.boost > 0) return false;
    this.charges--;
    car.boost = RACE.boostSeconds;
    return true;
  }

  /** Call after the car has moved. */
  update(car: Car, dt: number): RaceEvent[] {
    const events: RaceEvent[] = [];
    if (!this.finished) this.time += dt;
    for (const rival of this.rivals) this.drive(rival, car, dt);
    if (this.finished) return events;

    for (const item of this.items) {
      const [along, across] = TOUCH[item.kind];
      if (item.hitAt !== null || Math.abs(item.s - car.s) > along || Math.abs(item.offset - car.offset) > across) continue;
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
      this.finished = true;
      events.push('finish');
    }
    return events;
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
    // Rivals ease off a little when far ahead and push when behind, to keep it close.
    const lead = Math.max(-1, Math.min(1, (rival.s - car.s) / 215));
    let target = rival.pace * (1 - lead * 0.09);
    const ahead = this.rivals.find((other) => other !== rival && other.s > rival.s && other.s < rival.s + 8
      && Math.abs(other.offset - rival.offset) < 1.8);
    if (ahead) target = Math.min(target, ahead.speed * 0.95);
    rival.speed += Math.max(-16 * dt, Math.min(9.6 * dt, target - rival.speed));

    const want = RACE.lanes[rival.lane] - rival.offset;
    const sideways = Math.max(-3.2, Math.min(3.2, want * 1.6)) * Math.min(1, rival.speed / 10);
    rival.offset += sideways * dt;
    rival.angle += (Math.atan2(sideways, Math.max(6, rival.speed)) - rival.angle) * Math.min(1, dt * 8);
    rival.s += rival.speed * dt;
  }

  /** Cars push each other aside, and whoever is behind loses speed. */
  private touch(rival: Rival, car: Car): boolean {
    const along = rival.s - car.s, across = rival.offset - car.offset;
    if (Math.abs(along) > 4.3 || Math.abs(across) > 1.95) return false;
    const push = (1.95 - Math.abs(across)) * 0.5 * (Math.sign(across) || 1);
    if (Math.abs(across) > 1.15 || Math.abs(along) < 2.5) {
      car.offset = Math.max(-CAR.railLimit, Math.min(CAR.grassLimit, car.offset - push));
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
        if (item.hitAt !== null || ahead < -2 || ahead > 95 || Math.abs(item.offset - lane) > 1.5) continue;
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
