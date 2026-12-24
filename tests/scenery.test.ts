import { describe, expect, it } from 'vitest';
import { groundBeside } from '../src/game/coast';
import { PLACES, rightLimit, SEA_LEVEL } from '../src/game/places';
import { layCourse, RACE } from '../src/game/race';
import { heightAt, Road, ROAD_HALF_WIDTH } from '../src/game/road';

const road = new Road();

describe('the land around the road', () => {
  it('never covers the road or its verges', () => {
    const over: string[] = [];
    for (let s = 5; s < RACE.length + 200; s += 5) for (const d of [-7.5, -ROAD_HALF_WIDTH, 0, ROAD_HALF_WIDTH, 7.5]) {
      if (groundBeside(road, s, d) > heightAt(s) - 0.02) over.push(`${s} m, ${d} m across`);
    }
    expect(over).toEqual([]);
  });

  it('drops to the sea under the bridge', () => {
    const middle = (PLACES.bridge.from + PLACES.bridge.to) / 2;
    for (const d of [-20, 0, 20]) expect(groundBeside(road, middle, d)).toBeLessThan(SEA_LEVEL);
  });

  it('keeps cars inside the walls of the bridge and the gallery, with every lane still open', () => {
    for (const { from, to } of [PLACES.bridge, PLACES.gallery]) for (let s = from; s < to; s += 5) expect(rightLimit(s)).toBeLessThan(ROAD_HALF_WIDTH + 2);
    for (const { s, offset } of layCourse(3)) expect(Math.abs(offset)).toBeLessThan(rightLimit(s));
  });
});
