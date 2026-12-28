import { create } from 'zustand';
import { isComicFormat } from '@/core/book-format';
import { chapterLabel, isSameSpot, type ReturnSpot } from '@/core/navigation-history';
import { fontStackFor } from '@/core/fonts';
import { stepTowards, type ReadingLayout, type ReadingPreferences } from '@/core/reading-mode';
import { resolveTapAction, tapZonesFor } from '@/core/tap-zones';
import { resolveTheme } from '@/core/themes';
import type { Highlight, ReadingFlow, WritingMode } from '@/core/types';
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
import { useAnnotationStore } from './annotation-store';
import { useLibraryStore } from './library-store';
import { useSettingsStore } from './settings-store';
import { closeFloatingPanel, closeOnEscape, useUiStore } from './ui-store';

interface OpenBookOptions {
  bookId: string;
  /** Element that the pages are rendered into. */
  host: HTMLElement;
  animatePageTurns: boolean;
}

interface ReaderData {
  phase: 'opening' | 'reading' | 'missing' | 'unreadable';
  /** Technical reason why a book is unreadable. */
  problem: string | null;
  book: LibraryBook | null;
  toc: TocItem[];
  position: RelocateEvent | null;
  /** The first bookmark that is on the screen. */
  pageBookmarkId: string | null;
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
  /**
   * Accepts a CFI or an `href` from the table of contents. Remembers where the reader was, so that
   * they can return.
   */
  jumpTo: (target: string) => Promise<void>;
  /** Goes back to where the reader was before the last jump. */
  returnFromJump: () => Promise<void>;
  /** Adds a bookmark, or opens the one that is already on this page. */
  bookmarkPage: () => Promise<void>;
  /** Jumps to a position in the whole book, 0..1. */
  seek: (fraction: number) => Promise<void>;
  setHudVisible: (visible: boolean) => void;
  /** Applies to all books whose text runs in the same direction as in this one. */
  setReadingFlow: (flow: ReadingFlow) => Promise<void>;
  /** Applies to the open book only. */
  setWritingMode: (writingMode: WritingMode) => Promise<void>;
  /** Moves through the book with the arrow keys. Escape closes what floats over the page. */
  handleKey: (event: KeyboardEvent) => void;
}

const CLOSED: ReaderData = {
  phase: 'opening',
  problem: null,
  book: null,
  toc: [],
  position: null,
  pageBookmarkId: null,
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
  const readSpot = (): ReturnSpot | null => {
    const { book, position } = get();
    if (!book || !position) return null;
    return {
      bookId: book.id,
      format: book.format,
      locationCfi: position.cfi,
      scrollFraction: position.fraction,
      label: chapterLabel(position.chapterTitle, position.percent),
    };
  };

  const updatePageBookmark = () => {
    const { bookmarks } = useAnnotationStore.getState();
    const onPage = bookmarks.find(
      ({ locationCfi }) => locationCfi !== null && engine?.isLocationVisible(locationCfi),
    );
    set({ pageBookmarkId: onPage?.id ?? null });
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

      const closeAnnotations = useAnnotationStore.getState().openAnnotations(bookId);
      const stopWatchingAnnotations = useAnnotationStore.subscribe((now, before) => {
        if (now.highlights !== before.highlights) {
          showHighlights(reader, now.highlights, before.highlights);
        }
        if (now.bookmarks !== before.bookmarks) updatePageBookmark();
      });
      const stopWatchingPanels = useUiStore.subscribe((now, before) => {
        // Closed with Back, or because one of its actions is done.
        const isDone = before.panel?.kind === 'selection' && now.panel?.kind !== 'selection';
        if (isDone) reader.clearSelection();
        // The selection may be gone by the time its menu can be opened.
        const isLate =
          now.panel?.kind === 'selection' && useAnnotationStore.getState().selection === null;
        if (isLate) now.closePanel();
      });
      reader.onSelectionChange((selection) => {
        useAnnotationStore.getState().setSelection(selection);
        const { panel, openPanel, closePanel } = useUiStore.getState();
        if (!selection) {
          if (panel?.kind === 'selection') closePanel();
        } else if (panel?.kind !== 'selection') {
          openPanel({ kind: 'selection' });
        }
      });
      reader.onHighlightActivate(({ id, rect }) => {
        useUiStore
          .getState()
          .openPanel({ kind: 'highlight', id, anchor: rect, startsWithNote: false });
      });

      reader.onLayout((layout) => {
        set({ layout });
        // Comes before the first page is drawn, so that already has the right preset.
        reader.setStyles(readStyles());
      });
      reader.onRelocate((position) => {
        set({ position });
        updatePageBookmark();
        // Showing the saved position is not progress, no matter in which layout. Saving it could
        // only do harm, for example when it is not found and the book opens at the start instead.
        if (position.reason !== 'navigation') return;
        // What it belongs to is somewhere else now. The engine itself watches the selection.
        if (useUiStore.getState().panel?.kind !== 'selection') closeFloatingPanel();
        saver.schedule({
          locationCfi: position.cfi,
          chapterIndex: position.chapterIndex,
          scrollFraction: position.chapterFraction,
          percent: position.percent,
        });
      });
      reader.onTap(({ clientX }) => {
        // The first tap only closes what is in the way. A new bookmark is not.
        const closedPanel = closeFloatingPanel();
        if (closedPanel && closedPanel !== 'bookmark') return;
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
        // Comics have a store and an engine of their own. This one must never get to see them.
        if (isComicFormat(book.format)) throw new Error('A comic is no ebook');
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
        stopWatchingAnnotations();
        stopWatchingPanels();
        closeAnnotations();
        useUiStore.getState().clearReturnSpots();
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
      const reader = engine;
      const from = readSpot();
      await reader?.goTo(target);
      const to = readSpot();
      // The target may be missing, or on the same page.
      const hasMoved = reader === engine && from && to && !isSameSpot(from, to);
      if (hasMoved) useUiStore.getState().pushReturnSpot(from);
    },

    returnFromJump: async () => {
      const spot = useUiStore.getState().popReturnSpot();
      if (!spot?.locationCfi || spot.bookId !== get().book?.id) return;
      set({ hudVisible: false });
      await engine?.goTo(spot.locationCfi);
    },

    bookmarkPage: async () => {
      const { pageBookmarkId, position } = get();
      if (pageBookmarkId) {
        useUiStore.getState().openPanel({ kind: 'bookmark', id: pageBookmarkId });
      } else if (engine && position) {
        await useAnnotationStore.getState().addBookmark({
          locationCfi: position.cfi,
          chapterTitle: position.chapterTitle,
          excerpt: engine.getExcerpt(),
        });
      }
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
      closeOnEscape(event);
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

/** Tells the engine only what is different, so that nothing else has to be drawn again. */
function showHighlights(
  reader: FoliateWrapper,
  now: readonly Highlight[],
  before: readonly Highlight[],
): void {
  const previous = new Map(before.map((highlight) => [highlight.id, highlight]));
  for (const highlight of now) {
    const known = previous.get(highlight.id);
    previous.delete(highlight.id);
    if (!known) reader.addHighlight(highlight);
    else if (known.color !== highlight.color) reader.updateHighlight(highlight);
  }
  for (const id of previous.keys()) reader.removeHighlight(id);
}
