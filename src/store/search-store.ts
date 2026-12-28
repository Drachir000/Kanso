import { create } from 'zustand';
import { normalizeQuery } from '@/core/search-text';
import { bookIndexer, type IndexingStatus } from '@/services/index-service';
import { getBookById, type LibraryBook } from '@/services/library-service';
import {
  findFirstMention,
  searchInBook,
  type BookSearch,
  type FirstMention,
} from '@/services/search-service';
import { useUiStore } from './ui-store';

/** Where in the open book somebody asks from. Nothing behind it may be given away. */
export interface AskedFrom {
  chapterIndex: number;
  chapterTitle: string;
  charOffset: number;
}

export type SearchKind = 'search' | 'first-mention';

interface SearchData {
  /** The open book. */
  book: LibraryBook | null;
  /** As typed. All tabs share it. */
  term: string;
  /** Null until a search panel was opened. */
  askedFrom: AskedFrom | null;
  /** The last results, with the term that they belong to. */
  hits: (BookSearch & { term: string }) | null;
  mentions: (FirstMention & { term: string }) | null;
  isSearching: boolean;
  hasFailed: boolean;
}

interface SearchState extends SearchData {
  indexing: IndexingStatus;
  /** Prepares searching a book. Returns a function that forgets everything about it. */
  openSearch: (book: LibraryBook) => () => void;
  /** Opens a search panel, or replaces the one that is open. */
  ask: (kind: SearchKind, question: { term?: string; from: AskedFrom | null }) => void;
  /**
   * Has to be called when a search panel appears. `from` is used if the panel was not opened with a
   * question, for example after a reload.
   */
  enter: (kind: SearchKind, from: AskedFrom | null) => void;
  setTerm: (term: string) => void;
  /** Reads the book again after it was put into a series. */
  refreshBook: () => Promise<void>;
}

const CLOSED: SearchData = {
  book: null,
  term: '',
  askedFrom: null,
  hits: null,
  mentions: null,
  isSearching: false,
  hasFailed: false,
};

/** Long enough not to search for every single letter. */
const TYPING_DELAY_MS = 250;
/** How long to wait for a book that is about to be indexed. */
const PENDING_DELAY_MS = 500;

/** Searching the open book, and looking up names in its series. */
export const useSearchStore = create<SearchState>()((set, get) => {
  /** Answers to older questions are ignored. */
  let latest = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const openKind = (): SearchKind | null => {
    const kind = useUiStore.getState().panel?.kind;
    return kind === 'search' || kind === 'first-mention' ? kind : null;
  };
  const isPending = (kind: SearchKind) => {
    const { hits, mentions } = get();
    return kind === 'search'
      ? hits?.state === 'pending'
      : mentions !== null && mentions.pendingIndexCount > 0;
  };
  const runLater = (delay: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const kind = openKind();
      if (kind) void run(kind);
    }, delay);
  };

  const run = async (kind: SearchKind): Promise<void> => {
    clearTimeout(timer);
    const request = (latest += 1);
    const { book, askedFrom } = get();
    const term = normalizeQuery(get().term);
    if (!book || term === '') {
      set({ hits: null, mentions: null, isSearching: false, hasFailed: false });
      return;
    }
    set({ isSearching: true });
    try {
      if (kind === 'search') {
        const hits = await searchInBook(book.id, term);
        if (request === latest) set({ hits: { ...hits, term } });
      } else if (askedFrom) {
        const { chapterIndex, charOffset } = askedFrom;
        const cursor = { chapterIndex, charOffset };
        const mentions = await findFirstMention({ bookId: book.id, term, cursor });
        if (request === latest) set({ mentions: { ...mentions, term } });
      }
      if (request !== latest) return;
      set({ isSearching: false, hasFailed: false });
      // The indexer may have finished before the answer was here, and will not say so again.
      if (isPending(kind) && bookIndexer.status.state === 'idle') runLater(PENDING_DELAY_MS);
    } catch (error) {
      if (request !== latest) return;
      console.error('Could not search', error);
      set({ isSearching: false, hasFailed: true });
    }
  };

  return {
    ...CLOSED,
    indexing: bookIndexer.status,

    openSearch: (book) => {
      set({ ...CLOSED, book, indexing: bookIndexer.status });
      const stopWatching = bookIndexer.onChange((indexing) => {
        const before = get().indexing;
        set({ indexing });
        const isNext =
          before.state === 'indexing' &&
          (indexing.state === 'idle' || indexing.bookId !== before.bookId);
        const kind = openKind();
        if (isNext && kind && isPending(kind)) void run(kind);
      });
      return () => {
        stopWatching();
        if (get().book?.id !== book.id) return;
        clearTimeout(timer);
        latest += 1;
        set(CLOSED);
      };
    },

    ask: (kind, { term, from }) => {
      set({ askedFrom: from, hits: null, mentions: null, ...(term !== undefined && { term }) });
      useUiStore.getState().replacePanel({ kind });
    },

    enter: (kind, from) => {
      const { book, askedFrom } = get();
      if (book?.format === 'epub') bookIndexer.start({ first: [book.id] });
      if (!askedFrom) set({ askedFrom: from });
      void run(kind);
    },

    setTerm: (term) => {
      set({ term });
      runLater(TYPING_DELAY_MS);
    },

    refreshBook: async () => {
      const id = get().book?.id;
      const book = id === undefined ? null : await getBookById(id);
      if (book && get().book?.id === id) set({ book });
    },
  };
});
