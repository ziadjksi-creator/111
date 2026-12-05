import { beforeEach, describe, expect, it } from 'vitest';
import type { PickedFile } from '../files/plugin';
import { BooksRepo, titleFromFileName } from './books-repo';
import { runMigrations, currentSchemaVersion } from './migrator';
import { LATEST_SCHEMA_VERSION } from './migrations';
import { createTestDb } from './node-test-db';
import type { Db } from './types';

const file = (name: string, uri = `content://x/${name}`): PickedFile => ({
  uri,
  displayName: name,
  size: 1000,
  lastModified: 5,
  persisted: true,
});

let db: Db;
let repo: BooksRepo;
let n = 0;

beforeEach(async () => {
  db = createTestDb();
  await runMigrations(db);
  n = 0;
  repo = new BooksRepo(db, () => `id${++n}`);
});

describe('migrations', () => {
  it('creates the schema and records the version', async () => {
    expect(await currentSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
    const tables = await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table'");
    for (const t of ['books', 'sessions', 'bookmarks', 'notes', 'highlights', 'settings', 'schema_version']) {
      expect(tables.map((x) => x.name)).toContain(t);
    }
  });

  it('is idempotent', async () => {
    await runMigrations(db);
    await runMigrations(db);
    const rows = await db.all('SELECT * FROM schema_version');
    expect(rows).toHaveLength(LATEST_SCHEMA_VERSION);
  });

  it('applies only pending migrations and keeps data', async () => {
    await repo.upsertFromPick(file('a.pdf'), 'fp-a', 1);
    await runMigrations(db, [
      ...(await import('./migrations')).MIGRATIONS,
      { version: LATEST_SCHEMA_VERSION + 1, sql: 'ALTER TABLE books ADD COLUMN extra TEXT;' },
    ]);
    expect(await currentSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION + 1);
    expect(await repo.listBooks()).toHaveLength(1);
  });

  it('rolls back a failing migration entirely', async () => {
    const { MIGRATIONS } = await import('./migrations');
    await expect(
      runMigrations(db, [...MIGRATIONS, { version: LATEST_SCHEMA_VERSION + 1, sql: 'CREATE TABLE t2 (a INTEGER);\nCREATE TABLE t2 (a INTEGER);' }]),
    ).rejects.toThrow();
    expect(await currentSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
    const t = await db.all("SELECT name FROM sqlite_master WHERE name='t2'");
    expect(t).toHaveLength(0);
  });

  it('refuses a database newer than the app', async () => {
    await db.run('INSERT INTO schema_version (version, applied_at) VALUES (99, 0)');
    await expect(runMigrations(db)).rejects.toThrow(/newer/);
  });

  it('rejects gaps in migration numbering', async () => {
    await expect(runMigrations(createTestDb(), [{ version: 2, sql: 'SELECT 1;' }])).rejects.toThrow(/numbered/);
  });
});

describe('BooksRepo', () => {
  it('adds a book with a title derived from the file name', async () => {
    const { book, created } = await repo.upsertFromPick(file('كتاب جميل.PDF'), 'fp1', 100);
    expect(created).toBe(true);
    expect(book.title).toBe('كتاب جميل');
    expect(book.fileStatus).toBe('ok');
    expect(book.addedAt).toBe(100);
    expect(book.startDate).toBeNull();
    expect(book.lastPage).toBe(1);
  });

  it('re-adding the same fingerprint keeps progress and updates the URI', async () => {
    const first = await repo.upsertFromPick(file('a.pdf', 'content://old'), 'fp1', 1);
    await db.run('UPDATE books SET last_page = 42, furthest_page = 50, start_date = 7 WHERE id = ?', [first.book.id]);
    const again = await repo.upsertFromPick(file('renamed.pdf', 'content://new'), 'fp1', 2);
    expect(again.created).toBe(false);
    expect(again.book.id).toBe(first.book.id);
    expect(again.book.uri).toBe('content://new');
    expect(again.book.lastPage).toBe(42);
    expect(again.book.furthestPage).toBe(50);
    expect(again.book.startDate).toBe(7);
    expect(await repo.listBooks()).toHaveLength(1);
  });

  it('re-adding resets a missing status back to ok', async () => {
    const { book } = await repo.upsertFromPick(file('a.pdf'), 'fp1', 1);
    await repo.setFileStatus(book.id, 'missing');
    const again = await repo.upsertFromPick(file('a.pdf', 'content://moved'), 'fp1', 2);
    expect(again.book.fileStatus).toBe('ok');
  });

  it('stores the tree URI for folder imports', async () => {
    const { book } = await repo.upsertFromPick(file('a.pdf'), 'fp1', 1, 'content://tree/1');
    expect(book.treeUri).toBe('content://tree/1');
  });

  it('lists most recently opened first, falling back to added date', async () => {
    const a = await repo.upsertFromPick(file('a.pdf'), 'fa', 10);
    await repo.upsertFromPick(file('b.pdf'), 'fb', 20);
    await db.run('UPDATE books SET last_opened_at = 30 WHERE id = ?', [a.book.id]);
    const titles = (await repo.listBooks()).map((b) => b.title);
    expect(titles).toEqual(['a', 'b']);
  });

  it('relink keeps progress when the fingerprint matches', async () => {
    const { book } = await repo.upsertFromPick(file('a.pdf'), 'fp1', 1);
    await db.run('UPDATE books SET last_page = 9 WHERE id = ?', [book.id]);
    await repo.setFileStatus(book.id, 'missing');
    expect(await repo.relink(book.id, file('a2.pdf', 'content://relinked'), 'fp1')).toBe('ok');
    const after = (await repo.getBook(book.id))!;
    expect(after.uri).toBe('content://relinked');
    expect(after.fileStatus).toBe('ok');
    expect(after.lastPage).toBe(9);
  });

  it('relink with a different file asks for confirmation (mismatch) unless forced', async () => {
    const { book } = await repo.upsertFromPick(file('a.pdf'), 'fp1', 1);
    expect(await repo.relink(book.id, file('other.pdf'), 'fp-other')).toBe('mismatch');
    expect((await repo.getBook(book.id))!.fingerprint).toBe('fp1');
    expect(await repo.relink(book.id, file('other.pdf'), 'fp-other', true)).toBe('ok');
    expect((await repo.getBook(book.id))!.fingerprint).toBe('fp-other');
  });

  it('relink refuses a file that already belongs to another book', async () => {
    const a = await repo.upsertFromPick(file('a.pdf'), 'fa', 1);
    await repo.upsertFromPick(file('b.pdf'), 'fb', 2);
    expect(await repo.relink(a.book.id, file('b.pdf'), 'fb', true)).toBe('duplicate');
  });

  it('removing a book deletes its rows and children only', async () => {
    const a = await repo.upsertFromPick(file('a.pdf'), 'fa', 1);
    const b = await repo.upsertFromPick(file('b.pdf'), 'fb', 2);
    for (const id of [a.book.id, b.book.id]) {
      await db.run('INSERT INTO sessions (book_id, opened_at, start_page, end_page) VALUES (?, 1, 1, 2)', [id]);
      await db.run("INSERT INTO bookmarks (book_id, page, label, created_at) VALUES (?, 3, 'x', 1)", [id]);
    }
    await repo.removeBook(a.book.id);
    expect(await repo.getBook(a.book.id)).toBeNull();
    expect(await db.all('SELECT * FROM sessions')).toHaveLength(1);
    expect(await db.all('SELECT * FROM bookmarks')).toHaveLength(1);
    expect(await repo.getBook(b.book.id)).not.toBeNull();
  });

  it('rejects an invalid file status', async () => {
    const { book } = await repo.upsertFromPick(file('a.pdf'), 'fa', 1);
    await expect(db.run("UPDATE books SET file_status = 'bogus' WHERE id = ?", [book.id])).rejects.toThrow();
  });
});

describe('titleFromFileName', () => {
  it('strips only a trailing .pdf', () => {
    expect(titleFromFileName('My.pdf.notes.pdf')).toBe('My.pdf.notes');
    expect(titleFromFileName('.pdf')).toBe('.pdf');
  });
});
