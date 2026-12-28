import {
  addBooksToSeries,
  assignBookToNamedSeries,
  assignBookToSeries,
  deleteEmptySeries,
  mergeSeries,
  renameSeries,
  reorderSeriesBooks,
} from '@/services/series-service';
import {
  addBookToShelf,
  createShelf,
  deleteShelf,
  removeBookFromShelf,
  renameShelf,
  ShelfExistsError,
} from '@/services/shelf-service';
import { attempt, notify } from './attempt';
import { useLibraryStore } from './library-store';

/*
 * What the reader does to bring order into the library. The database always changes first, then
 * everything on the screen is read again. Unless noted
 * otherwise, all of them resolve to whether it worked.
 */

async function change(action: () => Promise<unknown>, failure: string): Promise<boolean> {
  const isDone = await attempt(action, failure);
  // Also after a failure, because what is on the screen may be outdated.
  await useLibraryStore.getState().refresh();
  return isDone;
}

const SERIES_FAILURE = 'Couldn’t change the series. Try again.';
const SHELF_FAILURE = 'Couldn’t change the shelf. Try again.';

export const series = {
  rename: (id: string, name: string) => change(() => renameSeries(id, name), SERIES_FAILURE),
  merge: (sourceId: string, targetId: string) =>
    change(() => mergeSeries(sourceId, targetId), 'Couldn’t merge the series. Try again.'),
  reorder: (id: string, bookIds: readonly string[]) =>
    change(() => reorderSeriesBooks(id, bookIds), SERIES_FAILURE),
  addBooks: (id: string, bookIds: readonly string[]) =>
    change(() => addBooksToSeries(id, bookIds), SERIES_FAILURE),
  /** Creates the series if there is none of that name. */
  assign: (bookId: string, name: string, index: number | null) =>
    change(() => assignBookToNamedSeries(bookId, name, index), SERIES_FAILURE),
  setNumber: (bookId: string, seriesId: string, index: number | null) =>
    change(() => assignBookToSeries(bookId, seriesId, index), SERIES_FAILURE),
  removeBook: (bookId: string) => change(() => assignBookToSeries(bookId, null), SERIES_FAILURE),
  /** Only for one without volumes. */
  remove: (id: string) => change(() => deleteEmptySeries(id), SERIES_FAILURE),
} as const;

/** A name that is taken is no failure, but something to tell the reader. */
async function named<T>(action: () => Promise<T>, wanted: string): Promise<T | null> {
  try {
    const result = await action();
    await useLibraryStore.getState().refresh();
    return result;
  } catch (error) {
    if (error instanceof ShelfExistsError) {
      notify(`There is already a shelf called “${wanted.trim()}”.`);
    } else {
      console.error(SHELF_FAILURE, error);
      notify(SHELF_FAILURE);
    }
    return null;
  }
}

export const shelves = {
  /** Resolves to null if there is no new shelf. */
  create: (name: string) => named(() => createShelf(name), name),
  rename: async (id: string, name: string) =>
    (await named(() => renameShelf(id, name).then(() => true), name)) !== null,
  remove: (id: string) => change(() => deleteShelf(id), SHELF_FAILURE),
  addBooks: (id: string, bookIds: readonly string[]) =>
    change(async () => {
      for (const bookId of bookIds) await addBookToShelf(bookId, id);
    }, SHELF_FAILURE),
  removeBook: (id: string, bookId: string) =>
    change(() => removeBookFromShelf(bookId, id), SHELF_FAILURE),
} as const;
