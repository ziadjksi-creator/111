export interface Migration {
  version: number;
  sql: string;
}

/**
 * Numbered, append-only. Never edit an applied migration: add a new one.
 * No semicolons inside string literals (the SQLite plugin splits on ';').
 */
export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    sql: `
CREATE TABLE books (
  id TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL UNIQUE,
  uri TEXT NOT NULL,
  tree_uri TEXT,
  display_name TEXT NOT NULL,
  title TEXT NOT NULL,
  author TEXT,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  last_modified INTEGER,
  total_pages INTEGER NOT NULL DEFAULT 0,
  added_at INTEGER NOT NULL,
  start_date INTEGER,
  finished_date INTEGER,
  last_page INTEGER NOT NULL DEFAULT 1,
  furthest_page INTEGER NOT NULL DEFAULT 0,
  last_offset REAL NOT NULL DEFAULT 0,
  last_zoom REAL NOT NULL DEFAULT 1,
  last_opened_at INTEGER,
  file_status TEXT NOT NULL DEFAULT 'ok' CHECK (file_status IN ('ok','missing','no_permission')),
  cover_path TEXT
);
CREATE TABLE sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  opened_at INTEGER NOT NULL,
  closed_at INTEGER,
  start_page INTEGER NOT NULL,
  end_page INTEGER NOT NULL,
  active_seconds INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_sessions_book ON sessions(book_id, opened_at);
CREATE TABLE bookmarks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  page INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_bookmarks_book ON bookmarks(book_id, page);
CREATE TABLE notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  page INTEGER NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_notes_book ON notes(book_id, page);
CREATE TABLE highlights (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  page INTEGER NOT NULL,
  rects_json TEXT NOT NULL,
  text TEXT NOT NULL,
  color TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_highlights_book ON highlights(book_id, page);
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`,
  },
  {
    version: 2,
    sql: `
CREATE TABLE covers (
  book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
`,
  },
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;
