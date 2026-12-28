import { getAdapters } from '@/adapters';
import { normalizeText } from '@/core/chapter-text';
import type { Shelf } from '@/core/types';

/** The names of shelves are unique, no matter how they are capitalized. */
export class ShelfExistsError extends Error {
  override readonly name = 'ShelfExistsError';
}

interface ShelfRow {
  id: string;
  name: string;
  sort_order: number;
  created_at: number;
}

/** In the order in which they were created. */
export async function listShelves(): Promise<Shelf[]> {
  const rows = await getAdapters().database.query<ShelfRow>(
    'SELECT * FROM shelves ORDER BY sort_order, created_at',
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
  }));
}

export async function createShelf(name: string): Promise<Shelf> {
  const { database } = getAdapters();
  const cleaned = cleanName(name);
  return database.transaction(async () => {
    const others = await listShelves();
    checkName(cleaned, others);
    const shelf: Shelf = {
      id: crypto.randomUUID(),
      name: cleaned,
      sortOrder: Math.max(0, ...others.map(({ sortOrder }) => sortOrder)) + 1,
      createdAt: Date.now(),
    };
    await database.execute(
      'INSERT INTO shelves (id, name, sort_order, created_at) VALUES (?, ?, ?, ?)',
      [shelf.id, shelf.name, shelf.sortOrder, shelf.createdAt],
    );
    return shelf;
  });
}

export async function renameShelf(id: string, name: string): Promise<void> {
  const { database } = getAdapters();
  const cleaned = cleanName(name);
  await database.transaction(async () => {
    checkName(
      cleaned,
      (await listShelves()).filter((shelf) => shelf.id !== id),
    );
    await database.execute('UPDATE shelves SET name = ? WHERE id = ?', [cleaned, id]);
  });
}

/** The books on it stay in the library. */
export async function deleteShelf(id: string): Promise<void> {
  await getAdapters().database.execute('DELETE FROM shelves WHERE id = ?', [id]);
}

export async function addBookToShelf(bookId: string, shelfId: string): Promise<void> {
  await getAdapters().database.execute(
    `INSERT INTO book_shelves (book_id, shelf_id, added_at) VALUES (?, ?, ?)
     ON CONFLICT (book_id, shelf_id) DO NOTHING`,
    [bookId, shelfId, Date.now()],
  );
}

export async function removeBookFromShelf(bookId: string, shelfId: string): Promise<void> {
  await getAdapters().database.execute(
    'DELETE FROM book_shelves WHERE book_id = ? AND shelf_id = ?',
    [bookId, shelfId],
  );
}

/** Puts a book on exactly these shelves. */
export async function setBookShelves(bookId: string, shelfIds: readonly string[]): Promise<void> {
  const { database } = getAdapters();
  await database.transaction(async () => {
    const before = await database.query<{ shelf_id: string }>(
      'SELECT shelf_id FROM book_shelves WHERE book_id = ?',
      [bookId],
    );
    for (const { shelf_id } of before) {
      if (!shelfIds.includes(shelf_id)) await removeBookFromShelf(bookId, shelf_id);
    }
    for (const shelfId of shelfIds) await addBookToShelf(bookId, shelfId);
  });
}

function cleanName(name: string): string {
  const cleaned = normalizeText(name);
  if (cleaned === '') throw new TypeError('A shelf needs a name');
  return cleaned;
}

function checkName(name: string, others: readonly Shelf[]): void {
  const taken = others.some((shelf) => shelf.name.toLowerCase() === name.toLowerCase());
  if (taken) throw new ShelfExistsError(`There is already a shelf called ${name}`);
}
