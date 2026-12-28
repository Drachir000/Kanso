import { create } from 'zustand';
import type { ComicInfo } from '@/core/comic-info';
import type { ComicPosition } from '@/core/comic-layout';
import { detectComicMode, type ComicReadingMode } from '@/core/comic-settings';
import type { ImageSize } from '@/core/image-size';
import { pageLabel } from '@/core/navigation-history';
import type { VisiblePages } from '@/core/preload-window';
import { stepTowards } from '@/core/reading-mode';
import type { AppSettings, Bookmark } from '@/core/types';
import { ComicArchive } from '@/engines/comic/comic-archive';
import { ComicPreloader, type LivePages } from '@/engines/comic/preloader';
import {
  findFileProblem,
  loadBookBytes,
  type FileProblem,
  type LibraryBook,
} from '@/services/library-service';
import { bookFinished, receiveNewerPosition, syncAfterReading } from '@/services/jellyfin-service';
import { getProgress, markOpened, ProgressSaver } from '@/services/progress-service';
import { ReadingSessionTracker } from '@/services/stats-service';
import { useAnnotationStore } from './annotation-store';
import { useLibraryStore } from './library-store';
import { useSettingsStore } from './settings-store';
import { CAUGHT_UP, closeFloatingPanel, closeOnEscape, useUiStore } from './ui-store';

/** What the store needs from the area with the pages. */
export interface ComicView {
  /** Turns the page, or shows more of one that is longer than the screen. */
  step: (direction: 'forward' | 'back') => void;
  goTo: (position: ComicPosition) => void;
  /** Lets the browser scroll with keys such as Space. */
  focus: () => void;
}

interface ComicData {
  phase: 'opening' | 'reading' | 'unreadable';
  /** Technical reason why a comic is unreadable. */
  problem: string | null;
  /** Set if the problem is that the file is gone, or that there is no access to it. */
  fileProblem: FileProblem | null;
  book: LibraryBook | null;
  info: ComicInfo | null;
  /** Null for pages whose size is not known yet. */
  sizes: readonly (ImageSize | null)[];
  /** The pages that are in memory. */
  pages: LivePages;
  /** Where the reader is. Only changes when they move, never because the layout does. */
  position: ComicPosition;
  visible: VisiblePages;
  /** Title and controls. Hidden while reading. */
  hudVisible: boolean;
}

interface ComicState extends ComicData {
  /** Shows a comic where the reader left off. Returns a function that saves and closes it. */
  openComic: (book: LibraryBook) => () => void;
  attachView: (view: ComicView) => () => void;
  /** Loads what is on the screen now, and drops what is too far away. */
  showPages: (visible: VisiblePages, isTwoUp: boolean) => void;
  /** Remembers where the reader went. */
  moveTo: (position: ComicPosition, percent: number) => void;
  step: (direction: 'forward' | 'back') => void;
  /** Counts from 0. */
  jumpToPage: (pageIndex: number) => void;
  /** The same, but remembers where the reader was, so that they can return. */
  jumpToBookmark: (pageIndex: number) => void;
  /** Goes back to where the reader was before the last jump. */
  returnFromJump: () => void;
  /** Adds a bookmark, or opens the one that is already on this page. */
  bookmarkPage: () => Promise<void>;
  /** Shows the original of a page on the whole screen. */
  openPage: (pageIndex: number) => Promise<void>;
  setHudVisible: (visible: boolean) => void;
  /** Turns pages with the arrow keys. */
  handleKey: (event: KeyboardEvent) => void;
}

const CLOSED: ComicData = {
  phase: 'opening',
  problem: null,
  fileProblem: null,
  book: null,
  info: null,
  sizes: [],
  pages: new Map(),
  position: { pageIndex: 0, fraction: 0 },
  visible: { first: 0, last: 0 },
  hudVisible: false,
};

/** The reader's choice for this comic, or else what fits best. */
export function comicModeFor(
  { book, info }: Pick<ComicData, 'book' | 'info'>,
  settings: Pick<AppSettings, 'preset:comic' | 'comicReadingModes'>,
): ComicReadingMode {
  const chosen = book ? settings.comicReadingModes[book.id] : undefined;
  return chosen ?? detectComicMode(info, settings['preset:comic'].readingMode);
}

export const findPageBookmark = (
  bookmarks: readonly Bookmark[],
  { first, last }: VisiblePages,
): Bookmark | undefined =>
  bookmarks.find(({ pageIndex }) => pageIndex !== null && pageIndex >= first && pageIndex <= last);

