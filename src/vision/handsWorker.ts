import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import type { FromHands, HandsIn, HandsOut, ToHands } from './types';

const PALM = [0, 5, 9, 13, 17]; // wrist and the base of each finger

/**
 * Finds the player's hands. Runs on the processor rather than the graphics chip:
 * slightly slower on its own, but it never has to queue behind the 3D scenery.
 */
async function start({ tracker, wasmPath, modelUrl }: HandsIn) {
  const reply = (message: FromHands) => tracker.postMessage(message);
  let landmarker: HandLandmarker | null = null;
  try {
    const files = await FilesetResolver.forVisionTasks(wasmPath, true);
    const create = (delegate: 'GPU' | 'CPU') =>
      HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: modelUrl, delegate },
        runningMode: 'VIDEO',
        numHands: 2,
        // Hands wrapped around an object are half hidden, so accept weaker matches.
        minHandDetectionConfidence: 0.4,
        minHandPresenceConfidence: 0.35,
        minTrackingConfidence: 0.35,
      });
    landmarker = await create('CPU').catch(() => create('GPU'));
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
      const palms = model.detectForVideo(picture, lastTime).landmarks.map((hand) => ({
        x: PALM.reduce((sum, i) => sum + hand[i].x, 0) / PALM.length,
        y: PALM.reduce((sum, i) => sum + hand[i].y, 0) / PALM.length,
        // Length or width of the palm, whichever is facing the camera.
        size: Math.max(...[[0, 9], [5, 17]].map(([a, b]) => Math.hypot(hand[a].x - hand[b].x, (hand[a].y - hand[b].y) * tall))),
      }));
      reply({ palms, time });
    } catch (error) {
      console.warn('Skipped a frame while looking for hands.', error);
      reply({ palms: [], time });
    } finally {
      picture.close();
    }
  };
  reply({ idle: true });
}

self.onmessage = ({ data }: MessageEvent<HandsIn>) => void start(data);
