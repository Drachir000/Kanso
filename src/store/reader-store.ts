import { create } from 'zustand';
import { isComicFormat } from '@/core/book-format';
import { fontStackFor } from '@/core/fonts';
import { stepTowards, type ReadingLayout, type ReadingPreferences } from '@/core/reading-mode';
import { resolveTapAction, tapZonesFor } from '@/core/tap-zones';
import { resolveTheme } from '@/core/themes';
import type { ReadingFlow, WritingMode } from '@/core/types';
import { presetKey, textProfileFor } from '@/core/typography';
import { FoliateWrapper, type RelocateEvent, type TocItem } from '@/engines/epub/foliate-wrapper';
import { buildBookStyles } from '@/engines/epub/style-injector';
import { FontLoader } from '@/services/font-service';
import {
  getBookById,
  loadBookBytes,
  saveWritingMode,
  type LibraryBook,
} from '@/services/library-service';
import { getProgress, markOpened, ProgressSaver } from '@/services/progress-service';
import { useLibraryStore } from './library-store';
import { useSettingsStore } from './settings-store';
import { useUiStore } from './ui-store';

interface OpenBookOptions {
  bookId: string;
  /** Element that the pages are rendered into. */
  host: HTMLElement;
  animatePageTurns: boolean;
}

interface ReaderData {
  /** `comic` shows what is known about the comic instead of its pages. */
  phase: 'opening' | 'reading' | 'comic' | 'missing' | 'unreadable';
  /** Technical reason why a book is unreadable. */
  problem: string | null;
  book: LibraryBook | null;
  toc: TocItem[];
  position: RelocateEvent | null;
  /** How the book is shown. Null until that is known. */
  layout: ReadingLayout | null;
  /** `@font-face` rules for all fonts on offer. They work as long as the book is open. */
  fontFaces: string;
  /** True after the last change of the writing mode could not be stored. */
  writingModeUnsaved: boolean;
  /** Title, chapter and controls. Hidden while reading. */
  hudVisible: boolean;
}

interface ReaderState extends ReaderData {
  /** Shows a book where the reader left off. Returns a function that saves and closes it. */
  openBook: (options: OpenBookOptions) => () => void;
  /** The next page, or almost a screen further down while scrolling. */
  stepForward: () => void;
  stepBack: () => void;
  /** Accepts a CFI or an `href` from the table of contents. */
  jumpTo: (target: string) => Promise<void>;
  /** Jumps to a position in the whole book, 0..1. */
  seek: (fraction: number) => Promise<void>;
  setHudVisible: (visible: boolean) => void;
  /** Applies to all books whose text runs in the same direction as in this one. */
  setReadingFlow: (flow: ReadingFlow) => Promise<void>;
  /** Applies to the open book only. */
  setWritingMode: (writingMode: WritingMode) => Promise<void>;
  /** Moves through the book with the arrow keys. */
  handleKey: (event: KeyboardEvent) => void;
}

const CLOSED: ReaderData = {
  phase: 'opening',
  problem: null,
  book: null,
  toc: [],
  position: null,
  layout: null,
  fontFaces: '',
  writingModeUnsaved: false,
  hudVisible: false,
};

/** Links in books may point anywhere, including to `javascript:` and local files. */
const OPENABLE_LINK = /^(https?|mailto):/i;