export const useComicMode = (): ComicReadingMode => {
  const book = useComicStore((state) => state.book);
  const info = useComicStore((state) => state.info);
  return useSettingsStore((settings) => comicModeFor({ book, info }, settings));
};

/** The browser scrolls with these on its own, but only what has the focus. */
const SCROLL_KEYS = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '];

export const useComicStore = create<ComicState>()((set, get) => {
  let preloader: ComicPreloader | null = null;
  let saver: ProgressSaver | null = null;
  let session: ReadingSessionTracker | null = null;
  let view: ComicView | null = null;
  /** Whether the reader has turned a page since the comic was opened. */
  let hasMoved = false;

  /** Goes on where the reader stopped on another device, unless they are already reading here. */
  const catchUp = async (book: LibraryBook, isClosed: () => boolean) => {
    const newer = await receiveNewerPosition(book);
    if (!newer || newer.pageIndex === null || hasMoved || isClosed()) return;
    const { visible, sizes } = get();
    const pageIndex = Math.min(newer.pageIndex, sizes.length - 1);
    if (pageIndex >= visible.first && pageIndex <= visible.last) return;
    get().jumpToBookmark(pageIndex);
    // Without a layout, the pages do not say yet that they have moved.
    set({ position: { pageIndex, fraction: 0 } });
    useUiStore.getState().showToast(CAUGHT_UP);
  };

  /** Decoding shows the real size, for example of a photo that is stored rotated. */
  const correctSizes = (pages: LivePages) => {
    const { sizes } = get();
    const wrong = [...pages].flatMap(([index, page]) => {
      if (page.status !== 'ready') return [];
      const { naturalWidth: width, naturalHeight: height } = page.image;
      const known = sizes[index];
      return known?.width === width && known.height === height ? [] : [{ index, width, height }];
    });
    if (wrong.length === 0) return sizes;
    const corrected = [...sizes];
    for (const { index, width, height } of wrong) corrected[index] = { width, height };
    return corrected;
  };

  return {
    ...CLOSED,

    openComic: (book) => {
      let closed = false;
      // A function, because TypeScript assumes that a variable stays the same across an `await`.
      const isClosed = () => closed;
      let ownPreloader: ComicPreloader | null = null;
      const ownSaver = new ProgressSaver(
        book.id,
        (error) => {
          console.error('Could not save the reading position', error);
          useUiStore.getState().showToast('Couldn’t save your reading position.');
        },
        () => void bookFinished(book.id),
      );
      saver = ownSaver;
      const ownSession = new ReadingSessionTracker(book.id);
      session = ownSession;
      const stopWatchingPanels = useUiStore.subscribe((now, before) => {
        if (now.panel !== before.panel) ownSession.noteActivity();
      });
      hasMoved = false;
      set({ ...CLOSED, book });
      const closeAnnotations = useAnnotationStore.getState().openAnnotations(book.id);

      const load = async () => {
        const [bytes, progress] = await Promise.all([loadBookBytes(book), getProgress(book.id)]);
        if (isClosed()) return;
        // Handing the bytes over keeps a large comic from being in memory twice.
        const archive = await ComicArchive.open(bytes, { transfer: true });
        if (isClosed()) {
          await archive.close();
          return;
        }
        const { pages, comicInfo } = archive.getManifest();
        ownPreloader = new ComicPreloader(archive, (livePages) => {
          if (!isClosed()) set({ pages: livePages, sizes: correctSizes(livePages) });
        });
        preloader = ownPreloader;
        const pageIndex = Math.min(progress?.pageIndex ?? 0, pages.length - 1);
        set({
          phase: 'reading',
          info: comicInfo,
          sizes: pages.map(({ width, height }) => (width && height ? { width, height } : null)),
          position: { pageIndex, fraction: progress?.scrollFraction ?? 0 },
          visible: { first: pageIndex, last: pageIndex },
        });
        ownSession.start();
        markOpened(book.id).catch((error: unknown) =>
          console.error('Could not mark the comic as opened', error),
        );
        await catchUp(book, isClosed);
      };
      load().catch((error: unknown) => {
        if (isClosed()) return;
        console.error('Could not open the comic', error);
        const problem = error instanceof Error ? error.message : String(error);
        set({ phase: 'unreadable', problem, fileProblem: findFileProblem(error) });
      });

      return () => {
        closed = true;
        ownPreloader?.destroy();
        stopWatchingPanels();
        closeAnnotations();
        if (saver === ownSaver) {
          saver = null;
          session = null;
          preloader = null;
          set(CLOSED);
        }
        void Promise.all([ownSaver.close(), ownSession.close()])
          .then(() => useLibraryStore.getState().refresh())
          .then(() => syncAfterReading(book.id));
      };
    },

    attachView: (attached) => {
      view = attached;
      return () => {
        if (view === attached) view = null;
      };
    },

    showPages: (visible, isTwoUp) => {
      const shown = get().visible;
      if (shown.first !== visible.first || shown.last !== visible.last) set({ visible });
      preloader?.show(visible, { isTwoUp });
    },

    moveTo: (position, percent) => {
      if (position.pageIndex !== get().position.pageIndex) closeFloatingPanel();
      hasMoved = true;
      session?.noteActivity();
      set({ position });
      const { pageIndex, fraction } = position;
      saver?.schedule({ pageIndex, scrollFraction: fraction, percent });
    },

    step: (direction) => {
      set({ hudVisible: false });
      view?.step(direction);
    },

    jumpToPage: (pageIndex) => view?.goTo({ pageIndex, fraction: 0 }),

    jumpToBookmark: (pageIndex) => {
      const { book, position, visible } = get();
      const isVisible = pageIndex >= visible.first && pageIndex <= visible.last;
      if (book && !isVisible) {
        useUiStore.getState().pushReturnSpot({
          bookId: book.id,
          bookTitle: book.title,
          format: book.format,
          pageIndex: position.pageIndex,
          scrollFraction: position.fraction,
          label: pageLabel(position.pageIndex),
        });
      }
      get().jumpToPage(pageIndex);
    },

    returnFromJump: () => {
      const spot = useUiStore.getState().popReturnSpot();
      if (spot?.pageIndex === undefined || spot.bookId !== get().book?.id) return;
      set({ hudVisible: false });
      view?.goTo({ pageIndex: spot.pageIndex, fraction: spot.scrollFraction });
    },

    bookmarkPage: async () => {
      const { visible, position } = get();
      const { bookmarks, addBookmark } = useAnnotationStore.getState();
      const existing = findPageBookmark(bookmarks, visible);
      if (existing) useUiStore.getState().openPanel({ kind: 'bookmark', id: existing.id });
      else await addBookmark({ pageIndex: position.pageIndex, chapterTitle: '', excerpt: '' });
    },

    openPage: async (pageIndex) => {
      const source = preloader;
      if (!source) return;
      // Unpacking may take a moment, in which the reader may have moved on.
      const isStillShown = () => {
        const { first, last } = get().visible;
        return source === preloader && pageIndex >= first && pageIndex <= last;
      };
      try {
        const original = await source.getRawPageForLightbox(pageIndex);
        if (isStillShown()) useUiStore.getState().openLightbox(original);
      } catch (error) {
        if (!isStillShown()) return;
        console.error('Could not open the page', error);
        useUiStore.getState().showToast('Couldn’t open the page.');
      }
    },

    setHudVisible: (hudVisible) => {
      if (hudVisible === get().hudVisible) return;
      session?.noteActivity();
      set({ hudVisible });
    },

    handleKey: (event) => {
      const { key, altKey, ctrlKey, metaKey, shiftKey, defaultPrevented } = event;
      // Alt+Left is Back, and sliders and dialogs have their own use for these keys.
      if (altKey || ctrlKey || metaKey || defaultPrevented) return;
      closeOnEscape(event);
      const target = event.target as Partial<Element> | null;
      if (target?.closest?.('input, textarea, select, dialog')) return;

      const mode = comicModeFor(get(), useSettingsStore.getState());
      const step = shiftKey ? null : stepForKey(key, mode);
      if (step) {
        event.preventDefault();
        get().step(step);
        // A button needs Space for itself.
      } else if (SCROLL_KEYS.includes(key) && !target?.closest?.('button')) {
        view?.focus();
      }
    },
  };
});

function stepForKey(key: string, mode: ComicReadingMode): 'forward' | 'back' | null {
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    if (mode === 'vertical-paginated') return null;
    const side = key === 'ArrowRight' ? 'right' : 'left';
    return stepTowards(side, mode === 'manga-rtl' ? 'rtl' : 'ltr');
  }
  if (mode !== 'vertical-paginated') return null;
  return key === 'ArrowDown' ? 'forward' : key === 'ArrowUp' ? 'back' : null;
}
