import { create } from 'zustand';
import { createQueue } from '@/core/queue';
import type { SavedVocab } from '@/core/types';
import { ExportUnavailableError } from '@/services/annotation-service';
import {
  deleteSavedVocab,
  exportVocab,
  listSavedVocab,
  restoreSavedVocab,
  saveWord,
  type NewVocab,
  type VocabFormat,
} from '@/services/vocab-service';
import { attempt, notify } from './attempt';

interface VocabState {
  /** The latest one first. Null until they are loaded. */
  items: readonly SavedVocab[] | null;
  load: () => Promise<void>;
  save: (word: NewVocab) => Promise<void>;
  /** Offers to bring the word back. */
  remove: (id: string) => Promise<void>;
  exportAll: (format: VocabFormat) => Promise<void>;
}

/** Saved words. The database always changes first. */
export const useVocabStore = create<VocabState>()((set, get) => {
  const inOrder = createQueue();
  const reload = async () => set({ items: await listSavedVocab() });

  return {
    items: null,

    load: async () => {
      await attempt(reload, 'Couldn’t load your saved words.');
    },

    save: (word) =>
      inOrder(async () => {
        await attempt(async () => {
          await saveWord(word);
          await reload();
        }, 'Couldn’t save the word.');
      }),

    remove: (id) =>
      inOrder(async () => {
        const item = get().items?.find((candidate) => candidate.id === id);
        if (!item) return;
        const isDeleted = await attempt(async () => {
          await deleteSavedVocab(id);
          await reload();
        }, 'Couldn’t delete the word.');
        if (!isDeleted) return;
        notify(`Deleted “${item.word}”.`, {
          label: 'Undo',
          run: () =>
            void attempt(async () => {
              await restoreSavedVocab(item);
              await reload();
            }, 'Couldn’t bring the word back.'),
        });
      }),

    exportAll: async (format) => {
      try {
        notify(`Saved as ${await exportVocab(format)}`);
      } catch (error) {
        console.error('Could not export the vocabulary', error);
        const isTooOld = error instanceof ExportUnavailableError;
        notify(isTooOld ? 'Saving files requires Android 11.' : 'Couldn’t save the file.');
      }
    },
  };
});

/** Whether a word is saved with exactly this reading and meaning, from the same sentence. */
export const findSaved = (
  items: readonly SavedVocab[] | null,
  { word, reading = '', meaning, contextSentence = '', bookId = null }: NewVocab,
): SavedVocab | undefined =>
  items?.find(
    (item) =>
      item.word === word &&
      item.reading === reading &&
      item.meaning === meaning &&
      item.contextSentence === contextSentence &&
      item.bookId === bookId,
  );
