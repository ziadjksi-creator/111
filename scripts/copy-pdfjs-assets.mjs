// Copies pdf.js runtime assets into public/pdfjs so the APK is fully offline (no CDN).
// The worker is copied as .js (not .mjs): the Android local server serves a reliable JS MIME type for it.
import { cpSync, mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', 'pdfjs-dist');
const out = join(root, 'public', 'pdfjs');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  cpSync(join(src, dir), join(out, dir), { recursive: true });
}
copyFileSync(join(src, 'legacy', 'build', 'pdf.worker.min.mjs'), join(out, 'pdf.worker.js'));
console.log('pdf.js assets copied to public/pdfjs');

// MediaPipe Hands (hand-gesture control, runs fully on-device). Only the files the "lite" model needs.
const mpSrc = join(root, 'node_modules', '@mediapipe', 'hands');
const mpOut = join(root, 'public', 'mediapipe');
rmSync(mpOut, { recursive: true, force: true });
mkdirSync(mpOut, { recursive: true });
for (const f of [
  'hands.js',
  'hands.binarypb',
  'hand_landmark_lite.tflite',
  'hands_solution_packed_assets.data',
  'hands_solution_packed_assets_loader.js',
  'hands_solution_simd_wasm_bin.js',
  'hands_solution_simd_wasm_bin.wasm',
  'hands_solution_wasm_bin.js',
  'hands_solution_wasm_bin.wasm',
]) {
  copyFileSync(join(mpSrc, f), join(mpOut, f));
}
// The package ships no licence text; Apache-2.0 requires it to accompany redistribution (copied from another Apache-2.0 dev dependency).
copyFileSync(join(root, 'node_modules', 'typescript', 'LICENSE.txt'), join(mpOut, 'LICENSE-Apache-2.0.txt'));
console.log('MediaPipe Hands assets copied to public/mediapipe');
