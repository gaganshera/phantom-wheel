/**
 * Where the landmarks are and how they shape the land. The ground, the plants, the buildings
 * and the driving limits all read this, so they always agree. Distances are in metres:
 * `s` along the road, `d` across it, negative towards the sea.
 */
import { smooth } from './noise';
import { ROAD_HALF_WIDTH } from './road';

export const SEA_LEVEL = -15;
/** Room for the road and its verges on the bridge and in the gallery. */
export const DECK = ROAD_HALF_WIDTH + 3.1;

export const PLACES = {
  start: { from: 0, to: 62 },
  lighthouse: { s: 398, d: -33 },
  village: { from: 596, to: 762 },
  bridge: { from: 1062, to: 1172 },
  mills: { from: 1478, to: 1546 },
  gallery: { from: 1582, to: 1702 },
  castle: { s: 2012, d: 98 },
  flowers: { from: 2062, to: 2214 },
  finish: { from: 2806, to: 2962 },
};

/** 1 within a stretch of road, easing to 0 over `edge` metres outside it. */
const within = (s: number, { from, to }: { from: number; to: number }, edge: number) => smooth(from - edge, from, s) * smooth(to + edge, to, s);
const bump = (v: number, width: number) => Math.exp(-((v / width) ** 2));

/** How much of a cove the sea has cut under the road here, 0 to 1. */
export const coveAt = (s: number) => smooth(PLACES.bridge.from + 2, PLACES.bridge.from + 26, s) * smooth(PLACES.bridge.to - 2, PLACES.bridge.to - 26, s);

/** Extra metres of flat land before the drop to the sea. */
export const headlandAt = (s: number) => 34 * bump(s - PLACES.lighthouse.s, 42) + 26 * within(s, PLACES.finish, 30) + 12 * within(s, PLACES.start, 30);

/** How far the land is levelled for fields, stands and houses, 0 to 1. */
export function levelAt(s: number, d: number) {
  if (d < 0) return 0;
  const stands = Math.max(within(s, PLACES.start, 25), within(s, PLACES.finish, 25)) * smooth(46, 30, d);
  const field = within(s, PLACES.flowers, 30) * smooth(100, 62, d);
  return Math.max(stands, field);
}

/** Land added on top of the natural hills. */
export function raiseAt(s: number, d: number) {
  const cliff = within(s, PLACES.gallery, 14) * (smooth(9.6, 13, d) * 8.4 + smooth(13, 60, d) * 16);
  const castle = 24 * bump(d - PLACES.castle.d, 40) * bump(s - PLACES.castle.s, 58);
  const mills = 7 * within(s, PLACES.mills, 30) * bump(d - 42, 24);
  const village = within(s, PLACES.village, 40) * smooth(14, 80, d) * 15;
  // Never on the road itself.
  return d < 0 ? 0 : cliff + (castle + mills + village) * smooth(9, 22, d);
}

/** False where a tree or bush would grow through something. */
export function plantable(s: number, d: number, tall: boolean) {
  const { start, lighthouse, village, bridge, mills, gallery, castle, flowers, finish } = PLACES;
  const on = (place: { from: number; to: number }, edge = 0) => s > place.from - edge && s < place.to + edge;
  if (on(bridge, 8) && Math.abs(d) < 60) return false;
  if (on(gallery, 10) && d > -14 && d < 19) return false;
  if ((on(start, 14) || on(finish, 12)) && d > 7 && d < 30) return !tall && d < 9;
  if (on(finish, 12) && d < -9 && d > -34) return false;
  if (on(flowers, 6) && d > 10.5 && d < 66) return false;
  if (Math.abs(s - lighthouse.s) < 26 && d < -9 && tall) return false;
  if (Math.hypot(s - lighthouse.s, d - lighthouse.d) < 13) return false;
  if (tall && on(village, 6) && d > 10 && d < 92) return false;
  if (on(mills, 60) && d > 12 && d < 62) return !tall && (d < 26 || d > 52);
  return Math.hypot(s - castle.s, d - castle.d) > 27;
}

/** Furthest right the car can go: grass usually, a wall on the bridge and in the gallery. */
export function rightLimit(s: number) {
  const { bridge, gallery } = PLACES;
  const walled = [bridge, gallery].some(({ from, to }) => s > from - 14 && s < to + 10);
  return ROAD_HALF_WIDTH + (walled ? 1.5 : 5);
}
