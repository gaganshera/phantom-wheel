import { ObjectTracker } from './fuse';
import type { FromHands, Picture, ToHands, TrackerIn, TrackerOut, Tracking } from './types';

const WIDTH = 320;

const tracker = new ObjectTracker();
const canvas = new OffscreenCanvas(WIDTH, 240);
const context = canvas.getContext('2d', { willReadFrequently: true })!;
let hands: MessagePort | null = null;
let handsIdle = false;
let clockShift = 0;

const post = (time: number, tracking: Tracking | null) =>
  self.postMessage({ type: 'result', time, tracking, hands: tracker.handPoints } satisfies TrackerOut);

function look(picture: Picture, time: number) {
  const [w, h] = 'displayWidth' in picture ? [picture.displayWidth, picture.displayHeight] : [picture.width, picture.height];
  const height = Math.round((WIDTH * h) / w);
  if (canvas.height !== height) canvas.height = height;
  context.drawImage(picture, 0, 0, WIDTH, height);
  if (hands && handsIdle) {
    handsIdle = false;
    hands.postMessage({ picture, time } satisfies ToHands, [picture]);
  } else {
    picture.close();
  }
  post(time, tracker.update(context.getImageData(0, 0, WIDTH, height), time));
}

function onHands({ data }: MessageEvent<FromHands>) {
  handsIdle = true;
  if ('idle' in data) return;
  tracker.setHands(data.palms, data.time);
  const tracking = tracker.followingObject(data.time) ? null : tracker.fromHands(data.time);
  if (tracking) post(data.time, tracking);
}

/** Reads the camera directly, so frames never wait for the page to finish drawing. */
async function follow(frames: ReadableStream<VideoFrame>) {
  const reader = frames.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    look(value, performance.now() + clockShift);
  }
}

self.onmessage = ({ data }: MessageEvent<TrackerIn>) => {
  if (data.type === 'init') {
    hands = data.hands;
    hands.onmessage = onHands;
    clockShift = performance.timeOrigin - data.pageOrigin;
  } else if (data.type === 'camera') {
    void follow(data.frames);
  } else {
    look(data.picture, data.time);
  }
};
