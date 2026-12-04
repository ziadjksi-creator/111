import { beforeEach, describe, expect, it } from 'vitest';
import { BooksRepo } from './books-repo';
import { runMigrations } from './migrator';
import { createTestDb } from './node-test-db';
import { ProgressRepo, progressPercent } from './progress-repo';
import type { Db } from './types';

let db: Db;
let books: BooksRepo;
let progress: ProgressRepo;
let id: string;

beforeEach(async () => {
  db = createTestDb();
  await runMigrations(db);
  books = new BooksRepo(db, () => 'b1');
  progress = new ProgressRepo(db);
  const { book } = await books.upsertFromPick({ uri: 'content://x', displayName: 'a.pdf', size: 10, lastModified: 1, persisted: true }, 'fp1', 1);
  id = book.id;
});

describe('ProgressRepo', () => {
  it('has no saved position for a never-opened book', async () => {
    expect(await progress.load(id)).toBeNull();
  });
  it('round-trips page, offset and zoom', async () => {
    await progress.save(id, { page: 42, offset: 0.37, zoom: 1.8 }, 300, 1000);
    expect(await progress.load(id)).toEqual({ page: 42, offset: 0.37, zoom: 1.8 });
  });
  it('furthest page never goes backwards; start date is set once', async () => {
    await progress.save(id, { page: 50, offset: 0, zoom: 1 }, 300, 1000);
    await progress.save(id, { page: 10, offset: 0, zoom: 1 }, 300, 2000);
    const b = await books.getBook(id);
    expect(b?.furthestPage).toBe(50);
    expect(b?.lastPage).toBe(10);
    expect(b?.startDate).toBe(1000);
  });
  it('marks finished only when the last page of a multi-page book is reached', async () => {
    await progress.save(id, { page: 299, offset: 0, zoom: 1 }, 300, 1000);
    expect((await books.getBook(id))?.finishedDate).toBeNull();
    await progress.save(id, { page: 300, offset: 0, zoom: 1 }, 300, 2000);
    expect((await books.getBook(id))?.finishedDate).toBe(2000);
  });
  it('clamps garbage input', async () => {
    await progress.save(id, { page: 9999, offset: 7, zoom: 1 }, 300, 1);
    expect(await progress.load(id)).toEqual({ page: 300, offset: 1, zoom: 1 });
  });
  it('records sessions', async () => {
    const s = await progress.startSession(id, 5, 100);
    await progress.updateSession(s.id, 20, 61.4, 200, true);
    const rows = await db.all<{ end_page: number; active_seconds: number; closed_at: number }>('SELECT * FROM sessions WHERE id = ?', [s.id]);
    expect(rows[0]).toMatchObject({ end_page: 20, active_seconds: 61, closed_at: 200 });
  });
  it('computes percent', () => {
    expect(progressPercent(0, 0)).toBe(0);
    expect(progressPercent(150, 300)).toBe(50);
    expect(progressPercent(400, 300)).toBe(100);
  });
});
