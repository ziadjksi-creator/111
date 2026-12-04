import { beforeEach, describe, expect, it } from 'vitest';
import { BooksRepo } from './books-repo';
import { HistoryRepo, formatDuration } from './history-repo';
import { runMigrations } from './migrator';
import { createTestDb } from './node-test-db';
import { ProgressRepo } from './progress-repo';
import type { Db } from './types';

let db: Db;
let books: BooksRepo;
let n = 0;
beforeEach(async () => {
  db = createTestDb();
  await runMigrations(db);
  n = 0;
  books = new BooksRepo(db, () => `b${++n}`);
});
const add = (name: string) => books.upsertFromPick({ uri: `c://${name}`, displayName: `${name}.pdf`, size: 1, lastModified: 1, persisted: true }, `fp-${name}`, 1);

describe('HistoryRepo', () => {
  it('lists sessions newest first with titles and totals', async () => {
    const a = (await add('A')).book, b = (await add('B')).book;
    const p = new ProgressRepo(db);
    const s1 = await p.startSession(a.id, 1, 100); await p.updateSession(s1.id, 9, 120, 200, true);
    const s2 = await p.startSession(b.id, 5, 300); await p.updateSession(s2.id, 8, 60, 400, true);
    const h = new HistoryRepo(db);
    const list = await h.recent();
    expect(list.map((x) => x.title)).toEqual(['B', 'A']);
    expect(list[1]).toMatchObject({ startPage: 1, endPage: 9, activeSeconds: 120 });
    expect(await h.totals()).toEqual({ sessions: 2, seconds: 180, books: 2 });
  });
  it('removing a book removes its history only', async () => {
    const a = (await add('A')).book, b = (await add('B')).book;
    const p = new ProgressRepo(db);
    await p.startSession(a.id, 1, 1); await p.startSession(b.id, 1, 2);
    await books.removeBook(a.id);
    expect((await new HistoryRepo(db).recent()).map((x) => x.title)).toEqual(['B']);
  });
  it('formats durations', () => {
    expect(formatDuration(0)).toBe('أقل من دقيقة');
    expect(formatDuration(45)).toBe('45 ثانية');
    expect(formatDuration(600)).toBe('10 دقيقة');
    expect(formatDuration(3900)).toBe('1 س 5 د');
  });
});
