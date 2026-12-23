/** Slower than this per picture means the computer is struggling. Tracking needs the graphics chip too. */
const TOO_SLOW = 0.0195;
/** Loading causes stutters that say nothing about how fast the computer is. */
const WARM_UP = 4;
const LEAST = 0.55;
const STEP = 0.85;

/** Picks how sharp to draw: lower when the computer cannot keep up, back up again when it can. */
export class Sharpness {
  value = 1;
  private pace = 1 / 60;
  private running = 0;
  private sinceChange = 0;
  /** Seconds of smooth running before trying a sharper picture. Doubles each time that turns out too much. */
  private patience = 6;
  private raised = false;

  /** Call once per picture. Returns true when the sharpness changed. */
  update(dt: number): boolean {
    this.running += dt;
    if (this.running < WARM_UP) return false;
    this.sinceChange += dt;
    // One long pause, such as switching tabs, counts no more than a slow picture.
    this.pace += (Math.min(dt, 0.034) - this.pace) * 0.02;
    if (this.pace > TOO_SLOW && this.sinceChange > 2.5 && this.value > LEAST) {
      if (this.raised) this.patience = Math.min(600, this.patience * 2);
      return this.change(this.value * STEP, false);
    }
    if (this.value < 1 && this.pace < 0.0176 && this.sinceChange > this.patience) return this.change(Math.min(1, this.value / STEP), true);
    return false;
  }

  private change(value: number, raised: boolean) {
    this.value = value;
    this.raised = raised;
    this.sinceChange = 0;
    this.pace = 1 / 60;
    return true;
  }
}
