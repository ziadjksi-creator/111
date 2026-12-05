import type { Db } from './types';

/** First-page thumbnails (JPEG data URLs, ~10-25 KB each) so the library can show real covers. Purely a cache. */
export class CoversRepo {
  constructor(private readonly db: Db) {}

  async all(): Promise<Map<string, string>> {
    const rows = await this.db.all<{ book_id: string; data: string }>('SELECT book_id, data FROM covers');
    return new Map(rows.map((r) => [r.book_id, r.data]));
  }

  async has(bookId: string): Promise<boolean> {
    const rows = await this.db.all<{ n: number }>('SELECT COUNT(*) AS n FROM covers WHERE book_id = ?', [bookId]);
    return (rows[0]?.n ?? 0) > 0;
  }

  async save(bookId: string, data: string): Promise<void> {
    await this.db.run('INSERT OR REPLACE INTO covers (book_id, data, created_at) VALUES (?, ?, ?)', [bookId, data, Date.now()]);
  }
}
