import { describe, expect, it } from 'vitest';
import { CAR } from '../src/game/car';
import { blend, chooseGear, RECORDINGS, rpmIn, SONGS } from '../src/game/sound';

describe('recordings', () => {
  it('has a file for every sound and song', () => {
    const present = Object.keys(import.meta.glob('/public/{sounds,music}/*.{flac,mp3}'));
    const music = [...SONGS.map((song) => song.file), 'result-win', 'result-end'];
    for (const name of RECORDINGS) expect(present).toContain(`/public/sounds/${name}.flac`);
    for (const name of music) expect(present).toContain(`/public/music/${name}.mp3`);
  });

  it('blends engine loops smoothly, never more than two at once', () => {
    const names = ['idle1280', 'off2000', 'on3300', 'on4000', 'on8000'];
    let before = blend(names, 800);
    for (let rpm = 800; rpm < 9000; rpm += 10) {
      const now = blend(names, rpm);
      expect(now.filter((w) => w > 0).length).toBeLessThanOrEqual(2);
      expect(now.reduce((sum, w) => sum + w * w, 0)).toBeCloseTo(1, 5);
      now.forEach((w, i) => expect(Math.abs(w - before[i])).toBeLessThan(0.1));
      before = now;
    }
  });
});

describe('gearbox', () => {
  it('climbs through the gears and never flickers', () => {
    let gear = 0, changes = 0;
    for (let speed = 0; speed <= CAR.topSpeed; speed += 0.05) {
      const next = chooseGear(speed, gear);
      if (next !== gear) changes++;
      gear = next;
      expect(rpmIn(gear, speed)).toBeLessThan(7100);
      expect(chooseGear(speed - 0.6, gear)).toBe(gear);
    }
    expect(changes).toBe(4);
  });

  it('cruises at relaxed revs and drops a gear after a crash', () => {
    const cruise = chooseGear(CAR.topSpeed, 0);
    expect(rpmIn(cruise, CAR.topSpeed)).toBeLessThan(6500);
    expect(chooseGear(CAR.topSpeed * 0.6, cruise)).toBeLessThan(cruise);
    expect(chooseGear(CAR.boostSpeed, cruise)).toBeGreaterThan(cruise);
  });
});
