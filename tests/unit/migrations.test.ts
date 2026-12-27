import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getSchemaVersion,
  MIGRATIONS,
  runMigrations,
  type Migration,
} from '@/adapters/database/migrations';
import { MemoryDatabase } from '@/adapters/database/web-db';
import { countSqlStatements } from '@/core/sql-statement';
import { countRows, insertBook, insertIndexedChunk } from '../helpers/fixtures';

let db: MemoryDatabase;

beforeEach(async () => {
  db = new MemoryDatabase();
  await db.init();
});

afterEach(() => db.close());

async function listObjects(type: 'table' | 'index'): Promise<string[]> {
  const rows = await db.query<{ name: string }>(
    `SELECT name FROM sqlite_master
     WHERE type = ? AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'book_text_fts_%'
     ORDER BY name`,
    [type],
  );
  return rows.map((row) => row.name);
}

describe('runMigrations', () => {
  it('creates the complete v1 schema', async () => {
    expect(await getSchemaVersion(db)).toBe(0);
    expect(await runMigrations(db)).toBe(1);

    expect(await listObjects('table')).toEqual([
      'app_settings',
      'book_chunks',
      'book_shelves',
      'book_text_fts',
      'bookmarks',
      'books',
      'highlights',
      'jellyfin_servers',
      'progress',
      'reading_sessions',
      'saved_vocab',
      'schema_migrations',
      'series',
      'series_glossary',
      'shelves',
      'watched_folders',
    ]);
    expect(await listObjects('index')).toEqual([
      'idx_book_chunks_order',
      'idx_bookmarks_book',
      'idx_books_jellyfin',
      'idx_books_last_opened',
      'idx_books_series',
      'idx_glossary_series',
      'idx_highlights_book',
    ]);
  });

  it('records version 1 and does nothing on later runs', async () => {
    await runMigrations(db);
    await insertBook(db, 'a');
    const before = await db.query('SELECT * FROM schema_migrations');
    expect(before).toEqual([{ version: 1, applied_at: expect.any(Number) as number }]);

    const execute = vi.spyOn(db, 'execute');
    expect(await runMigrations(db)).toBe(1);

    expect(execute).not.toHaveBeenCalled();
    expect(await db.query('SELECT * FROM schema_migrations')).toEqual(before);
    expect(await countRows(db, 'books')).toBe(1);
  });

  it('sends exactly one statement per call, inside one transaction', async () => {
    const execute = vi.spyOn(db, 'execute');
    const transaction = vi.spyOn(db, 'transaction');
    await runMigrations(db);

    const statements = execute.mock.calls.map(([statement]) => statement);
    expect(statements).toHaveLength((MIGRATIONS[0]?.statements.length ?? 0) + 1);
    expect(statements.map(countSqlStatements)).toEqual(statements.map(() => 1));
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('rolls a failing migration back completely and keeps earlier ones', async () => {
    const broken: Migration = {
      version: 2,
      statements: ['CREATE TABLE half_done (id INTEGER)', 'CREATE TABLE books (id INTEGER)'],
    };
    await expect(runMigrations(db, [...MIGRATIONS, broken])).rejects.toThrow(/already exists/);

    expect(await getSchemaVersion(db)).toBe(1);
    expect(await listObjects('table')).not.toContain('half_done');
    // The connection must be usable again, not stuck inside the failed transaction.
    await insertBook(db, 'after');
    expect(await countRows(db, 'books')).toBe(1);
  });

  it('refuses a database from a newer app version', async () => {
    await runMigrations(db);
    await db.execute('INSERT INTO schema_migrations (version, applied_at) VALUES (99, 1)');
    await expect(runMigrations(db)).rejects.toMatchObject({ code: 'newer-version' });
  });
});

describe('v1 schema behaviour', () => {
  beforeEach(async () => {
    await runMigrations(db);
  });

  it('deletes progress and bookmarks together with their book', async () => {
    for (const id of ['keep', 'drop']) {
      await insertBook(db, id);
      await db.execute('INSERT INTO progress (book_id, updated_at) VALUES (?, 1)', [id]);
      await db.execute('INSERT INTO bookmarks (id, book_id, created_at) VALUES (?, ?, 1)', [
        `bookmark-${id}`,
        id,
      ]);
    }

    expect(await db.execute('DELETE FROM books WHERE id = ?', ['drop'])).toEqual({ changes: 1 });

    expect(await db.query('SELECT book_id FROM progress')).toEqual([{ book_id: 'keep' }]);
    expect(await db.query('SELECT book_id FROM bookmarks')).toEqual([{ book_id: 'keep' }]);
  });

  it('rejects rows that reference a missing book', async () => {
    await expect(
      db.execute("INSERT INTO progress (book_id, updated_at) VALUES ('ghost', 1)"),
    ).rejects.toThrow(/FOREIGN KEY/);
  });

  it('finds English and Japanese substrings through the trigram index', async () => {
    await insertBook(db, 'slime');
    const english = await insertIndexedChunk(
      db,
      'slime',
      'The slime named Rimuru Tempest woke up.',
    );
    const japanese = await insertIndexedChunk(db, 'slime', '気がつくと転生したらスライムだった。');

    const search = async (term: string) =>
      (
        await db.query<{ rowid: number }>(
          'SELECT rowid FROM book_text_fts WHERE book_text_fts MATCH ? ORDER BY rowid',
          [`"${term}"`],
        )
      ).map((row) => row.rowid);

    expect(await search('Rimuru')).toEqual([english]);
    expect(await search('imur')).toEqual([english]);
    expect(await search('転生したら')).toEqual([japanese]);
    expect(await search('スライム')).toEqual([japanese]);
    expect(await search('Veldora')).toEqual([]);
  });
});
