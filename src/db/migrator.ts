import { MIGRATIONS, type Migration } from './migrations';
import type { Db } from './types';

export async function currentSchemaVersion(db: Db): Promise<number> {
  const rows = await db.all<{ v: number | null }>('SELECT MAX(version) AS v FROM schema_version');
  return rows[0]?.v ?? 0;
}

/** Applies pending migrations in order; each one is atomic together with its schema_version row. */
export async function runMigrations(db: Db, migrations: Migration[] = MIGRATIONS): Promise<number> {
  migrations.forEach((m, i) => {
    if (m.version !== i + 1) throw new Error(`Migrations must be numbered 1..N without gaps (got ${m.version} at index ${i})`);
  });
  await db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)');
  const current = await currentSchemaVersion(db);
  if (current > migrations.length) {
    throw new Error(`Database schema v${current} is newer than this app (v${migrations.length}). Update the app.`);
  }
  for (const m of migrations.slice(current)) {
    await db.execScript(`${m.sql}\nINSERT INTO schema_version (version, applied_at) VALUES (${m.version}, ${Date.now()});`);
  }
  return migrations.length;
}
