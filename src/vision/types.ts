export interface Point {
  x: number;
  y: number;
}

/** The middle of a hand. `size` is how wide the hand looks, as a share of the picture's width. */
export interface Palm extends Point {
  size?: number;
}

/** Which cue produced the angle, most precise first. */
export type Source = 'line' | 'paper' | 'edges' | 'hands';

export interface Tracking {
  /** Tilt in radians from the player's point of view. Positive = turning right. */
  tilt: number;
  source: Source;
  /** Size now compared with the last few seconds: above 1 means pushed towards the camera. */
  closeness: number;
  /** How high the object is, up being more, and how wide a hand looks. Both as shares of the picture's width. */
  level: number;
  hand: number;
  /** Everything below is in 0..1 camera coordinates (not mirrored), for the preview. */
  outline: Point[] | null;
  line: [Point, Point] | null;
}

/** Camera frames, either grabbed by the page or read straight from the camera in the worker. */
export type Picture = ImageBitmap | VideoFrame;

export type TrackerIn =
  | { type: 'init'; hands: MessagePort; face: MessagePort; pageOrigin: number }
  | { type: 'camera'; frames: ReadableStream<VideoFrame> }
  | { type: 'frame'; picture: ImageBitmap; time: number };

/** `time` is always when the frame was grabbed, on the page's clock. */
export type TrackerOut = { type: 'result'; time: number; tracking: Tracking | null; hands: Point[] };

export type HandsIn =
  | { type: 'init'; tracker: MessagePort; wasmPath: string; engine: string; modelUrl: string };
export type HandsOut = { type: 'ready'; hands: boolean };

export type FaceIn = { type: 'init'; tracker: MessagePort; wasmPath: string; engine: string; modelUrl: string };
/** How far open the mouth is, 0 to 1, or null with no face in view. */
export type FaceOut = { mouth: number | null; time: number };
/** Small pictures for finding the face, sent one at a time. */
export type ToFace = { picture: ImageBitmap; time: number };

/** Messages between the workers. */
export type ToHands = { picture: Picture; time: number };
export type FromHands = { palms: Palm[]; time: number } | { idle: true };
