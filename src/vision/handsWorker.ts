import { FilesetResolver, HandLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import type { FromHands, HandsIn, HandsOut, Palm, ToHands } from './types';

const PALM = [0, 5, 9, 13, 17]; // wrist and the base of each finger

/** `tall` is the picture's height divided by its width. */
function palmOf(hand: NormalizedLandmark[], tall: number) {
  return {
    x: PALM.reduce((sum, i) => sum + hand[i].x, 0) / PALM.length,
    y: PALM.reduce((sum, i) => sum + hand[i].y, 0) / PALM.length,
    // Length or width of the palm, whichever is facing the camera.
    size: Math.max(...[[0, 9], [5, 17]].map(([a, b]) => Math.hypot(hand[a].x - hand[b].x, (hand[a].y - hand[b].y) * tall))),
  };
}

/**
 * Two fists held together often look like one hand to the model. With the one it found
 * painted over, it finds the other right beside it.
 */
class Neighbour {
  private readonly canvas = new OffscreenCanvas(640, 480);
  private misses = 0;
  private skipped = 0;
  private readonly model: HandLandmarker;

  constructor(model: HandLandmarker) {
    this.model = model;
  }

  find(picture: ToHands['picture'], hand: ReturnType<typeof palmOf>, tall: number): Palm | null {
    // Usually the other hand is simply out of sight, so do not spend long on it.
    if (this.misses >= 3 && ++this.skipped % 4) return null;
    const { canvas } = this, w = canvas.width, h = Math.round(w * tall), g = canvas.getContext('2d', { willReadFrequently: true })!;
    if (canvas.height !== h) canvas.height = h;
    g.drawImage(picture, 0, 0, w, h);
    g.fillStyle = '#808080';
    g.beginPath();
    g.arc(hand.x * w, hand.y * h, hand.size * w * 0.75, 0, Math.PI * 2);
    g.fill();
    const [found] = this.model.detect(canvas).landmarks;
    const other = found && palmOf(found, tall);
    const apart = other ? Math.hypot(other.x - hand.x, (other.y - hand.y) * tall) / hand.size : 0;
    const beside = other && apart > 0.7 && apart < 2.4 && other.size > hand.size * 0.6 && other.size < hand.size * 1.6;
    this.misses = beside ? 0 : this.misses + 1;
    return beside ? other : null;
  }
}

/**
 * Finds the player's hands. Runs on the processor rather than the graphics chip:
 * slightly slower on its own, but it never has to queue behind the 3D scenery.
 */
async function start({ tracker, wasmPath, engine, modelUrl }: HandsIn) {
  const reply = (message: FromHands) => tracker.postMessage(message);
  let landmarker: HandLandmarker | null = null, neighbour: Neighbour | null = null, prepare: (() => Promise<HandLandmarker>) | null = null;
  try {
    const files = await FilesetResolver.forVisionTasks(wasmPath, true);
    let made = 0;
    const create = (delegate: 'GPU' | 'CPU', runningMode: 'VIDEO' | 'IMAGE' = 'VIDEO') =>
      // The engine sets itself up only when its script first runs, so each model needs its own address for it.
      HandLandmarker.createFromOptions({ wasmBinaryPath: engine, wasmLoaderPath: `${files.wasmLoaderPath}?${++made}` }, {
        baseOptions: { modelAssetPath: modelUrl, delegate },
        runningMode,
        numHands: runningMode === 'VIDEO' ? 2 : 1,
        // Hands wrapped around an object are half hidden, so accept weaker matches.
        minHandDetectionConfidence: 0.4,
        minHandPresenceConfidence: 0.35,
        minTrackingConfidence: 0.35,
      });
    landmarker = await create('CPU').catch(() => create('GPU'));
    prepare = () => create('CPU', 'IMAGE');
    // The first detection is slow, so do it before play starts.
    const blank = new OffscreenCanvas(320, 240);
    blank.getContext('2d')!.fillRect(0, 0, 320, 240);
    landmarker.detectForVideo(blank, 1);
  } catch (error) {
    // Still playable: the object itself is tracked without the hand model.
    console.warn('Hand tracking unavailable, following the object only.', error);
    landmarker = null;
  }
  self.postMessage({ type: 'ready', hands: landmarker !== null } satisfies HandsOut);
  if (!landmarker) return;

  const model = landmarker;
  let lastTime = 1;
  tracker.onmessage = ({ data: { picture, time } }: MessageEvent<ToHands>) => {
    try {
      lastTime = Math.max(lastTime + 1, Math.round(time));
      const tall = 'displayWidth' in picture ? picture.displayHeight / picture.displayWidth : picture.height / picture.width;
      const palms: Palm[] = model.detectForVideo(picture, lastTime).landmarks.map((hand) => palmOf(hand, tall));
      const other = palms.length === 1 && neighbour?.find(picture, palms[0] as ReturnType<typeof palmOf>, tall);
      if (other) palms.push(other);
      reply({ palms, time });
    } catch (error) {
      console.warn('Skipped a frame while looking for hands.', error);
      reply({ palms: [], time });
    } finally {
      picture.close();
    }
  };
  reply({ idle: true });
  neighbour = await prepare!().then((second) => new Neighbour(second), (error) => {
    console.warn('Fists held together may be harder to find.', error);
    return null;
  });
}

self.onmessage = ({ data }: MessageEvent<HandsIn>) => void start(data);
