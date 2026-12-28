import { create } from 'zustand';
import { isComicFormat } from '@/core/book-format';
import {
  chapterLabel,
  isSameSpot,
  type JumpTarget,
  type ReturnSpot,
} from '@/core/navigation-history';
import { fontStackFor } from '@/core/fonts';
import { imageFilter } from '@/core/image-dimming';
import { termFromSelection } from '@/core/search-text';
import { stepTowards, type ReadingLayout, type ReadingPreferences } from '@/core/reading-mode';
import { chosenActions, resolveTap, tapZonesFor } from '@/core/tap-zones';
import { resolveTheme } from '@/core/themes';
import type { Highlight, ReadingFlow, WritingMode } from '@/core/types';
import { presetKey, textProfileFor } from '@/core/typography';
import { FoliateWrapper, type RelocateEvent, type TocItem } from '@/engines/epub/foliate-wrapper';
import { buildBookStyles } from '@/engines/epub/style-injector';
import { FontLoader } from '@/services/font-service';
import {
  findFileProblem,
  getBookById,
  loadBookBytes,
  saveWritingMode,
  type FileProblem,
  type LibraryBook,
} from '@/services/library-service';
import { bookFinished, receiveNewerPosition, syncAfterReading } from '@/services/jellyfin-service';
import { getProgress, markOpened, ProgressSaver } from '@/services/progress-service';
import { ReadingSessionTracker } from '@/services/stats-service';
import { useAnnotationStore } from './annotation-store';
import { brightnessDrag } from './brightness-store';
import { useDictionaryStore } from './dictionary-store';
import { useHintStore } from './hint-store';
import { useLibraryStore } from './library-store';
import { useSearchStore } from './search-store';
import { useSettingsStore } from './settings-store';
import { CAUGHT_UP, closeFloatingPanel, closeOnEscape, useUiStore } from './ui-store';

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
  /** Set if the problem is that the file is gone, or that there is no access to it. */
  fileProblem: FileProblem | null;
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
  /** Remembers where the reader was, so that they can return. */
  jumpTo: (target: JumpTarget) => Promise<void>;
  /** The same, but the place may be in another book. */
  jumpToBook: (bookId: string, target: JumpTarget) => Promise<void>;
  /** Goes back to where the reader was before the last jump, even if that was in another book. */
  returnFromJump: () => Promise<void>;
  /** Forgets where the reader came from. From now on, they are reading this book. */
  stayHere: () => void;
  /** Looks up the selected text, or opens an empty search. */
  lookUp: (kind: 'search' | 'first-mention') => void;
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
  fileProblem: null,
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
  /** Set while the reader only takes a look at the open book, coming from another one. */
  let endPeek: (() => void) | null = null;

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
      bookTitle: book.title,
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
    const theme = resolveTheme(settings.theme, settings.customTheme);
    return buildBookStyles({
      theme,
      imageFilter: imageFilter(theme, settings.imageDimming),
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
      const saver = new ProgressSaver(
        bookId,
        (error) => {
          console.error('Could not save the reading position', error);
          useUiStore.getState().showToast('Couldn’t save your reading position.');
        },
        () => void bookFinished(bookId),
      );
      const session = new ReadingSessionTracker(bookId);
      const fonts = new FontLoader();
      engine = reader;
      reader.setEdgeDrag(brightnessDrag);
      set(CLOSED);

      // Looking something up in an earlier volume must not change how far that one has been read.
      const [start] = useUiStore.getState().returnStack;
      let isPeeking = start !== undefined && start.bookId !== bookId;
      const savePosition = (position: RelocateEvent) =>
        saver.schedule({
          locationCfi: position.cfi,
          chapterIndex: position.chapterIndex,
          charOffset: position.charOffset,
          scrollFraction: position.chapterFraction,
          percent: position.percent,
        });
      const rememberOpening = () =>
        markOpened(bookId).catch((error: unknown) =>
          console.error('Could not mark the book as opened', error),
        );
      const endOwnPeek = () => {
        isPeeking = false;
        endPeek = null;
        const { position, phase } = get();
        if (phase !== 'reading') return;
        if (position) savePosition(position);
        void rememberOpening();
        session.start();
      };
      endPeek = isPeeking ? endOwnPeek : null;

      let hasMoved = false;
      /** Goes on where the reader stopped on another device, unless they are already reading here. */
      const catchUp = async (book: LibraryBook) => {
        const newer = await receiveNewerPosition(book);
        if (!newer || hasMoved || isClosed()) return;
        const from = readSpot();
        await reader.resume(newer.cfi, newer.percent / 100);
        const to = readSpot();
        if (isClosed() || !from || !to || isSameSpot(from, to)) return;
        const { pushReturnSpot, showToast } = useUiStore.getState();
        pushReturnSpot(from);
        showToast(CAUGHT_UP);
      };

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

      const closeHints = useHintStore.getState().openHints(reader);
      const closeAnnotations = useAnnotationStore.getState().openAnnotations(bookId);
      const stopWatchingAnnotations = useAnnotationStore.subscribe((now, before) => {
        if (now.highlights !== before.highlights) {
          showHighlights(reader, now.highlights, before.highlights);
        }
        if (now.bookmarks !== before.bookmarks) updatePageBookmark();
      });
      const stopWatchingPanels = useUiStore.subscribe((now, before) => {
        if (now.panel !== before.panel) session.noteActivity();
        // Closed with Back, or because one of its actions is done.
        const isDone = before.panel?.kind === 'selection' && now.panel?.kind !== 'selection';
        if (isDone) reader.clearSelection();
        const isHintClosed =
          before.panel?.kind === 'kanji-hint' && now.panel?.kind !== 'kanji-hint';
        if (isHintClosed) useHintStore.getState().forget();
        // The selection may be gone by the time its menu can be opened.
        const isLate =
          now.panel?.kind === 'selection' && useAnnotationStore.getState().selection === null;
        if (isLate) now.closePanel();
      });
      reader.onSelectionChange((selection) => {
        session.noteActivity();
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

      reader.onKanjiTap((tap) => {
        if (!get().hudVisible) {
          void useHintStore.getState().showTapped(tap);
          return;
        }
        // Whoever puts the controls away does not ask for the word that happens to be there.
        closeFloatingPanel();
        set({ hudVisible: false });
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
        hasMoved = true;
        session.noteActivity();
        // What it belongs to is somewhere else now. The engine itself watches the selection.
        if (useUiStore.getState().panel?.kind !== 'selection') closeFloatingPanel();
        useHintStore.getState().forget();
        if (!isPeeking) savePosition(position);
      });
      reader.onTap(({ clientX, clientY }) => {
        session.noteActivity();
        // One that is still on its way would appear in the middle of something else.
        useHintStore.getState().forget();
        // The first tap only closes what is in the way. A new bookmark is not.
        const closedPanel = closeFloatingPanel();
        if (closedPanel && closedPanel !== 'bookmark') return;
        const { left, top, width, height } = host.getBoundingClientRect();
        const { flow, direction } = get().layout ?? { flow: 'paginated', direction: 'ltr' };
        const chosen = chosenActions(useSettingsStore.getState().tapZones);
        const zones = tapZonesFor(flow, direction, chosen);
        switch (resolveTap({ x: clientX - left, y: clientY - top }, { width, height }, zones)) {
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

      let closeSearch = () => {};
      let closeDictionary = () => {};
      const load = async () => {
        const book = await getBookById(bookId);
        if (isClosed()) return;
        if (!book) {
          set({ phase: 'missing' });
          return;
        }
        set({ book });
        closeSearch = useSearchStore.getState().openSearch(book);
        closeDictionary = useDictionaryStore.getState().openDictionary(book);
        // Comics have a store and an engine of their own. This one must never get to see them.
        if (isComicFormat(book.format)) throw new Error('A comic is no ebook');
        applyPreferences();
        const [bytes, progress] = await Promise.all([
          loadBookBytes(book),
          getProgress(bookId),
          loadFonts(),
        ]);
        if (isClosed()) return;
        const { arrival, finishArrival } = useUiStore.getState();
        const target = arrival?.bookId === bookId ? arrival.target : progress?.locationCfi;
        // A position from another device may only fit roughly.
        const fraction = arrival?.bookId === bookId ? 0 : (progress?.percent ?? 0) / 100;
        await reader.open(bytes, book.filePath, target ?? undefined, fraction);
        if (isClosed()) return;
        finishArrival(bookId);
        set({ phase: 'reading', toc: reader.getToc() });
        if (isPeeking) return;
        session.start();
        void rememberOpening();
        // Whoever has come for a certain place wants to stay there.
        if (arrival?.bookId !== bookId) await catchUp(book);
      };
      load().catch((error: unknown) => {
        if (isClosed()) return;
        console.error('Could not open the book', error);
        const problem = error instanceof Error ? error.message : String(error);
        set({ phase: 'unreadable', problem, fileProblem: findFileProblem(error) });
      });

      return () => {
        closed = true;
        stopWatchingSettings();
        stopWatchingAnnotations();
        stopWatchingPanels();
        closeHints();
        closeAnnotations();
        closeSearch();
        closeDictionary();
        if (endPeek === endOwnPeek) endPeek = null;
        reader.destroy();
        fonts.close();
        if (engine === reader) {
          engine = null;
          set(CLOSED);
        }
        void Promise.all([saver.close(), session.close()])
          .then(() => useLibraryStore.getState().refresh())
          .then(() => syncAfterReading(bookId));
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

    jumpToBook: async (bookId, target) => {
      if (bookId === get().book?.id) {
        await get().jumpTo(target);
        return;
      }
      const from = readSpot();
      const { pushReturnSpot, openBookAt } = useUiStore.getState();
      if (from) pushReturnSpot(from);
      openBookAt(bookId, target);
    },

    returnFromJump: async () => {
      const { popReturnSpot, openBookAt } = useUiStore.getState();
      const spot = popReturnSpot();
      if (!spot?.locationCfi) return;
      set({ hudVisible: false });
      if (spot.bookId === get().book?.id) await engine?.goTo(spot.locationCfi);
      else openBookAt(spot.bookId, spot.locationCfi);
    },

    stayHere: () => {
      useUiStore.getState().clearReturnSpots();
      endPeek?.();
    },

    lookUp: (kind) => {
      const { position } = get();
      const { selection } = useAnnotationStore.getState();
      const found = selection && termFromSelection(selection.text);
      const place = selection ?? position;
      if (!place) return;
      useSearchStore.getState().ask(kind, {
        ...(found && { term: found.term }),
        from: {
          chapterIndex: place.chapterIndex,
          chapterTitle: place.chapterTitle,
          charOffset: place.charOffset + (found?.offset ?? 0),
        },
      });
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
