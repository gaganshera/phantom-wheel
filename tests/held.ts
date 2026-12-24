import type { Frame } from '../src/vision/paper';
import type { Point } from '../src/vision/types';

/**
 * Pictures of a player holding things in front of a webcam, in true perspective: the object leans back,
 * is turned slightly to one side, may be folded open, and blurs when it moves. Used to test tracking on
 * objects that look nothing like a clean sheet of paper.
 */
export type Rgb = readonly [number, number, number];
/** Colour at a point on the object: u from -1 to 1 along it, v from -1 to 1 down it. Lengths are in centimetres. */
type Print = (u: number, v: number, x: number, y: number) => Rgb;

export interface Thing {
  /** Size in centimetres. */
  w: number;
  h: number;
  print: Print;
  /** How far each half is folded towards the camera, in degrees. */
  fold?: number;
  /** Leaning back and turned aside, in degrees. */
  lean?: number;
  yaw?: number;
}

const DEG = Math.PI / 180;
const F = 285; // focal length in pixels at 320 wide, as in most laptop cameras
export const WIDTH = 320, HEIGHT = 240;

const white: Rgb = [236, 233, 224], ink: Rgb = [46, 46, 54];
const text = (x: number, y: number, pitch: number, seed: number) => {
  const row = Math.floor(y / pitch), across = Math.sin(row * 12.9 + Math.floor(x / 0.45) * 78.2 + seed) * 43758.5;
  return (y / pitch - row) < 0.45 && across - Math.floor(across) > 0.28;
};
/** Artwork full of slanted shapes, like a film poster or a novel's cover. */
const artwork: Print = (u, v) => {
  if (v > 0.25 + 0.75 * Math.abs(u - 0.25)) return [38, 58, 70];
  if (v > 0.05 + 0.95 * Math.abs(u + 0.45)) return [92, 74, 88];
  if (Math.hypot(u - 0.45, (v + 0.35) * 1.3) < 0.28) return [240, 196, 96];
  return [196 - v * 40, 96 + v * 30, 70 + u * 20];
};

export const THINGS: Record<string, Thing> = {
  'white paper': { w: 29.7, h: 21, print: () => white },
  'paper with a line': { w: 29.7, h: 21, print: (_u, v) => (Math.abs(v) < 0.05 ? ink : white) },
  'ruled notebook': { w: 29, h: 21, print: (_u, v, x, y) => (v < -0.93 && Math.abs(x % 1.2) < 0.4 ? ink : (y + 20) % 0.8 < 0.09 ? [170, 184, 208] : white) },
  'plain dark book': { w: 24, h: 17, print: (_u, v, x, y) => (Math.abs(v) < 0.3 && Math.abs(x) < 7 && text(x, y, 2.4, 1) ? [206, 178, 110] : [54, 34, 40]) },
  'picture cover': { w: 24, h: 17, print: (u, v, x, y) => (v < -0.55 && Math.abs(u) < 0.8 && text(x, y, 1.9, 2) ? white : artwork(u, v, x, y)) },
  'cover with a pale label': { w: 24, h: 17, print: (u, v, x, y) => (Math.hypot((u - 0.35) * 1.4, v + 0.1) < 0.5 ? white : artwork(u, -v, x, y)) },
  'upright book': { w: 15, h: 22, print: (u, v, x, y) => (v > 0.5 && Math.abs(u) < 0.8 && text(x, y, 1.6, 3) ? white : artwork(u, v, x, y)) },
  'open book': { w: 34, h: 22, fold: 16, print: (u, v, x, y) => (Math.abs(u) < 0.02 ? [120, 112, 104] : Math.abs(v) < 0.82 && Math.abs(u) > 0.12 && Math.abs(u) < 0.9 && text(x, y + 20, 0.9, 4) ? [96, 94, 96] : white) },
  'open magazine': { w: 38, h: 27, fold: 10, print: (u, v, x, y) => (u < 0 ? artwork(u * 2 + 1, v, x, y) : Math.abs(v) < 0.85 && u > 0.08 && u < 0.92 && text(x, y + 20, 0.9, 5) ? [90, 90, 96] : white) },
  'brown cardboard': { w: 30, h: 20, print: () => [168, 126, 82] },
  'dark tablet': { w: 25, h: 17.5, print: (u, v) => (Math.abs(u) > 0.93 || Math.abs(v) > 0.91 ? [30, 30, 34] : [16 + 20 * Math.max(0, u + v), 18 + 22 * Math.max(0, u + v), 26 + 26 * Math.max(0, u + v)]) },
};