export const useReaderStore = create<ReaderState>()((set, get) => {
  let engine: FoliateWrapper | null = null;

  const readPreferences = (): ReadingPreferences => {
    const { readingFlow, verticalReadingFlow } = useSettingsStore.getState();
    const writingMode = get().book?.writingMode ?? 'auto';
    return { flow: readingFlow, verticalFlow: verticalReadingFlow, writingMode };
  };
  const applyPreferences = () => void engine?.setPreferences(readPreferences());

  /** The look of the pages, from the theme and the preset for books like this one. */
  const readStyles = () => {
    const settings = useSettingsStore.getState();
    const preset = settings[presetKey(textProfileFor(get().layout?.chosen ?? 'ltr'))];
    return buildBookStyles({
      theme: resolveTheme(settings.theme, settings.customTheme),
      furigana: settings.furigana,
      preset,
      fontStack: fontStackFor(preset.fontFamily, settings.customFonts),
    });
  };

  return {
    ...CLOSED,

    openBook: ({ bookId, host, animatePageTurns }) => {
      let closed = false;
      // A function, because TypeScript assumes that a variable stays the same across an `await`.
      const isClosed = () => closed;
      const reader = new FoliateWrapper(host, { animatePageTurns });
      const saver = new ProgressSaver(bookId, (error) => {
        console.error('Could not save the reading position', error);
        useUiStore.getState().showToast('Couldn’t save your reading position.');
      });
      const fonts = new FontLoader();
      engine = reader;
      set(CLOSED);

      const loadFonts = async () => {
        const { customFonts } = useSettingsStore.getState();
        const fontFaces = await fonts.load(customFonts);
        // Another font may have been added or deleted in the meantime.
        if (isClosed() || useSettingsStore.getState().customFonts !== customFonts) return;
        reader.setStyles({ fontFaces });
        set({ fontFaces });
      };

      const stopWatchingSettings = useSettingsStore.subscribe((now, before) => {
        if (now.customFonts !== before.customFonts) void loadFonts();
        reader.setStyles(readStyles());
        const isSame =
          now.readingFlow === before.readingFlow &&
          now.verticalReadingFlow === before.verticalReadingFlow;
        if (!isSame) applyPreferences();
      });

      reader.onLayout((layout) => {
        set({ layout });
        // Comes before the first page is drawn, so that already has the right preset.
        reader.setStyles(readStyles());
      });
      reader.onRelocate((position) => {
        set({ position });
        // Showing the saved position is not progress, no matter in which layout. Saving it could
        // only do harm, for example when it is not found and the book opens at the start instead.
        if (position.reason !== 'navigation') return;
        saver.schedule({
          locationCfi: position.cfi,
          chapterIndex: position.chapterIndex,
          scrollFraction: position.chapterFraction,
          percent: position.percent,
        });
      });
      reader.onTap(({ clientX }) => {
        const { left, width } = host.getBoundingClientRect();
        const { layout } = get();
        const zones = layout ? tapZonesFor(layout.flow, layout.direction) : undefined;
        switch (resolveTapAction(clientX - left, width, zones)) {
          case 'next-page':
          case 'scroll-forward':
            get().stepForward();
            break;
          case 'previous-page':
          case 'scroll-back':
            get().stepBack();
            break;
          case 'toggle-hud':
            set((state) => ({ hudVisible: !state.hudVisible }));
        }
      });
      reader.onImageActivate((loading) => {
        loading.then(
          (image) => {
            if (!isClosed()) useUiStore.getState().openLightbox(image);
          },
          (error: unknown) => {
            if (isClosed()) return;
            console.error('Could not open the image', error);
            useUiStore.getState().showToast('Couldn’t open the image.');
          },
        );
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
        // The engine for ebooks must never get to see a comic.
        if (isComicFormat(book.format)) {
          set({ phase: 'comic' });
          return;
        }
        applyPreferences();
        const [bytes, progress] = await Promise.all([
          loadBookBytes(book),
          getProgress(bookId),
          loadFonts(),
        ]);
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
        stopWatchingSettings();
        reader.destroy();
        fonts.close();
        if (engine === reader) {
          engine = null;
          set(CLOSED);
        }
        void saver.close().then(() => useLibraryStore.getState().refresh());
      };
    },

    stepForward: () => {
      set({ hudVisible: false });
      void engine?.next();
    },

    stepBack: () => {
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

    setReadingFlow: async (flow) => {
      const isVertical = get().layout?.chosen === 'vertical-rl';
      const key = isVertical ? 'verticalReadingFlow' : 'readingFlow';
      await useSettingsStore.getState().change(key, flow);
    },

    setWritingMode: async (writingMode) => {
      const { book } = get();
      if (!book || book.writingMode === writingMode) return;
      const show = (mode: WritingMode, writingModeUnsaved: boolean) => {
        set({ book: { ...book, writingMode: mode }, writingModeUnsaved });
        applyPreferences();
      };
      show(writingMode, false);
      try {
        await saveWritingMode(book.id, writingMode);
      } catch (error) {
        console.error('Could not save the writing mode', error);
        const current = get().book;
        // The reader may have closed the book, or picked another mode in the meantime.
        if (current?.id !== book.id || current.writingMode !== writingMode) return;
        show(book.writingMode, true);
      }
    },

    handleKey: (event) => {
      const { key, altKey, ctrlKey, metaKey, shiftKey, defaultPrevented } = event;
      if (key !== 'ArrowLeft' && key !== 'ArrowRight') return;
      // Alt+Left is Back, Shift+Right extends a selection, and sliders have their own use.
      if (altKey || ctrlKey || metaKey || shiftKey || defaultPrevented) return;
      // Not `instanceof Element`, since the pages of a book have their own `Element` class.
      const target = event.target as Partial<Element> | null;
      if (target?.closest?.('input, textarea, select, dialog')) return;
      event.preventDefault();
      const side = key === 'ArrowRight' ? 'right' : 'left';
      if (stepTowards(side, get().layout?.direction ?? 'ltr') === 'forward') get().stepForward();
      else get().stepBack();
    },
  };
});
