import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import type { FaceIn, FaceOut, ToFace } from './types';

/** Watches how far open the player's mouth is. If it cannot start, the game simply has no mouth horn. */
async function start({ tracker, wasmPath, engine, modelUrl }: FaceIn) {
  const files = await FilesetResolver.forVisionTasks(wasmPath, true);
  const model = await FaceLandmarker.createFromOptions({ ...files, wasmBinaryPath: engine }, {
    baseOptions: { modelAssetPath: modelUrl, delegate: 'CPU' },
    runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true,
  });
  let lastTime = 1;
  tracker.onmessage = ({ data: { picture, time } }: MessageEvent<ToFace>) => {
    let mouth: number | null = null;
    try {
      lastTime = Math.max(lastTime + 1, Math.round(time));
      mouth = model.detectForVideo(picture, lastTime).faceBlendshapes[0]?.categories.find(({ categoryName }) => categoryName === 'jawOpen')?.score ?? null;
    } catch (error) {
      console.warn('Skipped a frame while looking for the face.', error);
    } finally {
      picture.close();
    }
    self.postMessage({ mouth, time } satisfies FaceOut);
    tracker.postMessage('idle');
  };
  tracker.postMessage('idle');
}

self.onmessage = ({ data }: MessageEvent<FaceIn>) => void start(data).catch((error) => console.warn('The mouth horn is unavailable.', error));
