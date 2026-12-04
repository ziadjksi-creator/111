import type { Book } from '../db/books-repo';

export type StatusFilter = 'all' | 'unread' | 'reading' | 'finished';
export type SortKey = 'recent' | 'title' | 'added' | 'progress';

export interface ViewOptions {
  query: string;
  status: StatusFilter;
  sort: SortKey;
}

/** Lower-case, strip Arabic diacritics/tatweel, unify alef/yeh/teh-marbuta forms so "أحمد" matches "احمد". */
export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

export function statusOf(b: Pick<Book, 'lastOpenedAt' | 'finishedDate'>): Exclude<StatusFilter, 'all'> {
  if (b.finishedDate !== null) return 'finished';
  return b.lastOpenedAt === null ? 'unread' : 'reading';
}

const ratio = (b: Book) => (b.totalPages > 0 ? b.furthestPage / b.totalPages : 0);

export function filterAndSort(books: Book[], o: ViewOptions): Book[] {
  const q = normalize(o.query);
  const out = books.filter((b) => {
    if (o.status !== 'all' && statusOf(b) !== o.status) return false;
    if (!q) return true;
    return normalize(`${b.title} ${b.displayName}`).includes(q);
  });
  const by: Record<SortKey, (a: Book, b: Book) => number> = {
    recent: (a, b) => (b.lastOpenedAt ?? b.addedAt) - (a.lastOpenedAt ?? a.addedAt),
    added: (a, b) => b.addedAt - a.addedAt,
    title: (a, b) => a.title.localeCompare(b.title, ['ar', 'en'], { numeric: true, sensitivity: 'base' }),
    progress: (a, b) => ratio(b) - ratio(a),
  };
  return [...out].sort(by[o.sort]);
}
