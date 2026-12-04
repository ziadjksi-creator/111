// Writes version.json next to the published APK: {version, code, size, sha256, notes}.
//   node scripts/make-version-json.mjs <apk> <out.json>
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const [apkPath, outPath] = process.argv.slice(2);
if (!apkPath || !outPath) {
  console.error('usage: make-version-json.mjs <apk> <out.json>');
  process.exit(2);
}
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const notes = JSON.parse(readFileSync(join(root, 'release-notes.json'), 'utf8'))[pkg.version];
if (!notes || notes.length === 0) {
  console.error(`release-notes.json has no notes for ${pkg.version}`);
  process.exit(1);
}
const [a, b, c] = pkg.version.split('.').map(Number);
const apk = readFileSync(apkPath);
const info = {
  version: pkg.version,
  code: a * 10000 + b * 100 + c,
  size: apk.length,
  sha256: createHash('sha256').update(apk).digest('hex'),
  notes,
};
writeFileSync(outPath, JSON.stringify(info, null, 2) + '\n');
console.log(`version.json: ${info.version} (${info.code}) ${info.size} bytes`);
