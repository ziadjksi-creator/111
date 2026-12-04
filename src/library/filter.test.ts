import { describe, expect, it } from 'vitest';
import type { Book } from '../db/books-repo';
import { filterAndSort, normalize, statusOf } from './filter';

const mk = (o: Partial<Book> & { title: string }): Book => ({
  id: o.title, fingerprint: o.title, uri: '', treeUri: null, displayName: `${o.title}.pdf`, sizeBytes: 1, lastModified: null,
  totalPages: 100, addedAt: 1, startDate: null, finishedDate: null, lastPage: 1, furthestPage: 0, lastOpenedAt: null, fileStatus: 'ok', ...o,
});
const books = [
  mk({ title: 'أحمد والذئب', addedAt: 3 }),
  mk({ title: 'Clean Code', addedAt: 1, lastOpenedAt: 50, furthestPage: 60 }),
  mk({ title: 'الإنسان الأخير', addedAt: 2, lastOpenedAt: 90, furthestPage: 100, finishedDate: 90 }),
];
const opts = { query: '', status: 'all' as const, sort: 'recent' as const };

describe('library filter/sort', () => {
  it('normalizes Arabic variants', () => {
    expect(normalize('أَحمد')).toBe(normalize('احمد'));
    expect(normalize('مدرسة')).toBe(normalize('مدرسه'));
  });
  it('searches ignoring alef forms and case', () => {
    expect(filterAndSort(books, { ...opts, query: 'احمد' }).map((b) => b.title)).toEqual(['أحمد والذئب']);
    expect(filterAndSort(books, { ...opts, query: 'CLEAN' }).map((b) => b.title)).toEqual(['Clean Code']);
    expect(filterAndSort(books, { ...opts, query: 'الانسان' }).length).toBe(1);
  });
  it('classifies status', () => {
    expect(books.map(statusOf)).toEqual(['unread', 'reading', 'finished']);
    expect(filterAndSort(books, { ...opts, status: 'reading' }).map((b) => b.title)).toEqual(['Clean Code']);
  });
  it('sorts by recent / added / progress / title', () => {
    expect(filterAndSort(books, opts).map((b) => b.title)).toEqual(['الإنسان الأخير', 'Clean Code', 'أحمد والذئب']);
    expect(filterAndSort(books, { ...opts, sort: 'added' }).map((b) => b.title)[0]).toBe('أحمد والذئب');
    expect(filterAndSort(books, { ...opts, sort: 'progress' }).map((b) => b.title)[0]).toBe('الإنسان الأخير');
    const t = filterAndSort(books, { ...opts, sort: 'title' }).map((b) => b.title);
    expect(t.indexOf('أحمد والذئب')).toBeLessThan(t.indexOf('الإنسان الأخير'));
  });
});
