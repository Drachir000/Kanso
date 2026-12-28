import { create } from 'zustand';
import type { WatchedFolder } from '@/core/types';
import {
  addWatchedFolder,
  forgetPickedFolder,
  getFolderAccess,
  listFolder,
  listLocations,
  listWatchedFolders,
  pickFolder,
  removeWatchedFolder,
  requestAllFilesAccess,
  scanAllWatchedFolders,
  scanWatchedFolder,
  type DirectoryEntry,
  type FolderAccess,
  type ScanResult,
  type StorageRoot,
} from '@/services/folder-service';
import { bookIndexer } from '@/services/index-service';
import { findFileProblem, toBookFile } from '@/services/library-service';
import { attempt, notify } from './attempt';
import { describeScan } from './import-message';
import { useLibraryStore } from './library-store';
import { useUiStore, type Crumb } from './ui-store';

/** The open folder. */
interface Listing {
  path: string;
  /** Null while it is loaded, or if that failed. */
  entries: readonly DirectoryEntry[] | null;
  problem: 'missing' | 'no-access' | 'unknown' | null;
}

interface ExplorerState {
  /** Null until it is known. */
  access: FolderAccess | null;
  locations: readonly (StorageRoot & { isPicked?: boolean })[];
  watched: readonly WatchedFolder[];
  listing: Listing | null;
  /** Paths of the files that are selected in the open folder. */
  selection: ReadonlySet<string>;
  isScanning: boolean;
  /** Reads where browsing can start. */
  load: () => Promise<void>;
  openFolder: (path: string) => Promise<void>;
  /** Must be called from a user gesture. Goes on to the folder if one is chosen. */
  pickFolder: () => Promise<void>;
  /** Leads to the settings of Android and resolves after that. */
  askForAllFiles: () => Promise<void>;
  forgetFolder: (folder: Crumb) => Promise<void>;
  toggle: (path: string) => void;
  clearSelection: () => void;
  openEntry: (entry: DirectoryEntry) => Promise<void>;
  addSelected: () => Promise<void>;
  /** Watching a folder starts with looking for books in it. */
  setWatched: (folder: Crumb, isWatched: boolean) => Promise<void>;
  scanFolder: (id: string) => Promise<void>;
  /** After the start, and when the reader comes back. Only says something if there are new books. */
  scanQuietly: () => Promise<void>;
}

/** Somebody who changes between two apps a lot should not start a scan every time. */
const MIN_PAUSE_MS = 60_000;
const NOTHING: ReadonlySet<string> = new Set();

const isReading = () => useUiStore.getState().route.page === 'reader';

/** The folders of the device. */
export const useExplorerStore = create<ExplorerState>()((set, get) => {
  let lastQuietScan = -Infinity;

  const scan = async (run: () => Promise<ScanResult>): Promise<ScanResult | null> => {
    if (get().isScanning) return null;
    set({ isScanning: true });
    try {
      const result = await run();
      set({ watched: await listWatchedFolders() });
      if (result.results.length > 0) {
        await useLibraryStore.getState().refresh();
        bookIndexer.start();
      }
      return result;
    } finally {
      set({ isScanning: false });
    }
  };
  const scanAndTell = (id: string) =>
    attempt(async () => {
      const result = await scan(() => scanWatchedFolder(id, { shouldStop: isReading }));
      if (result && !isReading()) notify(describeScan(result));
    }, 'Couldn’t look for new books. Try again.');

  return {
    access: null,
    locations: [],
    watched: [],
    listing: null,
    selection: NOTHING,
    isScanning: false,

    load: async () => {
      await attempt(async () => {
        const [access, locations, watched] = await Promise.all([
          getFolderAccess(),
          listLocations(),
          listWatchedFolders(),
        ]);
        set({ access, locations, watched });
      }, 'Couldn’t look up your folders. Try again.');
    },

    openFolder: async (path) => {
      const isSame = get().listing?.path === path;
      if (!isSame) set({ listing: { path, entries: null, problem: null }, selection: NOTHING });
      let listing: Listing;
      try {
        listing = { path, entries: await listFolder(path), problem: null };
      } catch (error) {
        console.info(`Could not open ${path}`, error);
        listing = { path, entries: null, problem: findFileProblem(error) ?? 'unknown' };
      }
      if (get().listing?.path === path) set({ listing });
    },

    pickFolder: async () => {
      await attempt(async () => {
        const folder = await pickFolder();
        if (!folder) return;
        await get().load();
        useUiStore.getState().openPage({ page: 'explorer', trail: [folder] });
      }, 'Couldn’t open the folder. Try again.');
    },

    askForAllFiles: async () => {
      await attempt(async () => {
        const isGranted = await requestAllFilesAccess();
        await get().load();
        if (!isGranted) notify('Access was not granted. You can pick a single folder instead.');
      }, 'Couldn’t open the settings. Try again.');
    },

    forgetFolder: async ({ label, path }) => {
      const isDone = await attempt(
        () => forgetPickedFolder(path),
        'Couldn’t remove the folder. Try again.',
      );
      await get().load();
      if (isDone) notify(`Kanso no longer has access to “${label}”.`);
    },

    toggle: (path) => {
      const selection = new Set(get().selection);
      if (!selection.delete(path)) selection.add(path);
      set({ selection });
    },

    clearSelection: () => set({ selection: NOTHING }),

    openEntry: async ({ name, path }) => {
      await useLibraryStore.getState().openFile(toBookFile({ name, path }));
    },

    addSelected: async () => {
      const { listing, selection } = get();
      const files = listing?.entries?.filter(({ path }) => selection.has(path)) ?? [];
      set({ selection: NOTHING });
      await useLibraryStore.getState().addFiles(files.map(toBookFile));
    },

    setWatched: async ({ label, path }, isWatched) => {
      const find = () => get().watched.find((folder) => folder.path === path);
      const known = find();
      if ((known !== undefined) === isWatched) return;
      await attempt(async () => {
        if (known) await removeWatchedFolder(known.id);
        else await addWatchedFolder(path, label);
        set({ watched: await listWatchedFolders() });
      }, 'Couldn’t save this. Try again.');
      const added = isWatched ? find() : undefined;
      if (added) await scanAndTell(added.id);
    },

    scanFolder: async (id) => {
      await scanAndTell(id);
    },

    scanQuietly: async () => {
      if (isReading() || Date.now() - lastQuietScan < MIN_PAUSE_MS) return;
      lastQuietScan = Date.now();
      try {
        const result = await scan(() => scanAllWatchedFolders({ shouldStop: isReading }));
        const isNews = result?.results.some(
          ({ status }) => status === 'imported' || status === 'reconnected',
        );
        if (result && isNews && !isReading()) {
          notify(describeScan({ ...result, unavailable: [], isCapped: false }));
        }
      } catch (error) {
        // Nobody asked for it, so nobody has to know. The explorer shows what is wrong.
        console.error('Could not scan the watched folders', error);
      }
    },
  };
});
