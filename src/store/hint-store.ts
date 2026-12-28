import { create } from 'zustand';
import { splitReading, type ReadingPart, type SentenceContext } from '@/core/japanese-text';
import type { Passage } from '@/core/navigation-history';
import type { FoliateWrapper, KanjiTap, TextPlace } from '@/engines/epub/foliate-wrapper';
import type { TappedWord, TextContext } from '@/engines/epub/text-context';
import { japaneseService } from '@/services/japanese-service';
import { notify } from './attempt';
import { closeFloatingPanel, useUiStore } from './ui-store';

/** What the open book has to be able to do. */
type HintedBook = Pick<FoliateWrapper, 'setKanjiTapMode' | 'followPassage' | 'unfollowPassage'>;

type HintContent =
  /** The very first one has to wait for the dictionary. */
  | { state: 'loading' }
  /** The word is not in the dictionary. */
  | { state: 'unknown' }
  | { state: 'found'; parts: ReadingPart[] };

/** How a word is read, next to that word. */
export type ShownHint = HintContent & {
  place: TextPlace;
  /** The word in its sentence, to look it up. */
  word: SentenceContext;
};

interface HintData {
  /** Whether a tap on a kanji shows how it is read. Off whenever a book is opened. */
  isTapMode: boolean;
  shown: ShownHint | null;
}

interface HintState extends HintData {
  /** Connects the open book. Returns a function that ends this, and frees the dictionary. */
  openHints: (book: HintedBook) => () => void;
  setTapMode: (enabled: boolean) => void;
  showTapped: (tap: KanjiTap) => Promise<void>;
  showSelected: (context: TextContext) => Promise<void>;
  /** Removes the hint, also one that is still on its way. Its panel has to be closed already. */
  forget: () => void;
}

const CLOSED: HintData = { isTapMode: false, shown: null };

const targetOf = (context: TextContext): Passage => ({
  chapterIndex: context.chapterIndex,
  charOffset: context.sentenceOffset + context.offsetInSentence,
  length: context.endInSentence - context.offsetInSentence,
});

const contains = (outer: Passage, inner: Passage) =>
  outer.chapterIndex === inner.chapterIndex &&
  outer.charOffset <= inner.charOffset &&
  outer.charOffset + outer.length >= inner.charOffset + inner.length;

/**
 * The reading of a single word, for as long as the reader looks at it. It floats over the page as
 * the panel `kanji-hint`, so everything that closes a panel also removes the hint. The text itself
 * never changes.
 */
export const useHintStore = create<HintState>()((set, get) => {
  let book: HintedBook | null = null;
  /** Counts the questions. Only the answer to the last one is of any interest. */
  let latest = 0;
  let shownPassage: Passage | null = null;

  const forget = () => {
    latest += 1;
    shownPassage = null;
    book?.unfollowPassage();
    if (get().shown) set({ shown: null });
  };

  const close = () => {
    forget();
    const { panel, closePanel } = useUiStore.getState();
    if (panel?.kind === 'kanji-hint') closePanel();
  };

  const show = (word: TextContext, content: HintContent) => {
    const passage = targetOf(word);
    // The hint belongs to this word, so it goes together with it.
    const place = book?.followPassage(passage, close);
    if (!place) {
      close();
      return;
    }
    shownPassage = passage;
    set({ shown: { place, word, ...content } });
    const { panel, openPanel } = useUiStore.getState();
    if (panel?.kind !== 'kanji-hint') openPanel({ kind: 'kanji-hint' });
  };

  /** Resolves to false if there is no word with kanji. */
  const lookUp = async (words: readonly TappedWord[]): Promise<boolean> => {
    forget();
    const question = latest;
    const isOutdated = () => question !== latest;
    try {
      for (const { context, isKanji, isAnnotated } of words) {
        if (isKanji && isAnnotated) {
          closeFloatingPanel();
          return true;
        }
        if (isKanji) show(context, { state: 'loading' });
        // It may not be on the screen any more.
        if (isOutdated()) return true;
        const hint = await japaneseService.getKanjiHint(context);
        if (isOutdated()) return true;
        if (hint && isAnnotated) {
          closeFloatingPanel();
          return true;
        }
        if (hint) {
          const { surface, readingHiragana, startInSentence, endInSentence } = hint;
          const word = { ...context, offsetInSentence: startInSentence, endInSentence };
          show(word, { state: 'found', parts: splitReading(surface, readingHiragana) });
          return true;
        }
        if (isKanji) {
          show(context, { state: 'unknown' });
          return true;
        }
      }
      return false;
    } catch (error) {
      if (isOutdated()) return true;
      console.error('Could not look up a reading', error);
      close();
      notify('Couldn’t look up the reading.');
      return true;
    }
  };

  return {
    ...CLOSED,

    openHints: (opened) => {
      book = opened;
      latest += 1;
      set(CLOSED);
      return () => {
        if (book !== opened) return;
        forget();
        book = null;
        set(CLOSED);
        japaneseService.dispose();
      };
    },

    setTapMode: (enabled) => {
      const opened = book;
      if (!opened) return;
      set({ isTapMode: enabled });
      opened.setKanjiTapMode(enabled);
      if (!enabled) {
        close();
        return;
      }
      // By the time the first word is tapped, the dictionary should be there.
      japaneseService.warmUp().catch((error: unknown) => {
        if (book !== opened || !get().isTapMode) return;
        console.error('Could not load the dictionary', error);
        get().setTapMode(false);
        notify('Couldn’t load the dictionary for kanji hints.');
      });
    },

    showTapped: async ({ words, passOn }) => {
      const explained = shownPassage;
      const isSame = words.some(
        ({ context }) => explained !== null && contains(explained, targetOf(context)),
      );
      if (isSame) close();
      else if (!(await lookUp(words))) passOn();
    },

    showSelected: async (context) => {
      // Selecting something and asking for it leaves no doubt about what is meant.
      await lookUp([{ context, isKanji: true, isAnnotated: false }]);
    },

    forget,
  };
});
