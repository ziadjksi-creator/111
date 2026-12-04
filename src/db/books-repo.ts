import type { FileStatus, PickedFile } from '../files/plugin';
import type { Db } from './types';

export interface Book {
  id: string;
  fingerprint: string;
  uri: string;
  treeUri: string | null;
  displayName: string;
  title: string;
  sizeBytes: number;
  lastModified: number | null;
  totalPages: number;
  addedAt: number;
  startDate: number | null;
  finishedDate: number | null;
  lastPage: number;
  furthestPage: number;
  lastOpenedAt: number | null;
  fileStatus: FileStatus;
}

interface BookRow {
  id: string;
  fingerprint: string;
  uri: string;
  tree_uri: string | null;
  display_name: string;
  title: string;
  size_bytes: number;
  last_modified: number | null;
  total_pages: number;
  added_at: number;
  start_date: number | null;
  finished_date: number | null;
  last_page: number;
  furthest_page: number;
  last_opened_at: number | null;
  file_status: FileStatus;
}

function toBook(r: BookRow): Book {
  return {
    id: r.id,
    fingerprint: r.fingerprint,
    uri: r.uri,
    treeUri: r.tree_uri,
    displayName: r.display_name,
    title: r.title,
    sizeBytes: r.size_bytes,
    lastModified: r.last_modified,
    totalPages: r.total_pages,
    addedAt: r.added_at,
    startDate: r.start_date,
    finishedDate: r.finished_date,
    lastPage: r.last_page,
    furthestPage: r.furthest_page,
    lastOpenedAt: r.last_opened_at,
    fileStatus: r.file_status,
  };
}

export function titleFromFileName(name: string): string {
  const t = name.replace(/\.pdf$/i, '').trim();
  return t || name;
}

export type RelinkResult = 'ok' | 'mismatch' | 'duplicate';

export class BooksRepo {
  constructor(
    private readonly db: Db,
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {}

  async getBook(id: string): Promise<Book | null> {
    const rows = await this.db.all<BookRow>('SELECT * FROM books WHERE id = ?', [id]);
    return rows[0] ? toBook(rows[0]) : null;
  }

  async getByFingerprint(fingerprint: string): Promise<Book | null> {
    const rows = await this.db.all<BookRow>('SELECT * FROM books WHERE fingerprint = ?', [fingerprint]);
    return rows[0] ? toBook(rows[0]) : null;
  }

  async listBooks(): Promise<Book[]> {
    const rows = await this.db.all<BookRow>('SELECT * FROM books ORDER BY COALESCE(last_opened_at, added_at) DESC, added_at DESC');
    return rows.map(toBook);
  }

  /**
   * Adds the book, or - if a book with the same fingerprint already exists (moved/renamed file, re-added) -
   * re-points it to the new URI and keeps all its progress.
   */
  async upsertFromPick(
    file: PickedFile,
    fingerprint: string,
    now: number,
    treeUri: string | null = null,
  ): Promise<{ book: Book; created: boolean }> {
    const existing = await this.getByFingerprint(fingerprint);
    if (existing) {
      await this.db.run(
        `UPDATE books SET uri = ?, tree_uri = ?, display_name = ?, size_bytes = ?, last_modified = ?, file_status = 'ok' WHERE id = ?`,
        [file.uri, treeUri, file.displayName, Math.max(file.size, 0), file.lastModified || null, existing.id],
      );
      return { book: (await this.getBook(existing.id)) as Book, created: false };
    }
    const id = this.newId();
    await this.db.run(
      `INSERT INTO books (id, fingerprint, uri, tree_uri, display_name, title, size_bytes, last_modified, added_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        fingerprint,
        file.uri,
        treeUri,
        file.displayName,
        titleFromFileName(file.displayName),
        Math.max(file.size, 0),
        file.lastModified || null,
        now,
      ],
    );
    return { book: (await this.getBook(id)) as Book, created: true };
  }

  async setTotalPages(id: string, pages: number): Promise<void> {
    await this.db.run('UPDATE books SET total_pages = ? WHERE id = ?', [pages, id]);
  }

  async setFileStatus(id: string, status: FileStatus): Promise<void> {
    await this.db.run('UPDATE books SET file_status = ? WHERE id = ?', [status, id]);
  }

  /** Points a book at a newly selected file without losing progress. */
  async relink(id: string, file: PickedFile, fingerprint: string, force = false): Promise<RelinkResult> {
    const book = await this.getBook(id);
    if (!book) throw new Error(`Unknown book ${id}`);
    const other = await this.db.all<{ id: string }>('SELECT id FROM books WHERE fingerprint = ? AND id <> ?', [fingerprint, id]);
    if (other.length > 0) return 'duplicate';
    if (book.fingerprint !== fingerprint && !force) return 'mismatch';
    await this.db.run(
      `UPDATE books SET uri = ?, tree_uri = NULL, display_name = ?, size_bytes = ?, last_modified = ?, fingerprint = ?, file_status = 'ok' WHERE id = ?`,
      [file.uri, file.displayName, Math.max(file.size, 0), file.lastModified || null, fingerprint, id],
    );
    return 'ok';
  }

  /** Removes the book from the archive DB only. The PDF file itself is never touched. */
  async removeBook(id: string): Promise<void> {
    for (const table of ['sessions', 'bookmarks', 'notes', 'highlights']) {
      await this.db.run(`DELETE FROM ${table} WHERE book_id = ?`, [id]);
    }
    await this.db.run('DELETE FROM books WHERE id = ?', [id]);
  }
}
