import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import pkg from '../../package.json';
import { versionCode } from './update-service';

describe('scripts/make-version-json.mjs', () => {
  it('describes the apk exactly (size, sha256) with the same code as the app computes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ver-'));
    const apk = join(dir, 'a.apk');
    const bytes = Buffer.from('not really an apk');
    writeFileSync(apk, bytes);
    const out = join(dir, 'version.json');
    execFileSync('node', ['scripts/make-version-json.mjs', apk, out]);
    const j = JSON.parse(readFileSync(out, 'utf8'));
    expect(j.version).toBe(pkg.version);
    expect(j.code).toBe(versionCode(pkg.version));
    expect(j.size).toBe(bytes.length);
    expect(j.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(Array.isArray(j.notes) && j.notes.length > 0).toBe(true);
  });
});
