import { create } from 'zustand';
import type { DictPack } from '@/core/dictionary';
import {
  dictionaryService,
  type PackImportResult,
  type PackProblem,
} from '@/services/dictionary-service';
import { attempt, notify } from './attempt';

/** `received` and `total` in bytes, as far as they are known. */
export type PackActivity =
  { kind: 'importing' } | { kind: 'downloading'; received: number; total: number | null };

interface PackState {
  /** Null until they are loaded. */
  packs: readonly DictPack[] | null;
  activity: PackActivity | null;
  load: () => Promise<void>;
  /** Must be called from a user gesture, because it opens the file picker. */
  importFile: () => Promise<void>;
  /** Resolves to whether the pack was added. */
  download: (address: string) => Promise<boolean>;
  toggle: (packId: string, enabled: boolean) => Promise<void>;
  remove: (pack: DictPack) => Promise<void>;
}

const PROBLEM_TEXT: Readonly<Record<PackProblem, (filename: string) => string>> = {
  invalid: (name) => `“${name}” isn’t a dictionary that Kanso can use.`,
  unreadable: (name) => `“${name}” couldn’t be read. Try again.`,
  'not-saved': () => 'Couldn’t save the dictionary. Check your free storage and try again.',
  'no-address': () => 'That isn’t a web address.',
  unreachable: () => 'Couldn’t download from there. You can also import the file from this device.',
  blocked: () => 'Couldn’t download from there. You can also import the file from this device.',
  timeout: () => 'The download took too long. Try again.',
  'no-local-access': () => 'Kanso isn’t allowed to use your local network.',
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

/** The installed dictionaries. */
export const usePackStore = create<PackState>()((set, get) => {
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
