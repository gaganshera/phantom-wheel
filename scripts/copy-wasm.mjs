// Serves the hand-tracking engine from this site instead of a CDN.
import { cpSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const from = `${root}node_modules/@mediapipe/tasks-vision/wasm`;
const to = `${root}public/wasm`;
mkdirSync(to, { recursive: true });
for (const ext of ['js', 'wasm']) {
  const file = `vision_wasm_module_internal.${ext}`;
  cpSync(`${from}/${file}`, `${to}/${file}`);
}