export interface Pose {
  /** How far the player has turned it, in degrees, clockwise in the picture. */
  turn: number;
  /** Middle of the object relative to the camera, in centimetres: right, down, away. */
  x?: number;
  y?: number;
  z?: number;
  /** Distance between bare fists, in centimetres. Joined unless given. */
  apart?: number;
}
export interface Scene {
  thing: Thing | null;
  light?: number;
  grain?: number;
  /** Share of the time between pictures that the shutter stays open. */
  shutter?: number;
  seed?: number;
}

type Vec = [number, number, number];

/** Unit vectors along and down the object. The player turns it in its own leaning plane, like a wheel. */
function axes(thing: Thing, turn: number, side: -1 | 0 | 1): [Vec, Vec] {
  const lean = (thing.lean ?? 16) * DEG, yaw = (thing.yaw ?? 6) * DEG, fold = side * (thing.fold ?? 0) * DEG, a = turn * DEG;
  const place = ([x, y, z]: Vec): Vec => {
    const x1 = x * Math.cos(a) - y * Math.sin(a), y1 = x * Math.sin(a) + y * Math.cos(a);
    const y2 = y1 * Math.cos(lean) - z * Math.sin(lean), z2 = y1 * -Math.sin(lean) - z * Math.cos(lean) + 0;
    return [x1 * Math.cos(yaw) + z2 * Math.sin(yaw), y2, -x1 * Math.sin(yaw) + z2 * Math.cos(yaw)];
  };
  return [place([Math.cos(fold), 0, Math.sin(fold) * side]), place([0, 1, 0])];
}

const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const middle = ({ x = 0, y = 6, z = 52 }: Pose): Vec => [x, y, z];
const project = ([x, y, z]: Vec): Point => ({ x: WIDTH / 2 + (F * x) / z, y: HEIGHT / 2 + (F * y) / z });

/** Where the hands are in the picture, 0..1: gripping both ends a little below the middle. */
export function grips(thing: Thing, pose: Pose): [Point, Point] {
  const c = middle(pose);
  return ([-1, 1] as const).map((side) => {
    const [along, down] = axes(thing, pose.turn, side);
    const p = project([0, 1, 2].map((i) => c[i] + along[i] * side * (thing.w / 2 + 1.5) + down[i] * 1.5) as Vec);
    return { x: p.x / WIDTH, y: p.y / HEIGHT };
  }) as [Point, Point];
}

/** Two bare fists, joined or held apart as if around a wheel. */
export function fists(pose: Pose): [Point, Point] {
  const c = middle(pose), a = pose.turn * DEG, half = (pose.apart ?? 10) / 2;
  return ([-1, 1] as const).map((side) => {
    const p = project([c[0] + side * half * Math.cos(a), c[1] + side * half * Math.sin(a), c[2]]);
    return { x: p.x / WIDTH, y: p.y / HEIGHT };
  }) as [Point, Point];
}

/** Wall with a door frame, shelf and picture; a striped shirt; a face. */
function room(px: number, py: number): Rgb {
  if (Math.hypot((px - 160) / 27, (py - 62) / 36) < 1) return [204, 158, 130];
  if (py > 104 + ((px - 160) / 16) ** 2 * 0.8 && Math.abs(px - 160) < 100) return py % 11 < 3 ? [150, 158, 176] : [58, 70, 104];
  if (px > 268 && px < 274) return [92, 78, 66];
  if (px < 74 && py > 88 && py < 93) return [84, 66, 50];
  if (px < 66 && py > 52 && py < 88) return [[120, 52, 46], [60, 84, 110], [172, 150, 104], [70, 96, 74]][Math.max(0, Math.floor(px / 7)) % 4] as unknown as Rgb;
  return [156, 154, 148];
}

