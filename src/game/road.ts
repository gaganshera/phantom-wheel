/** An endless winding road. `s` is the distance driven along its centre in metres. */
export const ROAD_HALF_WIDTH = 5.5;

export interface RoadPoint {
  x: number;
  y: number;
  z: number;
  /** 0 faces -z; positive turns right. */
  heading: number;
}

const STEP = 2;

/** Eases bends and hills in after a flat, straight start. */
function ramp(s: number): number {
  const t = Math.min(1, Math.max(0, (s - 40) / 120));
  return t * t * (3 - 2 * t);
}

/** Sweeping bends that never double back. */
export function headingAt(s: number): number {
  return ramp(s) * (0.62 * Math.sin(s / 71) + 0.3 * Math.sin(s / 37 + 1.3) + 0.25 * Math.sin(s / 163));
}

/** Height of the road. Only for looks; hills do not change the car's speed. */
export function heightAt(s: number): number {
  return ramp(s) * (3.2 * Math.sin(s / 83) + 1.6 * Math.sin(s / 41 + 2));
}

/** Positive bends right. */
export function curvatureAt(s: number): number {
  return (headingAt(s + 1) - headingAt(s - 1)) / 2;
}

export class Road {
  private xs = [0];
  private zs = [0];

  at(s: number): RoadPoint {
    if (s < 0) return { x: 0, y: 0, z: -s, heading: 0 };
    const i = Math.floor(s / STEP);
    while (this.xs.length < i + 2) {
      const last = this.xs.length - 1;
      const heading = headingAt((last + 0.5) * STEP);
      this.xs.push(this.xs[last] + Math.sin(heading) * STEP);
      this.zs.push(this.zs[last] - Math.cos(heading) * STEP);
    }
    const f = s / STEP - i;
    return {
      x: this.xs[i] + (this.xs[i + 1] - this.xs[i]) * f,
      y: heightAt(s),
      z: this.zs[i] + (this.zs[i + 1] - this.zs[i]) * f,
      heading: headingAt(s),
    };
  }
}
