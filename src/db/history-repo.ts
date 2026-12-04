import type { Db } from './types';

export interface HistoryItem {
  sessionId: number;
  bookId: string;
  title: string;
  openedAt: number;
  startPage: number;
  endPage: number;
  activeSeconds: number;
}

export interface HistoryTotals {
  sessions: number;
  seconds: number;
  books: number;
}

interface Row {
  id: number;
  book_id: string;
  title: string;
  opened_at: number;
  start_page: number;
  end_page: number;
  active_seconds: number;
}

export class HistoryRepo {
  constructor(private readonly db: Db) {}

  /** Newest first. Sessions of removed books are gone with them (ON DELETE CASCADE). */
  async recent(limit = 100): Promise<HistoryItem[]> {
    const rows = await this.db.all<Row>(
      `SELECT s.id, s.book_id, b.title, s.opened_at, s.start_page, s.end_page, s.active_seconds
       FROM sessions s JOIN books b ON b.id = s.book_id
       ORDER BY s.opened_at DESC, s.id DESC LIMIT ?`,
      [limit],
    );
    return rows.map((r) => ({
      sessionId: r.id,
      bookId: r.book_id,
      title: r.title,
      openedAt: r.opened_at,
      startPage: r.start_page,
      endPage: r.end_page,
      activeSeconds: r.active_seconds,
    }));
  }

  async totals(): Promise<HistoryTotals> {
    const r = await this.db.all<{ n: number; s: number | null; b: number }>(
      'SELECT COUNT(*) AS n, SUM(active_seconds) AS s, COUNT(DISTINCT book_id) AS b FROM sessions',
    );
    return { sessions: r[0].n, seconds: r[0].s ?? 0, books: r[0].b };
  }
}

export function formatDuration(seconds: number): string {
  if (seconds < 60) return seconds <= 0 ? 'أقل من دقيقة' : `${seconds} ثانية`;
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m} دقيقة`;
  const h = Math.floor(m / 60);
  return `${h} س ${m % 60} د`;
}
