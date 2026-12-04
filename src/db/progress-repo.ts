import type { Db } from './types';

export interface Progress {
  page: number;
  /** Fraction (0..1) of the page height scrolled past the top of the viewport. */
  offset: number;
  zoom: number;
}

export interface SessionHandle {
  id: number;
  startPage: number;
}

/** Reading position, furthest page, start/finish dates and reading sessions. */
export class ProgressRepo {
  constructor(private readonly db: Db) {}

  async load(bookId: string): Promise<Progress | null> {
    const rows = await this.db.all<{ last_page: number; last_offset: number; last_zoom: number; last_opened_at: number | null }>(
      'SELECT last_page, last_offset, last_zoom, last_opened_at FROM books WHERE id = ?',
      [bookId],
    );
    const r = rows[0];
    if (!r || r.last_opened_at === null) return null; // never opened: start from the top
    return { page: Math.max(1, r.last_page), offset: clamp01(r.last_offset), zoom: r.last_zoom > 0 ? r.last_zoom : 1 };
  }

  /** Called on every (debounced) position change and on close. Also maintains furthest page and dates. */
  async save(bookId: string, p: Progress, totalPages: number, now: number): Promise<void> {
    const page = Math.min(Math.max(1, Math.round(p.page)), Math.max(1, totalPages));
    await this.db.run(
      `UPDATE books SET
         last_page = ?, last_offset = ?, last_zoom = ?, last_opened_at = ?,
         furthest_page = MAX(furthest_page, ?),
         start_date = COALESCE(start_date, ?),
         finished_date = CASE WHEN finished_date IS NULL AND ? >= ? AND ? > 1 THEN ? ELSE finished_date END
       WHERE id = ?`,
      [page, clamp01(p.offset), p.zoom, now, page, now, page, totalPages, totalPages, now, bookId],
    );
  }

  async startSession(bookId: string, startPage: number, now: number): Promise<SessionHandle> {
    await this.db.run('INSERT INTO sessions (book_id, opened_at, start_page, end_page) VALUES (?, ?, ?, ?)', [bookId, now, startPage, startPage]);
    const rows = await this.db.all<{ id: number }>('SELECT MAX(id) AS id FROM sessions WHERE book_id = ?', [bookId]);
    return { id: rows[0].id, startPage };
  }

  async updateSession(id: number, endPage: number, activeSeconds: number, now: number, closed = false): Promise<void> {
    await this.db.run('UPDATE sessions SET end_page = ?, active_seconds = ?, closed_at = ? WHERE id = ?', [
      endPage,
      Math.max(0, Math.round(activeSeconds)),
      closed ? now : null,
      id,
    ]);
  }
}

function clamp01(n: number): number {
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

export function progressPercent(furthestPage: number, totalPages: number): number {
  if (totalPages <= 0) return 0;
  return Math.min(100, Math.round((furthestPage / totalPages) * 100));
}
