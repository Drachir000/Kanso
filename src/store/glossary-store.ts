import { create } from 'zustand';
import type { LibraryBook } from '@/services/library-service';
import {
  createSeriesAndPin,
  deleteGlossaryEntry,
  insertGlossaryEntry,
  listGlossary,
  pinToGlossary,
  updateGlossaryEntry,
  type GlossaryCard,
  type NewGlossaryEntry,
} from '@/services/glossary-service';
import { createQueue } from '@/core/queue';
import { normalizeQuery } from '@/core/search-text';
import { attempt, notify } from './attempt';
import { useSearchStore } from './search-store';

interface GlossaryState {
  /** The series that the cards belong to. */
  seriesId: string | null;
  /** In alphabetical order. Null until they are loaded. */
  cards: readonly GlossaryCard[] | null;
  /** Shows the glossary of a series. */
  load: (seriesId: string) => Promise<void>;
  /**
   * Adds an entry to the glossary of the series that a book belongs to. If there is none, creates
   * one called `seriesName`. Resolves to whether it worked.
   */
  pin: (book: LibraryBook, entry: NewGlossaryEntry, seriesName: string) => Promise<boolean>;
  /** An entry always needs a term, so an empty one is ignored. */
  change: (
    id: string,
    changes: Partial<Pick<GlossaryCard, 'term' | 'definition'>>,
  ) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

/** The glossary of a series. The database always changes first. */
export const useGlossaryStore = create<GlossaryState>()((set, get) => {
  const inOrder = createQueue();
  const findCard = (id: string) => get().cards?.find((card) => card.id === id);
  const reload = async (seriesId: string) => {
    const cards = await listGlossary(seriesId);
    if (get().seriesId === seriesId) set({ cards });
  };

  return {
    seriesId: null,
    cards: null,

    load: async (seriesId) => {
      if (get().seriesId !== seriesId) set({ seriesId, cards: null });
      await attempt(() => reload(seriesId), 'Couldn’t load the glossary.');
    },

    pin: async (book, entry, seriesName) => {
      const isPinned = await attempt(async () => {
        if (book.seriesId !== null) {
          await pinToGlossary({ ...entry, seriesId: book.seriesId });
          return;
        }
        await createSeriesAndPin({ bookId: book.id, seriesName, entry });
        await useSearchStore.getState().refreshBook();
      }, 'Couldn’t save the glossary entry.');
      if (isPinned) notify(`Pinned “${entry.term.trim()}”.`);
      return isPinned;
    },

    change: (id, changes) =>
      inOrder(async () => {
        const card = findCard(id);
        if (!card) return;
        const term = normalizeQuery(changes.term ?? card.term) || card.term;
        const definition = (changes.definition ?? card.definition).trim();
        if (term === card.term && definition === card.definition) return;
        await attempt(async () => {
          await updateGlossaryEntry(id, { term, definition });
          await reload(card.seriesId);
        }, 'Couldn’t save the change.');
      }),

    remove: (id) =>
      inOrder(async () => {
        const card = findCard(id);
        if (!card) return;
        const isDeleted = await attempt(async () => {
          await deleteGlossaryEntry(id);
          await reload(card.seriesId);
        }, 'Couldn’t delete the glossary entry.');
        if (!isDeleted) return;
        notify('Glossary entry deleted.', {
          label: 'Undo',
          run: () =>
            void attempt(async () => {
              await insertGlossaryEntry(card);
              await reload(card.seriesId);
            }, 'Couldn’t bring the entry back.'),
        });
      }),
  };
});
