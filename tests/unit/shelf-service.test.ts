import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import { MemoryDatabase } from '@/adapters/database/web-db';
import { filterAndSortBooks } from '@/core/library-filter';
import { deleteBook, getBookById, listBooks } from '@/services/library-service';
import {
  addBookToShelf,
  createShelf,
  deleteShelf,
  listShelves,
  removeBookFromShelf,
  renameShelf,
  setBookShelves,
  ShelfExistsError,
} from '@/services/shelf-service';
import { countRows, insertBook } from '../helpers/fixtures';
import { createTestAdapters } from '../helpers/test-adapters';

const current = vi.hoisted((): { adapters: unknown } => ({ adapters: undefined }));
vi.mock('@/adapters', () => ({ getAdapters: () => current.adapters }));

let db: MemoryDatabase;

beforeEach(async () => {
  db = new MemoryDatabase();
  await db.init();
  await runMigrations(db);
  current.adapters = createTestAdapters(db);
  for (const id of ['a', 'b', 'c']) await insertBook(db, id);
});

afterEach(() => db.close());

const names = async () => (await listShelves()).map(({ name }) => name);
const shelvesOf = async (id: string) => (await getBookById(id))?.shelfIds.toSorted();

describe('shelves', () => {
  it('can be created, renamed and deleted', async () => {
    const winter = await createShelf('  Winter   reading ');
    const manga = await createShelf('Manga');
    expect(winter).toMatchObject({ name: 'Winter reading' });
    expect(await listShelves()).toEqual([winter, manga]);
    await renameShelf(winter.id, 'Autumn');
    expect(await names()).toEqual(['Autumn', 'Manga']);
    await deleteShelf(winter.id);
    // New ones go to the end, also if one in the middle is gone.
    await createShelf('Winter');
    expect(await names()).toEqual(['Manga', 'Winter']);
  });

  it('have different names', async () => {
    const { id } = await createShelf('Manga');
    await expect(createShelf('manga ')).rejects.toThrow(ShelfExistsError);
    const other = await createShelf('Novels');
    await expect(renameShelf(other.id, 'MANGA')).rejects.toThrow(ShelfExistsError);
    await renameShelf(id, 'MANGA');
    for (const empty of ['', '  ']) {
      await expect(createShelf(empty)).rejects.toThrow(TypeError);
      await expect(renameShelf(id, empty)).rejects.toThrow(TypeError);
    }
    expect(await names()).toEqual(['MANGA', 'Novels']);
  });

  it('hold any number of books, and a book is on any number of them', async () => {
    const one = await createShelf('One');
    const two = await createShelf('Two');
    await addBookToShelf('a', one.id);
    await addBookToShelf('a', one.id);
    await addBookToShelf('a', two.id);
    await addBookToShelf('b', two.id);
    expect(await shelvesOf('a')).toEqual([one.id, two.id].toSorted());
    expect(await shelvesOf('c')).toEqual([]);

    const onShelf = async (shelfId: string) =>
      filterAndSortBooks(await listBooks(), { shelfId, sort: 'title' }).map(({ id }) => id);
    expect([await onShelf(one.id), await onShelf(two.id)]).toEqual([['a'], ['a', 'b']]);

    await removeBookFromShelf('a', two.id);
    expect(await onShelf(two.id)).toEqual(['b']);
    await expect(addBookToShelf('a', 'gone')).rejects.toThrow();
  });

  it('can all be set at once', async () => {
    const [one, two, three] = [
      await createShelf('One'),
      await createShelf('Two'),
      await createShelf('Three'),
    ];
    await setBookShelves('a', [one.id, two.id]);
    const addedAt = () =>
      db.query("SELECT shelf_id, added_at FROM book_shelves WHERE book_id = 'a'");
    const before = await addedAt();
    await setBookShelves('a', [two.id, three.id]);
    expect(await shelvesOf('a')).toEqual([two.id, three.id].toSorted());
    // What stays is not added again.
    expect(await addedAt()).toContainEqual(before.find((row) => row.shelf_id === two.id));
    // Nothing changes if one of them does not exist.
    await expect(setBookShelves('a', [one.id, 'gone'])).rejects.toThrow();
    expect(await shelvesOf('a')).toEqual([two.id, three.id].toSorted());
    await setBookShelves('a', []);
    expect(await shelvesOf('a')).toEqual([]);
  });

  it('and books do not take each other along when they are deleted', async () => {
    const { id } = await createShelf('One');
    for (const book of ['a', 'b']) await addBookToShelf(book, id);
    await deleteBook('a');
    expect(await names()).toEqual(['One']);
    await deleteShelf(id);
    expect((await listBooks()).map((book) => book.id).toSorted()).toEqual(['b', 'c']);
    expect(await countRows(db, 'book_shelves')).toBe(0);
  });
});
