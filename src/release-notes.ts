import notes from '../release-notes.json';

export const RELEASE_NOTES: Record<string, string[]> = notes;

/** Versions newest-first. */
export function releaseVersions(): string[] {
  const num = (v: string) => v.split('.').map((n) => parseInt(n, 10) || 0);
  return Object.keys(RELEASE_NOTES).sort((a, b) => {
    const [x, y] = [num(a), num(b)];
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (y[i] ?? 0) - (x[i] ?? 0);
    return 0;
  });
}

/** Notes for every version newer than `lastSeen` up to and including `current` (all of them if never seen). */
export function notesSince(lastSeen: string | null, current: string): { version: string; notes: string[] }[] {
  const num = (v: string) => v.split('.').map((n) => parseInt(n, 10) || 0);
  const cmp = (a: string, b: string) => {
    const [x, y] = [num(a), num(b)];
    for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
    return 0;
  };
  return releaseVersions()
    .filter((v) => cmp(v, current) <= 0 && (lastSeen === null || cmp(v, lastSeen) > 0))
    .map((version) => ({ version, notes: RELEASE_NOTES[version] }));
}
