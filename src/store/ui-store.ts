import { create } from 'zustand';
import type { ImageFile } from '@/core/image-file';
import type { Box } from '@/core/menu-placement';
import {
  popReturnSpot,
  pushReturnSpot,
  type JumpTarget,
  type ReturnSpot,
  type ReturnStack,
} from '@/core/navigation-history';

export type Route = { page: 'library' } | { page: 'settings' } | { page: 'reader'; bookId: string };

/** Something that covers the page. Back closes it before it leaves the page. */
export type Panel =
  | { kind: 'toc' }
  | { kind: 'bookmarks' }
  | { kind: 'notebook' }
  | { kind: 'search' }
  | { kind: 'first-mention' }
  | { kind: 'glossary' }
  | { kind: 'reader-settings' }
  | { kind: 'book-actions'; bookId: string }
  | { kind: 'lightbox' }
  | FloatingPanel;

/** Lies next to what it belongs to, while the rest of the page can still be used. */
type FloatingPanel =
  /** Actions for the selected text. */
  | { kind: 'selection' }
  | {
      kind: 'highlight';
      id: string;
      /** Where the highlight is on the screen. */
      anchor: Box;
      /** The reader wants to write a note right away. */
      startsWithNote: boolean;
    }
  /** The bookmark that was just added, or the one on this page. */
  | { kind: 'bookmark'; id: string };

const FLOATING: readonly Panel['kind'][] = ['selection', 'highlight', 'bookmark'];

export const isFloating = (panel: Panel | null): panel is FloatingPanel =>
  panel !== null && FLOATING.includes(panel.kind);

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface Toast {
  id: number;
  message: string;
  action?: ToastAction;
}

const READER_PREFIX = '#/read/';

/** Kept in the browser history, next to the address of the page. */
interface HistoryState {
  openedInApp?: true;
  panel?: Panel;
}

function toHash(route: Route): string {
  if (route.page === 'reader') return READER_PREFIX + encodeURIComponent(route.bookId);
  return route.page === 'settings' ? '#/settings' : '#/';
}

function readRoute(): Route {
  const { hash } = window.location;
  if (hash === '#/settings') return { page: 'settings' };
  // Book ids contain nothing that needs decoding, so a broken address is just an unknown book.
  if (hash.startsWith(READER_PREFIX)) {
    return { page: 'reader', bookId: hash.slice(READER_PREFIX.length) };
  }
  return { page: 'library' };
}

const readHistoryState = (): HistoryState => (window.history.state ?? {}) as HistoryState;

interface UiState {
  route: Route;
  panel: Panel | null;
  /** The image that covers the whole screen. Set exactly as long as `panel` is the lightbox. */
  lightbox: ImageFile | null;
  toast: Toast | null;
  /** Where the reader was before each jump. */
  returnStack: ReturnStack;
  /** Where a book has to be opened, if a jump leads to another one. */
  arrival: { bookId: string; target: JumpTarget } | null;
  openPage: (route: Route) => void;
  /** Shows a place in another book instead of this one. Back still leads to where it did before. */
  openBookAt: (bookId: string, target: JumpTarget) => void;
  /** The book is open, so opening it again must not lead to the same place. */
  finishArrival: (bookId: string) => void;
  /** Returns to where the user came from, or to the library after a direct visit. */
  goBack: () => void;
  /** Does nothing if something covers the page. Only floating panels give way. */
  openPanel: (panel: Panel) => void;
  /** Shows another panel in the place of the open one. Back closes it, too. */
  replacePanel: (panel: Panel) => void;
  closePanel: () => void;
  /** Shows an image on the whole screen. It is closed like every other panel. */
  openLightbox: (image: ImageFile) => void;
  showToast: (message: string, action?: ToastAction) => void;
  dismissToast: () => void;
  pushReturnSpot: (spot: ReturnSpot) => void;
  /** Takes the newest spot off the stack. */
  popReturnSpot: () => ReturnSpot | null;
  clearReturnSpots: () => void;
}

/**
 * The history only remembers that there was an image, because it could not hold a large one. So
 * after a reload, or after going forward again, there is none to show. The same goes for floating
 * panels, since the text next to them is not selected any more.
 */
function readLocation(lightbox: ImageFile | null) {
  const route = readRoute();
  const saved = readHistoryState().panel ?? null;
  const panel = isFloating(saved) ? null : saved;
  if (panel?.kind !== 'lightbox') return { route, panel, lightbox: null };
  return { route, panel: lightbox && panel, lightbox };
}

