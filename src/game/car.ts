import { rightLimit } from './places';
import { curvatureAt, ROAD_HALF_WIDTH } from './road';

export const CAR = {
  topSpeed: 40,
  boostSpeed: 54,
  offRoadSpeed: 29,
  /** How quickly grass slows the car: gently, so there is time to steer back. */
  offRoadDrag: 9,
  acceleration: 15,
  /** How quickly it slows when the paper is out of view, and after the finish. */
  easeOff: 24,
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
  /** The guard rail on the sea side. The other side changes along the way: see `rightLimit`. */
  railLimit: ROAD_HALF_WIDTH + 1.5,
  /** Jumping: speed upwards, pull back down, and the rest between jumps in seconds. */
  jump: 6.6, gravity: 15, jumpRest: 0.45,
  /** Share of the steering that still works in the air. */
  airSteer: 0.4,
};

/** Arcade car that lives in road coordinates: distance along, offset right, angle to road. */
export class Car {
  s = 0;
  offset = 0;
  angle = 0;
  speed = 0;
  /** Seconds of nitro left. */
  boost = 0;
  /** Metres above the road, and speed upwards. */
  lift = 0;
  rise = 0;
  private rest = 0;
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

  get flying() {
    return this.lift > 0;
  }

  /** Leaps over whatever is ahead. Returns false if the car cannot jump now. */
  jump(): boolean {
    if (this.flying || this.rest > 0 || this.speed < 8) return false;
    this.rise = CAR.jump;
    this.lift = 0.001;
    return true;
  }

  /** Returns true at the moment of landing. */
  update(steer: number, throttle: number, dt: number): boolean {
    this.rest = Math.max(0, this.rest - dt);
    let landed = false;
    if (this.flying) {
      this.rise -= CAR.gravity * dt;
      this.lift += this.rise * dt;
      if (this.lift <= 0) {
        this.lift = this.rise = 0;
        this.rest = CAR.jumpRest;
        landed = true;
      }
    }
    this.boost = Math.max(0, this.boost - dt);
    const top = this.boost > 0 ? CAR.boostSpeed : CAR.topSpeed;
    const target = (this.onRoad || this.flying ? top : CAR.offRoadSpeed) * throttle;
    // Nitro runs out gently instead of slamming on the brakes.
    const slowing = this.flying ? 2 : throttle < 1 ? CAR.easeOff : this.onRoad ? 9 : CAR.offRoadDrag;
    const change = target > this.speed ? (this.boost > 0 ? CAR.acceleration * 2.4 : this.recovering ? CAR.recovery : CAR.acceleration) : slowing;
    this.speed += Math.max(-change * dt, Math.min(change * dt, target - this.speed));
    if (!this.onRoad) this.recovering = true;
    else if (this.speed >= CAR.topSpeed * 0.98) this.recovering = false;

    const grip = Math.min(1, this.speed / 8);
    const calm = Math.min(1, CAR.calmSpeed / Math.max(1, this.speed));
    const turn =
      steer * CAR.turnRate * grip * calm * (this.flying ? CAR.airSteer : 1) -
      this.angle * CAR.align * grip -
      curvatureAt(this.s) * this.speed * CAR.bendPull * calm * calm;
    this.angle = Math.max(-CAR.maxAngle, Math.min(CAR.maxAngle, this.angle + turn * dt));
    this.s += Math.cos(this.angle) * this.speed * dt;
    this.offset += Math.sin(this.angle) * this.speed * dt;
    this.offset = Math.max(-CAR.railLimit, Math.min(rightLimit(this.s), this.offset));
    return landed;
  }
}
