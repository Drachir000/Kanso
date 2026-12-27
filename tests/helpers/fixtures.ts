import type { DatabaseAdapter } from '../../src/adapters/database/types';

/** Inserts a minimal valid book row. */
export async function insertBook(db: DatabaseAdapter, id: string): Promise<void> {
  await db.execute(
    `INSERT INTO books (id, file_hash, file_path, storage_kind, format, title, sort_title, added_at)
     VALUES (?, ?, ?, 'opfs', 'epub', ?, ?, 1)`,
    [id, `hash-${id}`, `books/${id}.epub`, `Title ${id}`, `title ${id}`],
  );
}

/** Adds a chunk plus its full-text index row. The index is not filled automatically. */
export async function insertIndexedChunk(
  db: DatabaseAdapter,
  bookId: string,
  text: string,
): Promise<number> {
  const { lastInsertRowId } = await db.execute(
    `INSERT INTO book_chunks (book_id, chapter_index, paragraph_index, char_offset, text_content)
     VALUES (?, 0, 0, 0, ?)`,
    [bookId, text],
  );
  if (lastInsertRowId === undefined) throw new Error('Insert returned no row id');
  await db.execute('INSERT INTO book_text_fts (rowid, text_content) VALUES (?, ?)', [
    lastInsertRowId,
    text,
  ]);
  return lastInsertRowId;
}

export async function countRows(db: DatabaseAdapter, table: string): Promise<number> {
  const [row] = await db.query<{ total: number }>(`SELECT COUNT(*) AS total FROM ${table}`);
  return row?.total ?? 0;
}
