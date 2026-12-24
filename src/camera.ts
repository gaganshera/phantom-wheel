import { directFiles, trackingFiles } from './vision/files';
import type { FaceIn, FaceOut, HandsIn, HandsOut, Point, TrackerIn, TrackerOut, Tracking } from './vision/types';

const FACE_MODEL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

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
 * Runs the webcam and three workers: one follows the object on every frame, one finds the
 * hands as often as it can, and one glances at the mouth. None waits for the others or for the 3D scene.
 */
export class ObjectCamera {
  handsAvailable = false;
  private tracker: Worker | null = null;
  /** Kept when the camera itself fails, so another try starts at once. */
  private workers: Promise<Worker> | null = null;
  private waiting = 0;
  private readonly video: HTMLVideoElement;
  private readonly onReading: (reading: Reading) => void;
  private readonly onMouth: (open: number | null, time: number) => void;

  constructor(video: HTMLVideoElement, onReading: (reading: Reading) => void, onMouth: (open: number | null, time: number) => void) {
    this.video = video;
    this.onReading = onReading;
    this.onMouth = onMouth;
  }

  async start(): Promise<void> {
    if (this.tracker) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('This browser cannot use the camera here. Open the game on localhost or https.');
    }
    // Tracking gets ready while the browser asks about the camera.
    const workers = this.workers ??= this.startWorkers();
    workers.catch(() => { this.workers = null; });
    const stream = await navigator.mediaDevices
      .getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60, min: 24 } } })
      .catch((error: DOMException) => {
        if (error.name !== 'OverconstrainedError') throw error;
        return navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      })
      .catch((error: DOMException) => { throw new Error(explain(error)); });
    this.video.srcObject = stream;
    await this.video.play();
    const tracker = await workers;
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

  private async startWorkers(): Promise<Worker> {
    const files = await trackingFiles().catch(directFiles);
    const tracker = new Worker(new URL('./vision/trackerWorker.ts', import.meta.url), { type: 'module' });
    const hands = new Worker(new URL('./vision/handsWorker.ts', import.meta.url), { type: 'module' });
    const face = new Worker(new URL('./vision/faceWorker.ts', import.meta.url), { type: 'module' });
    const link = new MessageChannel(), faceLink = new MessageChannel();
    const wasmPath = new URL('wasm', document.baseURI).href;
    face.onmessage = ({ data }: MessageEvent<FaceOut>) => this.onMouth(data.mouth, data.time);
    return new Promise((resolve, reject) => {
      tracker.onerror = hands.onerror = (event) => {
        tracker.terminate();
        hands.terminate();
        face.terminate();
        this.tracker = this.workers = null;
        reject(new Error(`Tracking could not start. ${event.message ?? ''}`));
      };
      tracker.onmessage = ({ data }: MessageEvent<TrackerOut>) => {
        this.waiting = 0;
        this.onReading({ ...data, lag: performance.now() - data.time });
      };
      hands.onmessage = ({ data }: MessageEvent<HandsOut>) => {
        this.handsAvailable = data.hands;
        // The mouth can wait until steering is ready.
        face.postMessage({ type: 'init', tracker: faceLink.port2, wasmPath, engine: files.engine, modelUrl: FACE_MODEL } satisfies FaceIn, [faceLink.port2]);
        resolve(tracker);
      };
      tracker.postMessage({ type: 'init', hands: link.port1, face: faceLink.port1, pageOrigin: performance.timeOrigin } satisfies TrackerIn, [link.port1, faceLink.port1]);
      hands.postMessage({
        type: 'init', tracker: link.port2, wasmPath, engine: files.engine, modelUrl: files.hands,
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
