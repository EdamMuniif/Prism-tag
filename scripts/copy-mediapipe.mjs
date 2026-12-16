// Copies the MediaPipe WASM runtime next to the app so its version always matches the installed JS.
import { cpSync, mkdirSync, existsSync } from 'node:fs';
const src = 'node_modules/@mediapipe/tasks-vision/wasm';
const dst = 'public/mediapipe/wasm';
if (!existsSync(src)) {
  console.warn('[copy-mediapipe] wasm folder not found, run npm install first');
  process.exit(0);
}
mkdirSync(dst, { recursive: true });
cpSync(src, dst, { recursive: true });
console.log('[copy-mediapipe] wasm -> ' + dst);
