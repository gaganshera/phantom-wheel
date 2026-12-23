import { curvatureAt, ROAD_HALF_WIDTH } from './road';

export const CAR = {
  topSpeed: 40,
  boostSpeed: 54,
  offRoadSpeed: 29,
  /** How quickly grass slows the car: gently, so there is time to steer back. */
  offRoadDrag: 9,
  acceleration: 15,
  braking: 24,
  /** Quick pick-up after a crash, a bump or a trip onto the grass. */
  recovery: 32,
  /** Above this speed the steering calms down, so going faster does not make the car twitchy. */
  calmSpeed: 26,
  /** How fast full lock turns the car, rad/s. */
  turnRate: 1.15,
  /** How strongly the car settles back in line with the road. */
  align: 1.5,
  /** Share of each bend the player has to steer through themselves. */
  bendPull: 0.6,
  maxAngle: 0.65,
  halfWidth: 0.95,
  /** Furthest the car can stray: a guard rail on the sea side, grass on the other. */
  railLimit: ROAD_HALF_WIDTH + 1.5,
  grassLimit: ROAD_HALF_WIDTH + 5,
};

/** Arcade car that lives in road coordinates: distance along, offset right, angle to road. */
export class Car {
  s = 0;
  offset = 0;
  angle = 0;
  speed = 0;
  /** Seconds of nitro left. */
  boost = 0;
  /** Getting back up to speed after losing some. */
  private recovering = false;

  get onRoad() {
    return Math.abs(this.offset) <= ROAD_HALF_WIDTH - CAR.halfWidth;
  }

  /** Loses speed, keeping this share of it, then picks up again quickly. */
  slow(keep: number) {
    this.speed *= keep;
    this.recovering = true;
  }

  update(steer: number, throttle: number, dt: number) {
    this.boost = Math.max(0, this.boost - dt);
    const top = this.boost > 0 ? CAR.boostSpeed : CAR.topSpeed;
    const target = (this.onRoad ? top : CAR.offRoadSpeed) * throttle;
    // Nitro runs out gently instead of slamming on the brakes.
    const slowing = throttle < 1 ? CAR.braking : this.onRoad ? 9 : CAR.offRoadDrag;
    const change = target > this.speed ? (this.boost > 0 ? CAR.acceleration * 2.4 : this.recovering ? CAR.recovery : CAR.acceleration) : slowing;
    this.speed += Math.max(-change * dt, Math.min(change * dt, target - this.speed));
    if (!this.onRoad) this.recovering = true;
    else if (this.speed >= CAR.topSpeed * 0.98) this.recovering = false;

    const grip = Math.min(1, this.speed / 8);
    const calm = Math.min(1, CAR.calmSpeed / Math.max(1, this.speed));
    const turn =
      steer * CAR.turnRate * grip * calm -
      this.angle * CAR.align * grip -
      curvatureAt(this.s) * this.speed * CAR.bendPull * calm * calm;
    this.angle = Math.max(-CAR.maxAngle, Math.min(CAR.maxAngle, this.angle + turn * dt));
    this.s += Math.cos(this.angle) * this.speed * dt;
    this.offset += Math.sin(this.angle) * this.speed * dt;
    this.offset = Math.max(-CAR.railLimit, Math.min(CAR.grassLimit, this.offset));
  }
}
