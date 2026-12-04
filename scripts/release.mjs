// One command per release (the Safha equivalent of yawmiyati's deploy.sh).
//   npm run release -- patch "ملاحظة 1|ملاحظة 2"      (patch | minor | major)
// Bumps the version (package.json + lock), records the notes, runs the full gate, then commits.
// Pushing stays a separate, deliberate step. Nothing is committed if the gate fails.
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sh = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit' });
const readJson = (f) => JSON.parse(readFileSync(join(root, f), 'utf8'));
const writeJson = (f, o) => writeFileSync(join(root, f), JSON.stringify(o, null, 2) + '\n');

const [kind = 'patch', notesArg = ''] = process.argv.slice(2);
const notes = notesArg.split('|').map((s) => s.trim()).filter(Boolean);
if (!['patch', 'minor', 'major'].includes(kind) || notes.length === 0) {
  console.error('usage: npm run release -- <patch|minor|major> "note 1|note 2"');
  process.exit(2);
}

const pkg = readJson('package.json');
const [maj, min, pat] = pkg.version.split('.').map(Number);
const next = kind === 'major' ? `${maj + 1}.0.0` : kind === 'minor' ? `${maj}.${min + 1}.0` : `${maj}.${min}.${pat + 1}`;

const backup = ['package.json', 'package-lock.json', 'release-notes.json'].map((f) => [f, readFileSync(join(root, f), 'utf8')]);
try {
  pkg.version = next;
  writeJson('package.json', pkg);
  const lock = readJson('package-lock.json');
  lock.version = next;
  if (lock.packages?.['']) lock.packages[''].version = next;
  writeJson('package-lock.json', lock);
  const rn = readJson('release-notes.json');
  writeJson('release-notes.json', { [next]: notes, ...rn });

  sh('npm run lint && npm run typecheck && npm test && npm run build');
  sh('git add -A');
  const msg = `v${next}: ${notes.join(' / ')}`.replace(/"/g, "'");
  sh(`git -c user.name=Ziad -c user.email=ziad@example.invalid commit -q -m "${msg}" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"`);
  console.log(`\nreleased v${next} (committed locally; push to publish)`);
} catch (e) {
  for (const [f, content] of backup) writeFileSync(join(root, f), content);
  console.error(`\nRELEASE CANCELLED: gate failed, version files restored (${e.message})`);
  process.exit(1);
}
