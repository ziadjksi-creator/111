import { describe, expect, it } from 'vitest';
import { runMigrations } from './migrator';
import { createTestDb } from './node-test-db';
import { SettingsRepo } from './settings-repo';

describe('SettingsRepo', () => {
  it('returns the fallback, then the stored value, and overwrites', async () => {
    const db = createTestDb();
    await runMigrations(db);
    const s = new SettingsRepo(db);
    expect(await s.get('theme', 'light')).toBe('light');
    await s.set('theme', 'dark');
    expect(await s.get('theme', 'light')).toBe('dark');
    await s.set('theme', 'sepia');
    expect(await s.get('theme', 'light')).toBe('sepia');
  });
});
