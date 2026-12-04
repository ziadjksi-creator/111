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
