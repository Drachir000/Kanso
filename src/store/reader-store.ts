import { create } from 'zustand';
import { resolveTapAction } from '@/core/tap-zones';
import { FoliateWrapper, type RelocateEvent, type TocItem } from '@/engines/epub/foliate-wrapper';
import { getBookById, loadBookBytes, type LibraryBook } from '@/services/library-service';
import { getProgress, markOpened, ProgressSaver } from '@/services/progress-service';
import { useLibraryStore } from './library-store';
import { useUiStore } from './ui-store';

interface OpenBookOptions {
  bookId: string;
  /** Element that the pages are rendered into. */
  host: HTMLElement;
  /** Style sheet for the pages. */
  styles: string;
  animatePageTurns: boolean;
}

interface ReaderData {
  phase: 'opening' | 'reading' | 'missing' | 'unreadable';
  /** Technical reason why a book is unreadable. */
  problem: string | null;
  book: LibraryBook | null;
  toc: TocItem[];
  position: RelocateEvent | null;
  /** Title, chapter and controls. Hidden while reading. */
  hudVisible: boolean;
}

interface ReaderState extends ReaderData {
  /** Shows a book where the reader left off. Returns a function that saves and closes it. */
  openBook: (options: OpenBookOptions) => () => void;
  nextPage: () => void;
  previousPage: () => void;
  /** Accepts a CFI or an `href` from the table of contents. */
  jumpTo: (target: string) => Promise<void>;
  /** Jumps to a position in the whole book, 0..1. */
  seek: (fraction: number) => Promise<void>;
  setHudVisible: (visible: boolean) => void;
  /** Turns the page with the arrow keys. */
  handleKey: (event: KeyboardEvent) => void;
}

const CLOSED: ReaderData = {
  phase: 'opening',
  problem: null,
  book: null,
  toc: [],
  position: null,
  hudVisible: false,
};

/** Links in books may point anywhere, including to `javascript:` and local files. */
const OPENABLE_LINK = /^(https?|mailto):/i;

export const useReaderStore = create<ReaderState>()((set, get) => {
  let engine: FoliateWrapper | null = null;

  return {
    ...CLOSED,

    openBook: ({ bookId, host, styles, animatePageTurns }) => {
      let closed = false;
      // A function, because TypeScript assumes that a variable stays the same across an `await`.
      const isClosed = () => closed;
      const reader = new FoliateWrapper(host, { animatePageTurns });
      const saver = new ProgressSaver(bookId, (error) => {
        console.error('Could not save the reading position', error);
        useUiStore.getState().showToast('Couldn’t save your reading position.');
      });
      engine = reader;
      set(CLOSED);

      reader.setStyles(styles);
      reader.onRelocate((position) => {
        set({ position });
        // Showing the saved position is not progress. Saving it could only do harm, for example
        // when a position is not found and the book opens at the start instead.
        if (position.reason === 'open') return;
        saver.schedule({
          locationCfi: position.cfi,
          chapterIndex: position.chapterIndex,
          scrollFraction: position.chapterFraction,
          percent: position.percent,
        });
      });
      reader.onTap(({ clientX }) => {
        const { left, width } = host.getBoundingClientRect();
        const action = resolveTapAction(clientX - left, width);
        if (action === 'next-page') get().nextPage();
        else if (action === 'previous-page') get().previousPage();
        else set((state) => ({ hudVisible: !state.hudVisible }));
      });
      reader.onKeydown((event) => get().handleKey(event));
      reader.onExternalLink((href) => {
        if (OPENABLE_LINK.test(href)) window.open(href, '_blank', 'noopener');
      });

      const load = async () => {
        const book = await getBookById(bookId);
        if (isClosed()) return;
        if (!book) {
          set({ phase: 'missing' });
          return;
        }
        set({ book });
        const [bytes, progress] = await Promise.all([loadBookBytes(book), getProgress(bookId)]);
        if (isClosed()) return;
        await reader.open(bytes, book.filePath, progress?.locationCfi ?? undefined);
        if (isClosed()) return;
        set({ phase: 'reading', toc: reader.getToc() });
        markOpened(bookId).catch((error: unknown) =>
          console.error('Could not mark the book as opened', error),
        );
      };
      load().catch((error: unknown) => {
        if (isClosed()) return;
        console.error('Could not open the book', error);
        const problem = error instanceof Error ? error.message : String(error);
        set({ phase: 'unreadable', problem });
      });

      return () => {
        closed = true;
        reader.destroy();
        if (engine === reader) {
          engine = null;
          set(CLOSED);
        }
        void saver.close().then(() => useLibraryStore.getState().refresh());
      };
    },

    nextPage: () => {
      set({ hudVisible: false });
      void engine?.next();
    },

    previousPage: () => {
      set({ hudVisible: false });
      void engine?.prev();
    },

    jumpTo: async (target) => {
      await engine?.goTo(target);
    },

    seek: async (fraction) => {
      await engine?.goToFraction(fraction);
    },

    setHudVisible: (visible) => set({ hudVisible: visible }),

    handleKey: (event) => {
      const { key, altKey, ctrlKey, metaKey, shiftKey, defaultPrevented } = event;
      if (key !== 'ArrowLeft' && key !== 'ArrowRight') return;
      // Alt+Left is Back, Shift+Right extends a selection, and sliders have their own use.
      if (altKey || ctrlKey || metaKey || shiftKey || defaultPrevented) return;
      // Not `instanceof Element`, since the pages of a book have their own `Element` class.
      const target = event.target as Partial<Element> | null;
      if (target?.closest?.('input, textarea, select, dialog')) return;
      event.preventDefault();
      if (key === 'ArrowRight') get().nextPage();
      else get().previousPage();
    },
  };
});