/** Lines between the fingers of a bare fist: where, and half as wide as. Uneven, as on a real hand. */
const KNUCKLES = [[-2.9, 0.22], [-0.7, 0.3], [1.2, 0.18], [3.3, 0.26]];

/** One camera picture. `poseAt` gives the pose at any moment, so movement blurs as it does on a real camera. */
export function photograph(scene: Scene, poseAt: (ms: number) => Pose, ms: number): Frame {
  const { thing, light = 1, grain = 5, shutter = 0.6, seed = 1 } = scene;
  const sums = new Float32Array(WIDTH * HEIGHT * 3), data = new Uint8ClampedArray(WIDTH * HEIGHT * 4), samples = 4;
  for (let n = 0; n < samples; n++) {
    const pose = poseAt(ms + (n / (samples - 1) - 0.5) * 33 * shutter), c = middle(pose);
    const ox = (n % 2) * 0.5 - 0.25, oy = (n >> 1) * 0.5 - 0.25;
    const halves = thing && (thing.fold ? [-1, 1] as const : [0] as const).map((side) => {
      const [along, down] = axes(thing, pose.turn, side), normal = cross(along, down);
      return { side, along, down, normal, far: dot(normal, c) };
    });
    const hands = thing ? grips(thing, pose) : fists(pose);
    const a = Math.atan2((hands[1].y - hands[0].y) * HEIGHT, (hands[1].x - hands[0].x) * WIDTH), ca = Math.cos(a), sa = Math.sin(a);
    const palm = F / c[2];
    for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
      const px = x + ox, py = y + oy, ray: Vec = [(px - WIDTH / 2) / F, (py - HEIGHT / 2) / F, 1];
      let rgb: Rgb | null = null;
      for (let k = 0; k < 2 && !rgb; k++) {
        const dx = px - hands[k].x * WIDTH, dy = py - hands[k].y * HEIGHT, u = (dx * ca + dy * sa) / palm, v = (-dx * sa + dy * ca) / palm;
        const out = k ? u : -u;
        // A fist beside the object, with a thumb lying across its front.
        if (Math.hypot((out - 1.5) / 4, v / 5) < 1) rgb = (thing ? v % 2.4 > 1.9 || v % 2.4 < -1.9 : KNUCKLES.some(([at, wide]) => Math.abs(v - at - out * 0.12) < wide)) ? [158, 108, 84] : [208, 158, 130];
        else if (thing && Math.hypot((out + 2.5) / 3.2, (v + 1.5) / 1.3) < 1) rgb = [214, 166, 138];
      }
      if (!rgb && thing) for (const { side, along, down, normal, far } of halves!) {
        const t = far / dot(normal, ray), hit: Vec = [ray[0] * t - c[0], ray[1] * t - c[1], ray[2] * t - c[2]];
        const gx = dot(hit, along), gy = dot(hit, down);
        if (Math.abs(gy) > thing.h / 2 || Math.abs(gx) > thing.w / 2 || gx * side < 0) continue;
        const shade = side ? 1 - side * 0.09 : 1, print = thing.print((gx / thing.w) * 2, (gy / thing.h) * 2, gx, gy);
        rgb = [print[0] * shade, print[1] * shade, print[2] * shade];
      }
      rgb ??= room(px, py);
      const i = (y * WIDTH + x) * 3;
      sums[i] += rgb[0]; sums[i + 1] += rgb[1]; sums[i + 2] += rgb[2];
    }
  }
  let random = (seed * 7919 + Math.round(ms) * 31) % 2147483646 + 1;
  for (let i = 0; i < WIDTH * HEIGHT; i++) {
    const shade = light * (0.86 + 0.24 * ((i % WIDTH) / WIDTH)) / samples;
    for (let k = 0; k < 3; k++) {
      random = (random * 16807) % 2147483647;
      data[i * 4 + k] = sums[i * 3 + k] * shade + (random / 2147483647 - 0.5) * 2 * grain;
    }
    data[i * 4 + 3] = 255;
  }
  return { data, width: WIDTH, height: HEIGHT };
}
