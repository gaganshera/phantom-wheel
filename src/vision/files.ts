/**
 * The two big files the camera needs before it can steer: the tracking engine and the hand
 * model. They are fetched once, ahead of time if possible, and shared by every worker.
 */
const FILES = {
  engine: { url: `${import.meta.env.BASE_URL}wasm/vision_wasm_module_internal.wasm`, type: 'application/wasm', bytes: 13.8e6, sent: 3.9 },
  hands: {
    url: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    type: 'application/octet-stream', bytes: 7.82e6, sent: 7.8,
  },
};
type Name = keyof typeof FILES;
const NAMES = Object.keys(FILES) as Name[];

/** Addresses the workers can load from. */
export type TrackingFiles = Record<Name, string>;

const received: Record<Name, number> = { engine: 0, hands: 0 };
const done: Partial<TrackingFiles> = {};
let loading: Promise<TrackingFiles> | null = null;
let stop = new AbortController();

async function fetchFile(name: Name, signal: AbortSignal): Promise<string> {
  const { url, type } = FILES[name], chunks: BlobPart[] = [];
  received[name] = 0;
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) throw new Error(`${url} answered ${response.status}`);
  const reader = response.body.getReader();
  for (;;) {
    const { done: ended, value } = await reader.read();
    if (ended) break;
    chunks.push(value);
    received[name] += value.length;
  }
  return (done[name] = URL.createObjectURL(new Blob(chunks, { type })));
}

/** Starts the download, or joins the one under way. */
export function trackingFiles(): Promise<TrackingFiles> {
  if (!loading) {
    const { signal } = (stop = new AbortController());
    const mine = loading = Promise.all(NAMES.map((name) => done[name] ?? fetchFile(name, signal))).then(([engine, hands]) => ({ engine, hands }));
    // After a failure the next call tries again, keeping whatever did arrive.
    mine.catch(() => { if (loading === mine) loading = null; });
  }
  return loading;
}

/** Leaves the connection to the race when the camera is not going to be used. */
export function stopTrackingFiles() {
  stop.abort();
  if (NAMES.some((name) => !done[name])) loading = null;
}

/** How much has arrived, 0 to 1, by what has to travel rather than its unpacked size. */
export function trackingProgress(): number {
  const total = NAMES.reduce((sum, name) => sum + FILES[name].sent, 0);
  return NAMES.reduce((sum, name) => sum + FILES[name].sent * (done[name] ? 1 : Math.min(0.99, received[name] / FILES[name].bytes)), 0) / total;
}

/** Straight from the source, for when the shared download failed. */
export const directFiles = (): TrackingFiles => ({ engine: new URL(FILES.engine.url, document.baseURI).href, hands: FILES.hands.url });