/** Jumps are over as soon as the reader goes to another page, or to another book on their own. */
const AT_REST = { returnStack: [], arrival: null } as const;

/**
 * What has to wait until a panel has left the history, which takes the browser a moment. Null while
 * none is being closed. A new entry before that would be the one that gets removed.
 */
let afterClosing: (() => void)[] | null = null;

function whenClosed(step: () => void): void {
  if (afterClosing) afterClosing.push(step);
  else step();
}

/** Pages live in the browser history, so browser and Android Back work as expected. */
export const useUiStore = create<UiState>()((set, get) => ({
  ...readLocation(null),
  toast: null,
  returnStack: [],
  arrival: null,

  openPage: (route) => {
    const state: HistoryState = { openedInApp: true };
    window.history.pushState(state, '', toHash(route));
    // Feedback about the previous page would only cover the new one.
    set({ route, panel: null, lightbox: null, toast: null, ...AT_REST });
  },

  openBookAt: (bookId, target) => {
    get().closePanel();
    whenClosed(() => {
      const { openedInApp } = readHistoryState();
      const route: Route = { page: 'reader', bookId };
      const state: HistoryState = openedInApp ? { openedInApp } : {};
      window.history.replaceState(state, '', toHash(route));
      set({ route, panel: null, lightbox: null, toast: null, arrival: { bookId, target } });
    });
  },

  finishArrival: (bookId) => {
    if (get().arrival?.bookId === bookId) set({ arrival: null });
  },

  goBack: () => {
    // With a floating panel open, the entry before this one is still the same page.
    if (get().panel) {
      get().closePanel();
      whenClosed(() => get().goBack());
      return;
    }
    if (readHistoryState().openedInApp) {
      window.history.back();
      return;
    }
    const route: Route = { page: 'library' };
    window.history.replaceState(null, '', toHash(route));
    set({ route, panel: null, lightbox: null, ...AT_REST });
  },

  openPanel: (panel) =>
    whenClosed(() => {
      const { panel: current } = get();
      if (isFloating(current)) get().replacePanel(panel);
      if (current) return;
      const state: HistoryState = { ...readHistoryState(), panel };
      window.history.pushState(state, '');
      set({ panel });
    }),

  replacePanel: (panel) => {
    if (!get().panel) {
      get().openPanel(panel);
      return;
    }
    const state: HistoryState = { ...readHistoryState(), panel };
    window.history.replaceState(state, '');
    set({ panel });
  },

  closePanel: () => {
    if (!get().panel) {
      // It may only be waiting to be opened.
      if (afterClosing) afterClosing = [];
      return;
    }
    set({ panel: null, lightbox: null });
    afterClosing = [];
    window.history.back();
  },

  openLightbox: (image) =>
    whenClosed(() => {
      const { panel } = get();
      if (panel && !isFloating(panel)) return;
      // Nothing may cover the image, not even feedback about something else.
      set({ lightbox: image, toast: null });
      get().openPanel({ kind: 'lightbox' });
    }),

  showToast: (message, action) =>
    set((state) => ({
      toast: { id: (state.toast?.id ?? 0) + 1, message, ...(action && { action }) },
    })),

  dismissToast: () => set({ toast: null }),

  pushReturnSpot: (spot) =>
    set(({ returnStack }) => ({ returnStack: pushReturnSpot(returnStack, spot) })),

  popReturnSpot: () => {
    const { spot, stack } = popReturnSpot(get().returnStack);
    set({ returnStack: stack });
    return spot;
  },

  clearReturnSpots: () => {
    if (get().returnStack.length > 0) set({ returnStack: [] });
  },
}));

/** Closes what floats over the page. Returns the kind of panel that it was, or null. */
export function closeFloatingPanel(): FloatingPanel['kind'] | null {
  const { panel, closePanel } = useUiStore.getState();
  if (!isFloating(panel)) return null;
  closePanel();
  return panel.kind;
}

/** For Escape, except while it only cancels a word that is being typed in Japanese. */
export function closeOnEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
  if (closeFloatingPanel()) event.preventDefault();
}

window.addEventListener('popstate', () => {
  useUiStore.setState(({ lightbox, route: before }) => {
    const location = readLocation(lightbox);
    return { ...location, ...(toHash(location.route) !== toHash(before) && AT_REST) };
  });
  const waiting = afterClosing ?? [];
  afterClosing = null;
  for (const step of waiting) step();
});
