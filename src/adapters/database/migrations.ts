import type { DatabaseAdapter } from './types';
import { DatabaseOpenError } from './types';

export interface Migration {
  version: number;
  /** One SQL statement per entry. */
  statements: readonly string[];
}

/**
 * The locked v1 schema, copied from SPEC.md §3. tests/unit/schema-lock.test.ts compares the two.
 * Never edit a released migration. Update SPEC.md, then append a new one.
 */
const V1_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS series (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    sort_name TEXT NOT NULL,
    auto_detected INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS books (
    id TEXT PRIMARY KEY,
    file_hash TEXT NOT NULL UNIQUE,
    file_path TEXT NOT NULL,
    storage_kind TEXT NOT NULL CHECK (storage_kind IN ('internal', 'external', 'saf_uri', 'opfs')),
    format TEXT NOT NULL CHECK (format IN ('epub', 'cbz', 'cbr', 'cb7', 'mobi', 'azw3', 'fb2')),
    title TEXT NOT NULL,
    sort_title TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT 'unknown',
    writing_mode TEXT NOT NULL DEFAULT 'auto' CHECK (writing_mode IN ('auto', 'ltr', 'rtl', 'vertical-rl')),
    cover_path TEXT,
    page_count INTEGER,
    file_size INTEGER NOT NULL DEFAULT 0,
    series_id TEXT REFERENCES series(id) ON DELETE SET NULL,
    series_index REAL,
    jellyfin_server_id TEXT,
    jellyfin_item_id TEXT,
    read_status TEXT NOT NULL DEFAULT 'unread' CHECK (read_status IN ('unread', 'reading', 'finished')),
    fts_indexed INTEGER NOT NULL DEFAULT 0,
    added_at INTEGER NOT NULL,
    last_opened_at INTEGER
  )`,
  'CREATE INDEX IF NOT EXISTS idx_books_series ON books(series_id, series_index)',
  'CREATE INDEX IF NOT EXISTS idx_books_last_opened ON books(last_opened_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_books_jellyfin ON books(jellyfin_server_id, jellyfin_item_id)',
  `CREATE TABLE IF NOT EXISTS shelves (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS book_shelves (
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    shelf_id TEXT NOT NULL REFERENCES shelves(id) ON DELETE CASCADE,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (book_id, shelf_id)
  )`,
  `CREATE TABLE IF NOT EXISTS progress (
    book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
    location_cfi TEXT,
    chapter_index INTEGER NOT NULL DEFAULT 0,
    char_offset INTEGER NOT NULL DEFAULT 0,
    page_index INTEGER NOT NULL DEFAULT 0,
    scroll_fraction REAL NOT NULL DEFAULT 0.0,
    percent REAL NOT NULL DEFAULT 0.0,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS bookmarks (
    id TEXT PRIMARY KEY,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    location_cfi TEXT,
    page_index INTEGER,
    chapter_title TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL DEFAULT '',
    excerpt TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_bookmarks_book ON bookmarks(book_id, created_at DESC)',
  `CREATE TABLE IF NOT EXISTS highlights (
    id TEXT PRIMARY KEY,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    cfi_range TEXT NOT NULL,
    chapter_index INTEGER NOT NULL DEFAULT 0,
    chapter_title TEXT NOT NULL DEFAULT '',
    selected_text TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT 'amber' CHECK (color IN ('amber', 'green', 'blue', 'pink', 'purple')),
    note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_highlights_book ON highlights(book_id, chapter_index)',
  `CREATE TABLE IF NOT EXISTS book_chunks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    chapter_index INTEGER NOT NULL,
    chapter_title TEXT NOT NULL DEFAULT '',
    paragraph_index INTEGER NOT NULL,
    char_offset INTEGER NOT NULL,
    location_cfi TEXT,
    text_content TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_book_chunks_order ON book_chunks(book_id, chapter_index, char_offset)`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS book_text_fts USING fts5(
    text_content,
    content='book_chunks',
    content_rowid='id',
    tokenize='trigram'
  )`,
  `CREATE TABLE IF NOT EXISTS series_glossary (
    id TEXT PRIMARY KEY,
    series_id TEXT NOT NULL REFERENCES series(id) ON DELETE CASCADE,
    term TEXT NOT NULL,
    definition TEXT NOT NULL,
    source_book_id TEXT REFERENCES books(id) ON DELETE SET NULL,
    source_chapter_index INTEGER,
    source_cfi TEXT,
    created_at INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_glossary_series ON series_glossary(series_id, term)',
  `CREATE TABLE IF NOT EXISTS saved_vocab (
    id TEXT PRIMARY KEY,
    word TEXT NOT NULL,
    reading TEXT NOT NULL DEFAULT '',
    base_form TEXT NOT NULL DEFAULT '',
    meaning TEXT NOT NULL,
    context_sentence TEXT NOT NULL DEFAULT '',
    book_id TEXT REFERENCES books(id) ON DELETE SET NULL,
    book_title TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS jellyfin_servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    base_url TEXT NOT NULL,
    user_id TEXT NOT NULL,
    username TEXT NOT NULL,
    access_token TEXT NOT NULL,
    device_id TEXT NOT NULL,
    bookreader_plugin_enabled INTEGER NOT NULL DEFAULT 0,
    last_synced_at INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS reading_sessions (
    id TEXT PRIMARY KEY,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    started_at INTEGER NOT NULL,
    ended_at INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS watched_folders (
    id TEXT PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    last_scanned_at INTEGER
  )`,
];

export const MIGRATIONS: readonly Migration[] = [{ version: 1, statements: V1_STATEMENTS }];

export async function getSchemaVersion(db: DatabaseAdapter): Promise<number> {
  const tables = await db.query(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
  );
  if (tables.length === 0) return 0;

  const [row] = await db.query<{ version: number | null }>(
    'SELECT MAX(version) AS version FROM schema_migrations',
  );
  return row?.version ?? 0;
}

/**
 * Applies every pending migration in order, each in its own transaction.
 * Safe to call on every start. Returns the resulting schema version.
 */
export async function runMigrations(
  db: DatabaseAdapter,
  migrations: readonly Migration[] = MIGRATIONS,
): Promise<number> {
  const current = await getSchemaVersion(db);
  const latest = Math.max(0, ...migrations.map((migration) => migration.version));
  if (current > latest) {
    throw new DatabaseOpenError(
      'newer-version',
      `Database schema ${current} is newer than the supported schema ${latest}`,
    );
  }

  const pending = migrations
    .filter((migration) => migration.version > current)
    .sort((a, b) => a.version - b.version);

  for (const migration of pending) {
    await db.transaction(async () => {
      for (const statement of migration.statements) await db.execute(statement);
      await db.execute('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', [
        migration.version,
        Date.now(),
      ]);
    });
  }
  return latest;
}
