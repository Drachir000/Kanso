import { create } from 'zustand';
import type { SentenceContext } from '@/core/japanese-text';
import { normalizeQuery } from '@/core/search-text';
import type { LibraryBook } from '@/services/library-service';
import {
  dictionaryService,
  type DictionaryGap,
  type LookupEntry,
  type LookupResult,
} from '@/services/dictionary-service';
import type { NewVocab } from '@/services/vocab-service';
import { useUiStore } from './ui-store';

type LookupBook = Pick<LibraryBook, 'id' | 'title' | 'language'>;

interface DictionaryState {
  /** The open book. */
  book: LookupBook | null;
  /** As typed, or as selected in the book. */
  term: string;
  /** The sentence that the reader came from. */
  context: SentenceContext | null;
  /** The last answer, with the term that it belongs to. */
  answer: {
    term: string;
    result: LookupResult;
    /** Whether there is no dictionary for the language of the term. */
    gap: DictionaryGap | null;
  } | null;
  isSearching: boolean;
  hasFailed: boolean;
  /** Prepares looking up words in a book. Returns a function that frees all memory. */
  openDictionary: (book: LookupBook) => () => void;
  /** Opens the sheet with a word from the book. */
  ask: (term: string, context: SentenceContext | null) => void;
  /** Has to be called when the sheet appears, and whenever the dictionaries have changed. */
  enter: () => void;
  setTerm: (term: string) => void;
}

/** Long enough not to look up every single letter. */
const TYPING_DELAY_MS = 200;

/** Looking up words of the open book. */
export const useDictionaryStore = create<DictionaryState>()((set, get) => {
  /** Answers to older questions are ignored. */
  let latest = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const run = async (): Promise<void> => {
    clearTimeout(timer);
    const question = (latest += 1);
    const { book, context } = get();
    const term = normalizeQuery(get().term);
    if (term === '') {
      set({ answer: null, isSearching: false, hasFailed: false });
      return;
    }
    set({ isSearching: true });
    try {
      const place = findInContext(term, context);
      const query = { text: term, languageHint: book?.language ?? '', ...place };
      const [result, gap] = await Promise.all([
        dictionaryService.lookupWord(query),
        dictionaryService.findGap(query),
      ]);
      if (question === latest) {
        set({ answer: { term, result, gap }, isSearching: false, hasFailed: false });
      }
    } catch (error) {
      if (question !== latest) return;
      console.error('Could not look up a word', error);
      set({ answer: null, isSearching: false, hasFailed: true });
    }
  };

  return {
    book: null,
    term: '',
    context: null,
    answer: null,
    isSearching: false,
    hasFailed: false,

    openDictionary: (book) => {
      // The reader may come back from the settings, where they have just added a dictionary.
      const isSame = get().book?.id === book.id;
      set({ book, answer: null, hasFailed: false, ...(!isSame && { term: '', context: null }) });
      return () => {
        if (get().book?.id !== book.id) return;
        clearTimeout(timer);
        latest += 1;
        set({ answer: null, isSearching: false });
        dictionaryService
          .release()
          .catch((error: unknown) => console.error('Could not close the dictionaries', error));
      };
    },

    ask: (term, context) => {
      set({ term, context, answer: null, hasFailed: false });
      useUiStore.getState().replacePanel({ kind: 'dictionary' });
    },

    enter: () => void run(),

    setTerm: (term) => {
      set({ term });
      clearTimeout(timer);
      timer = setTimeout(() => void run(), TYPING_DELAY_MS);
    },
  };
});

/** Where a term is in its sentence. Null for anything else that the reader types. */
export function findInContext(
  term: string,
  context: SentenceContext | null,
): SentenceContext | null {
  if (!context) return null;
  const { sentence, offsetInSentence } = context;
  const near = sentence.indexOf(term, offsetInSentence);
  const at = near >= 0 ? near : sentence.indexOf(term);
  return at < 0 ? null : { sentence, offsetInSentence: at, endInSentence: at + term.length };
}

/** An entry as it is saved: with its first meaning, and the sentence that the word comes from. */
export function toVocab(
  entry: LookupEntry,
  { answer, context, book }: Pick<DictionaryState, 'answer' | 'context' | 'book'>,
): NewVocab {
  const isFromBook = answer !== null && findInContext(answer.term, context) !== null;
  return {
    word: entry.headword,
    reading: entry.reading,
    baseForm: entry.headword,
    meaning: entry.glosses[0] ?? '',
    contextSentence: isFromBook ? (context?.sentence.trim() ?? '') : '',
    bookId: book?.id ?? null,
    bookTitle: book?.title ?? '',
  };
}
