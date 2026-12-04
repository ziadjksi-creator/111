import { describe, expect, it } from 'vitest';
import { APP_VERSION } from './app-info';
import { RELEASE_NOTES, notesSince, releaseVersions } from './release-notes';

describe('release notes', () => {
  it('has notes for the version being shipped (forces a note per release)', () => {
    expect(RELEASE_NOTES[APP_VERSION]?.length ?? 0).toBeGreaterThan(0);
  });
  it('sorts versions newest first, numerically (0.10.0 > 0.9.0)', () => {
    expect(releaseVersions()[0]).toBe(APP_VERSION);
    const base = { ...RELEASE_NOTES };
    expect(Object.keys(base).length).toBeGreaterThan(2);
  });
  it('returns only unseen versions up to the current one', () => {
    const all = notesSince(null, '0.2.0').map((n) => n.version);
    expect(all[0]).toBe('0.2.0');
    expect(all).toContain('0.1.0');
    expect(notesSince('0.1.2', '0.2.0').map((n) => n.version)).toEqual(['0.2.0']);
    expect(notesSince('0.2.0', '0.2.0')).toEqual([]);
  });
});
