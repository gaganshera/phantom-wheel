import type { Frame } from '../src/vision/paper';

export interface Shot {
  /** Image angle in degrees, y down. */
  angle: number;
  line?: boolean;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
  /** Overall light level. */
  light?: number;
  noise?: number;
  wall?: [number, number, number];
  thumbs?: boolean;
  paper?: boolean;
  lineThickness?: number;
  page?: [number, number, number];
  face?: [number, number, number];
  /** Large pale fists wrapped around both ends. */
  fists?: boolean;
  /** Faint ruled lines and a spiral binding along the top. */
  ruled?: boolean;
  /** Average neighbouring samples, as a lens does. */
  soft?: boolean;
  /** Size of fixed details, for drawing enlarged. */
  scale?: number;
}

/** Paints a player holding a sheet of paper: wall, dark shirt, face, thumbs, uneven light. */
export function draw(shot: Shot, w = 320, h = 240): Frame {
  if (shot.soft) return soften(shot, w, h);
  const { angle, line = true, width = 130, height = 92, x = w / 2, y = h * 0.6, light = 1, noise = 5,
    wall = [120, 128, 138], thumbs = true, paper = true, lineThickness = 5, page = [238, 236, 230], ruled = false, scale: k0 = 1, face = [205, 160, 132], fists = false } = shot;
  const data = new Uint8ClampedArray(w * h * 4);
  const c = Math.cos((angle * Math.PI) / 180), s = Math.sin((angle * Math.PI) / 180);
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      let rgb = wall;
      if (Math.abs(px - w / 2) < 75 * k0 && py > h * 0.48) rgb = [52, 60, 92];
      if (Math.hypot((px - w / 2) / (28 * k0), (py - h * 0.24) / (38 * k0)) < 1) rgb = face;
      const u = (px - x) * c + (py - y) * s, v = -(px - x) * s + (py - y) * c;
      if (paper && Math.abs(u) < width / 2 && Math.abs(v) < height / 2) {
        rgb = page;
        if (ruled && (v + height / 2) % (8 * k0) < 0.8 * k0) rgb = [176, 188, 208];
        if (ruled && v < -height / 2 + 5 * k0 && (u + width / 2) % (6 * k0) < 2.4 * k0) rgb = [50, 50, 55];
        if (line && Math.abs(v) < lineThickness / 2) rgb = [35, 35, 45];
      }
      if (thumbs && paper && Math.hypot((Math.abs(u) - width / 2 + 3 * k0) / (13 * k0), (v - 4 * k0) / (8 * k0)) < 1) rgb = [200, 150, 122];
      if (fists && paper && Math.hypot((Math.abs(u) - width / 2 - 6 * k0) / (17 * k0), (v - 4 * k0) / (24 * k0)) < 1) rgb = [240, 212, 190];
      const shade = light * (0.88 + 0.24 * (px / w));
      const i = (py * w + px) * 4;
      for (let k = 0; k < 3; k++) data[i + k] = rgb[k] * shade + random() * 2 * noise;
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

/** Draws at twice the size and averages it down. */
function soften(shot: Shot, w: number, h: number): Frame {
  const k = 2;
  const big = draw({
    ...shot, soft: false, noise: (shot.noise ?? 5) * k, x: (shot.x ?? w / 2) * k, y: (shot.y ?? h * 0.6) * k,
    width: (shot.width ?? 130) * k, height: (shot.height ?? 92) * k, lineThickness: (shot.lineThickness ?? 5) * k, scale: k,
  }, w * k, h * k);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) sum += big.data[((y * k + j) * w * k + x * k + i) * 4 + c];
        data[(y * w + x) * 4 + c] = sum / (k * k);
      }
    }
  }
  return { data, width: w, height: h };
}
