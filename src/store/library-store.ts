import { create } from 'zustand';
import type { LibraryFilters } from '@/core/library-filter';
import { DEFAULT_APP_SETTINGS, type AppSettings, type LibraryView, type Shelf } from '@/core/types';
import { bookIndexer } from '@/services/index-service';
import { markBook } from '@/services/jellyfin-service';
import {
  autoGroupUngroupedBooks,
  deleteBook,
  importBookFiles,
  listBooks,
  pickBookFiles,
  type BookFile,
  type ImportResult,
  type LibraryBook,
} from '@/services/library-service';
import { listSeries, type SeriesSummary } from '@/services/series-service';
import { saveSetting } from '@/services/settings-service';
import { listShelves } from '@/services/shelf-service';
import { attempt, notify } from './attempt';
import { describeImport } from './import-message';
import { useSettingsStore } from './settings-store';
import { useUiStore } from './ui-store';

interface LibraryState {
  /** Newest first. Null until loaded for the first time. */
  books: LibraryBook[] | null;
  series: readonly SeriesSummary[];
  shelves: readonly Shelf[];
  view: LibraryView;
  filters: LibraryFilters;
  /** What the reader looks for in titles and names of authors. Not saved. */
  query: string;
  /** Something that takes a while, in words. */
  activity: string | null;
  hydrate: (settings: AppSettings) => void;
  refresh: () => Promise<void>;
  /** Must be called from a user gesture, because it opens the file picker. */
  importBooks: () => Promise<void>;
  /** Adds files that are already known, and tells what happened. */
  addFiles: (files: readonly BookFile[]) => Promise<void>;
  /** Opens a file as a book. Adds it to the library if it is not there yet. */
  openFile: (file: BookFile) => Promise<void>;
  removeBook: (book: LibraryBook) => Promise<void>;
  /** The position in the book stays. */
  markBook: (book: LibraryBook, isRead: boolean) => Promise<void>;
  /** Shows books that were added by somebody else, and makes them searchable. */
  welcomeBooks: () => Promise<void>;
  /** Looks for the series of books that were added before Kanso could do that. */
  findSeries: () => Promise<void>;
  setView: (view: LibraryView) => Promise<void>;
  setFilters: (changes: Partial<LibraryFilters>) => Promise<void>;
  setQuery: (query: string) => void;
}

export const useLibraryStore = create<LibraryState>()((set, get) => {
  /** Only one at a time, since each of them is something the reader has asked for and waits for. */
  const during = async (activity: string, action: () => Promise<void>): Promise<void> => {
    if (get().activity !== null) return;
    set({ activity });
    try {
      await action();
    } finally {
      set({ activity: null });
    }
  };

  const add = async (files: readonly BookFile[]): Promise<ImportResult[]> => {
    const results = await importBookFiles(files);
    await get().welcomeBooks();
    return results;
  };

  return {
    books: null,
    series: [],
    shelves: [],
    view: DEFAULT_APP_SETTINGS.libraryView,
    filters: DEFAULT_APP_SETTINGS.libraryFilters,
    query: '',
    activity: null,

    hydrate: ({ libraryView, libraryFilters }) =>
      set({ view: libraryView, filters: libraryFilters }),

    refresh: async () => {
      try {
        const books = await listBooks();
        const [series, shelves] = [await listSeries(books), await listShelves()];
        set({ books, series, shelves });
      } catch (error) {
        console.error('Could not load the library', error);
        notify('Couldn’t load your library. Try reopening Kanso.');
      }
    },

    importBooks: async () => {
      if (get().activity !== null) return;
      try {
        const files = await pickBookFiles();
        if (files.length > 0) await get().addFiles(files);
      } catch (error) {
        console.error('Could not read the picked files', error);
        notify('Couldn’t read the selected files. Try again.');
      }
    },

    addFiles: (files) =>
      during('Adding books…', async () => {
        notify(describeImport(await add(files)));
      }),

    openFile: (file) =>
      during(`Opening “${file.name}”…`, async () => {
        const [result] = await add([file]);
        if (!result) return;
        if (result.status === 'failed') notify(describeImport([result]));
        else useUiStore.getState().openBookAt(result.book.id, null);
      }),

    removeBook: async (book) => {
      const isRemoved = await attempt(async () => {
        await deleteBook(book.id);
        await useSettingsStore.getState().setComicMode(book.id, null);
      }, `Couldn’t remove “${book.title}”. Try again.`);
      if (isRemoved) notify(`Removed “${book.title}”.`);
      await get().refresh();
    },

    markBook: async ({ id, title }, isRead) => {
      const isMarked = await attempt(
        () => markBook(id, isRead),
        `Couldn’t change “${title}”. Try again.`,
      );
      if (isMarked) notify(`Marked “${title}” as ${isRead ? 'read' : 'unread'}.`);
      await get().refresh();
    },

    welcomeBooks: async () => {
      await get().refresh();
      // Only now, so that nobody has to wait for it.
      bookIndexer.start();
    },

    findSeries: () =>
      during('Looking for series…', async () => {
        await attempt(async () => {
          const count = await autoGroupUngroupedBooks((done, total) =>
            set({ activity: `Looking for series… ${done + 1} of ${total}` }),
          );
          const books = count === 1 ? 'one book' : `${count} books`;
          notify(count === 0 ? 'Found no other series.' : `Found the series of ${books}.`);
        }, 'Couldn’t look for series. Try again.');
        await get().refresh();
      }),

    setView: async (view) => {
      set({ view });
      try {
        await saveSetting('libraryView', view);
      } catch (error) {
        // The view still changes for now, which is all the user asked for at this moment.
        console.error('Could not save the library view', error);
      }
    },

    setFilters: async (changes) => {
      const filters = { ...get().filters, ...changes };
      set({ filters });
      try {
        await saveSetting('libraryFilters', filters);
      } catch (error) {
        console.error('Could not save the filters', error);
      }
    },

    setQuery: (query) => set({ query }),
  };
});
