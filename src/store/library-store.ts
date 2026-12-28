import { create } from 'zustand';
import { DEFAULT_APP_SETTINGS, type AppSettings, type LibraryView } from '@/core/types';
import {
  deleteBook,
  importBookFiles,
  listBooks,
  pickBookFiles,
  type LibraryBook,
} from '@/services/library-service';
import { bookIndexer } from '@/services/index-service';
import { saveSetting } from '@/services/settings-service';
import { describeImport } from './import-message';
import { useSettingsStore } from './settings-store';
import { useUiStore } from './ui-store';

interface LibraryState {
  /** Newest first. Null until loaded for the first time. */
  books: LibraryBook[] | null;
  view: LibraryView;
  isImporting: boolean;
  hydrate: (settings: AppSettings) => void;
  refresh: () => Promise<void>;
  /** Must be called from a user gesture, because it opens the file picker. */
  importBooks: () => Promise<void>;
  removeBook: (book: LibraryBook) => Promise<void>;
  setView: (view: LibraryView) => Promise<void>;
}

const notify = (message: string) => useUiStore.getState().showToast(message);

export const useLibraryStore = create<LibraryState>()((set, get) => ({
  books: null,
  view: DEFAULT_APP_SETTINGS.libraryView,
  isImporting: false,

  hydrate: ({ libraryView }) => set({ view: libraryView }),

  refresh: async () => {
    try {
      set({ books: await listBooks() });
    } catch (error) {
      console.error('Could not load the library', error);
      notify('Couldn’t load your library. Try reopening Kanso.');
    }
  },

  importBooks: async () => {
    if (get().isImporting) return;
    try {
      const files = await pickBookFiles();
      if (files.length === 0) return;
      set({ isImporting: true });
      const results = await importBookFiles(files);
      await get().refresh();
      notify(describeImport(results));
      // Only now, so that nobody has to wait for it.
      bookIndexer.start();
    } catch (error) {
      console.error('Could not read the picked files', error);
      notify('Couldn’t read the selected files. Try again.');
    } finally {
      set({ isImporting: false });
    }
  },

  removeBook: async (book) => {
    try {
      await deleteBook(book.id);
      await useSettingsStore.getState().setComicMode(book.id, null);
      notify(`Removed “${book.title}”.`);
    } catch (error) {
      console.error('Could not remove the book', error);
      notify(`Couldn’t remove “${book.title}”. Try again.`);
    }
    await get().refresh();
  },

  setView: async (view) => {
    set({ view });
    try {
      await saveSetting('libraryView', view);
    } catch (error) {
      // The view still changes for now, which is all the user asked for at this moment.
      console.error('Could not save the library view', error);
    }
  },
}));
