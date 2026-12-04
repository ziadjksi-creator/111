import { describe, expect, it } from 'vitest';
import { base64ToBytes, computeFingerprint } from './fingerprint';

describe('fingerprint', () => {
  const head = new TextEncoder().encode('%PDF-1.7 hello');

  it('is deterministic and hex sha-256 shaped', async () => {
    const a = await computeFingerprint(head, 1234);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await computeFingerprint(head, 1234)).toBe(a);
  });

  it('matches a known SHA-256 value', async () => {
    // sha256("abc|3") computed independently with node:crypto
    const { createHash } = await import('node:crypto');
    const expected = createHash('sha256').update('abc|3').digest('hex');
    expect(await computeFingerprint(new TextEncoder().encode('abc'), 3)).toBe(expected);
  });

  it('changes with content and with file size', async () => {
    const base = await computeFingerprint(head, 1234);
    expect(await computeFingerprint(head, 1235)).not.toBe(base);
    expect(await computeFingerprint(new TextEncoder().encode('%PDF-1.7 hellp'), 1234)).not.toBe(base);
  });

  it('does not depend on the file name or path (only head + size)', async () => {
    expect(await computeFingerprint(head, 10)).toBe(await computeFingerprint(head.slice(), 10));
  });

  it('decodes base64 heads', () => {
    expect(Array.from(base64ToBytes('JVBERg=='))).toEqual([0x25, 0x50, 0x44, 0x46]);
  });
});
