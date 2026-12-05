import { beforeEach, describe, expect, it } from 'vitest';
import { BooksRepo } from './books-repo';
import { CoversRepo } from './covers-repo';
import { runMigrations } from './migrator';
import { createTestDb } from './node-test-db';
import type { Db } from './types';

let db: Db;
let covers: CoversRepo;
let id: string;

beforeEach(async () => {
  db = createTestDb();
  await runMigrations(db);
  const books = new BooksRepo(db, () => 'b1');
  id = (await books.upsertFromPick({ uri: 'content://x', displayName: 'a.pdf', size: 10, lastModified: 1, persisted: true }, 'fp', 1)).book.id;
  covers = new CoversRepo(db);
});

describe('CoversRepo', () => {
  it('stores, replaces and lists covers', async () => {
    expect(await covers.has(id)).toBe(false);
    await covers.save(id, 'data:image/jpeg;base64,AAA');
    expect(await covers.has(id)).toBe(true);
    await covers.save(id, 'data:image/jpeg;base64,BBB');
    expect((await covers.all()).get(id)).toBe('data:image/jpeg;base64,BBB');
  });
  it('disappears with the book (removing a book never touches the PDF, only DB rows)', async () => {
    await covers.save(id, 'x');
    await db.run('DELETE FROM books WHERE id = ?', [id]);
    expect((await covers.all()).size).toBe(0);
  });
});
