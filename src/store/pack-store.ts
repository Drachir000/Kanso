import { create } from 'zustand';
import type { DictPack } from '@/core/dictionary';
import type { CatalogPack } from '@/core/dictionary-catalog';
import {
  dictionaryService,
  type InstallProgress,
  type PackImportResult,
  type PackProblem,
} from '@/services/dictionary-service';
import { attempt, notify } from './attempt';

/** `received` and `total` in bytes, as far as they are known. */
export type PackActivity =
  { kind: 'importing' } | { kind: 'downloading'; received: number; total: number | null };

/** One dictionary of the catalog at a time, because compiling takes a lot of memory. */
export interface PackInstallation {
  packId: string;
  progress: InstallProgress;
}

interface PackState {
  /** Null until they are loaded. */
  packs: readonly DictPack[] | null;
  activity: PackActivity | null;
  installation: PackInstallation | null;
  /** Why the last installation did not work, until the next one. */
  installProblem: { packId: string; message: string } | null;
  /** Dictionaries that are not in the catalog of the app. Null until somebody wants to see them. */
  morePacks: readonly CatalogPack[] | null;
  isLoadingMore: boolean;
  load: () => Promise<void>;
  /** Must be called from a user gesture, because it opens the file picker. */
  importFile: () => Promise<void>;
  /** Resolves to whether the pack was added. */
  download: (address: string) => Promise<boolean>;
  /** Downloads a dictionary, and turns it into a pack. Does nothing while another one is on its way. */
  install: (packId: string) => Promise<void>;
  cancelInstallation: () => void;
  loadMore: () => Promise<void>;
  toggle: (packId: string, enabled: boolean) => Promise<void>;
  remove: (pack: DictPack) => Promise<void>;
}

const PROBLEM_TEXT: Readonly<Record<PackProblem, (filename: string) => string>> = {
  invalid: (name) => `“${name}” isn’t a dictionary that Kanso can use.`,
  'not-built': () => 'Couldn’t prepare the dictionary. Try again.',
  unreadable: (name) => `“${name}” couldn’t be read. Try again.`,
  'not-saved': () => 'Couldn’t save the dictionary. Check your free storage and try again.',
  'no-address': () => 'That isn’t a web address.',
  unreachable: () => 'Couldn’t download from there. You can also import the file from this device.',
  blocked: () => 'Couldn’t download from there. You can also import the file from this device.',
  timeout: () => 'The download took too long. Try again.',
  'no-local-access': () => 'Kanso isn’t allowed to use your local network.',
  unauthorized: () => 'You have to sign in there. Download the file yourself, and then import it.',
  forbidden: () => 'The server doesn’t allow this download.',
  moved: () => 'There is no file at that address.',
  'not-found': () => 'There is no file at that address.',
};

export function describePackImport(result: PackImportResult): string | null {
  switch (result.status) {
    case 'cancelled':
      return null;
    case 'failed':
      return PROBLEM_TEXT[result.reason](result.filename);
    case 'imported':
      return `${result.isUpdate ? 'Updated' : 'Added'} “${result.pack.name}”.`;
  }
}

/** The same for dictionaries whose address and file nobody has typed or picked. */
const INSTALL_PROBLEM_TEXT: Partial<Record<PackProblem, string>> = {
  unreachable: 'Couldn’t download the dictionary. Check your connection and try again.',
  blocked: 'This only works in the Kanso app, or if you start Kanso on this computer.',
  unauthorized: 'This dictionary isn’t available at the moment.',
  forbidden: 'This dictionary isn’t available at the moment.',
  'not-found': 'This dictionary isn’t available at the moment.',
};

/** The installed dictionaries. */
export const usePackStore = create<PackState>()((set, get) => {
  let cancel = new AbortController();
  const reload = async () => set({ packs: await dictionaryService.listPacks() });

  /** Resolves to whether a pack was added. */
  const run = async (activity: PackActivity, add: () => Promise<PackImportResult>) => {
    if (get().activity) return false;
    set({ activity });
    let isAdded = false;
    await attempt(async () => {
      const result = await add();
      isAdded = result.status === 'imported';
      const message = describePackImport(result);
      if (message !== null) notify(message);
      await reload();
    }, 'Couldn’t add the dictionary.');
    set({ activity: null });
    return isAdded;
  };

  return {
    packs: null,
    activity: null,
    installation: null,
    installProblem: null,
    morePacks: null,
    isLoadingMore: false,

    load: async () => {
      await attempt(reload, 'Couldn’t load your dictionaries.');
    },

    importFile: async () => {
      await run({ kind: 'importing' }, () => dictionaryService.importPickedPack());
    },

    download: (address) =>
      run({ kind: 'downloading', received: 0, total: null }, () =>
        dictionaryService.importPackFromUrl(address, (received, total) =>
          set({ activity: { kind: 'downloading', received, total } }),
        ),
      ),

    install: async (packId) => {
      if (get().installation) return;
      const { signal } = (cancel = new AbortController());
      const onProgress = (progress: InstallProgress) => {
        if (!signal.aborted) set({ installation: { packId, progress } });
      };
      onProgress({ phase: 'downloading', fraction: 0 });
      set({ installProblem: null });
      try {
        const result = await dictionaryService.installCatalogPack(packId, { onProgress, signal });
        if (result.status === 'imported') notify(`Added “${result.pack.name}”.`);
        if (result.status === 'failed') {
          const { reason, filename } = result;
          const message = INSTALL_PROBLEM_TEXT[reason] ?? PROBLEM_TEXT[reason](filename);
          set({ installProblem: { packId, message } });
        }
        await reload();
      } catch (error) {
        console.error('Could not install a dictionary', error);
        set({ installProblem: { packId, message: 'Couldn’t add the dictionary.' } });
      }
      set({ installation: null });
    },

    cancelInstallation: () => cancel.abort(),

    loadMore: async () => {
      if (get().isLoadingMore || get().morePacks) return;
      set({ isLoadingMore: true });
      await attempt(
        async () => set({ morePacks: await dictionaryService.fetchMoreCatalogPacks() }),
        'Couldn’t load the list. Check your connection and try again.',
      );
      set({ isLoadingMore: false });
    },

    toggle: async (packId, enabled) => {
      await attempt(async () => {
        await dictionaryService.togglePack(packId, enabled);
        await reload();
      }, 'Couldn’t save the change.');
    },

    remove: async ({ id, name }) => {
      const isDeleted = await attempt(async () => {
        await dictionaryService.deletePack(id);
        await reload();
      }, 'Couldn’t delete the dictionary.');
      if (isDeleted) notify(`Deleted “${name}”.`);
    },
  };
});
