import type { HandsIn, HandsOut, Point, TrackerIn, TrackerOut, Tracking } from './vision/types';

const HAND_MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export interface Reading {
  /** When the camera frame was grabbed. */
  time: number;
  tracking: Tracking | null;
  hands: Point[];
  /** Milliseconds from frame to answer. */
  lag: number;
}

/** Chrome and Edge can hand camera frames straight to a worker. */
type FrameReader = new (options: { track: MediaStreamTrack; maxBufferSize?: number }) => { readable: ReadableStream<VideoFrame> };

/**
 * Runs the webcam and two workers: one follows the object on every frame, the other
 * finds the hands as often as it can. Neither waits for the other or for the 3D scene.
 */
export class ObjectCamera {
  handsAvailable = false;
  private tracker: Worker | null = null;
  private waiting = 0;
  private readonly video: HTMLVideoElement;
  private readonly onReading: (reading: Reading) => void;

  constructor(video: HTMLVideoElement, onReading: (reading: Reading) => void) {
    this.video = video;
    this.onReading = onReading;
  }

  async start(): Promise<void> {
    if (this.tracker) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('This browser cannot use the camera here. Open the game on localhost or https.');
    }
    const stream = await navigator.mediaDevices
      .getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60, min: 24 } } })
      .catch((error: DOMException) => {
        if (error.name !== 'OverconstrainedError') throw error;
        return navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      })
      .catch((error: DOMException) => { throw new Error(explain(error)); });
    this.video.srcObject = stream;
    await this.video.play();
    const tracker = await this.startWorkers();
    this.tracker = tracker;

    const Reader = (globalThis as { MediaStreamTrackProcessor?: FrameReader }).MediaStreamTrackProcessor;
    if (Reader) {
      // A copy of the track, so the preview keeps playing.
      const { readable } = new Reader({ track: stream.getVideoTracks()[0].clone(), maxBufferSize: 1 });
      tracker.postMessage({ type: 'camera', frames: readable } satisfies TrackerIn, [readable]);
    } else {
      this.nextFrame();
    }
  }

  private startWorkers(): Promise<Worker> {
    const tracker = new Worker(new URL('./vision/trackerWorker.ts', import.meta.url), { type: 'module' });
    const hands = new Worker(new URL('./vision/handsWorker.ts', import.meta.url), { type: 'module' });
    const link = new MessageChannel();
    return new Promise((resolve, reject) => {
      tracker.onerror = hands.onerror = (event) => {
        tracker.terminate();
        hands.terminate();
        this.tracker = null;
        reject(new Error(`Tracking could not start. ${event.message ?? ''}`));
      };
      tracker.onmessage = ({ data }: MessageEvent<TrackerOut>) => {
        this.waiting = 0;
        this.onReading({ ...data, lag: performance.now() - data.time });
      };
      hands.onmessage = ({ data }: MessageEvent<HandsOut>) => {
        this.handsAvailable = data.hands;
        resolve(tracker);
      };
      tracker.postMessage({ type: 'init', hands: link.port1, pageOrigin: performance.timeOrigin } satisfies TrackerIn, [link.port1]);
      hands.postMessage({
        type: 'init', tracker: link.port2, wasmPath: new URL('wasm', document.baseURI).href, modelUrl: HAND_MODEL,
      } satisfies HandsIn, [link.port2]);
    });
  }

  /** For browsers that cannot read the camera inside a worker. */
  private nextFrame() {
    this.video.requestVideoFrameCallback(() => {
      this.nextFrame();
      const time = performance.now();
      if (this.waiting && time - this.waiting < 500) return;
      this.waiting = time;
      createImageBitmap(this.video).then(
        (picture) => this.tracker?.postMessage({ type: 'frame', picture, time } satisfies TrackerIn, [picture]),
        () => { this.waiting = 0; },
      );
    });
  }
}

function explain(error: DOMException): string {
  switch (error.name) {
    case 'NotAllowedError':
      return 'The camera is blocked. Allow it for this page in your browser and system settings, then try again.';
    case 'NotFoundError':
      return 'No camera was found. Connect one and try again, or drive with the keyboard.';
    case 'NotReadableError':
      return 'Another app is using the camera. Close it and try again.';
    default:
      return `The camera could not start (${error.name}).`;
  }
}
