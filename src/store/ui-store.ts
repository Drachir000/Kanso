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

/** A folder on the way to the one that is open. */
export interface Crumb {
  label: string;
  path: string;
}

/** Parts of the settings that other places lead to. */
export type SettingsSection = 'dictionaries' | 'translation';

export type Route =
  /** All books. */
  | { page: 'library' }
  /** All series, or one of them. */
  | { page: 'series'; seriesId?: string }
  | { page: 'shelves'; shelfId?: string }
  /** The start of the explorer, or a folder with everything above it. */
  | { page: 'explorer'; trail: readonly Crumb[] }
  /** The books on a server. */
  | { page: 'jellyfin' }
  | { page: 'settings'; section?: SettingsSection }
  | { page: 'reader'; bookId: string };

/** What the main navigation leads to. */
export type Section = 'library' | 'explorer' | 'jellyfin' | 'settings';

export function sectionOf(route: Route): Section | null {
  switch (route.page) {
    case 'reader':
      return null;
    case 'explorer':
    case 'jellyfin':
    case 'settings':
      return route.page;
    default:
      return 'library';
  }
}

/** Something that covers the page. Back closes it before it leaves the page. */
export type Panel =
  | { kind: 'toc' }
  | { kind: 'bookmarks' }
  | { kind: 'notebook' }
  | { kind: 'search' }
  | { kind: 'first-mention' }
  | { kind: 'glossary' }
  | { kind: 'reader-settings' }
  /** What a word means. `dictionary-store.ts` knows which one. */
  | { kind: 'dictionary' }
  /** What a passage means. `translation-store.ts` knows which one. */
  | { kind: 'translation' }
  | { kind: 'vocabulary' }
  | { kind: 'book-actions'; bookId: string }
  | {
      kind: 'rename-series' | 'merge-series' | 'delete-series' | 'add-to-series';
      seriesId: string;
    }
  | { kind: 'new-shelf' }
  | { kind: 'rename-shelf' | 'delete-shelf' | 'add-to-shelf'; shelfId: string }
  | { kind: 'forget-folder'; folder: Crumb }
  /** For another server, or to sign in to one of them again. */
  | { kind: 'server-login'; serverId?: string }
  | { kind: 'server-settings'; serverId: string }
  /** Asks about the file that was picked. `backup-store.ts` knows which one. */
  | { kind: 'restore-backup' }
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
  | { kind: 'bookmark'; id: string }
  /** How a word is read. `hint-store.ts` knows which one. */
  | { kind: 'kanji-hint' };

const FLOATING: readonly Panel['kind'][] = ['selection', 'highlight', 'bookmark', 'kanji-hint'];

export const isFloating = (panel: Panel | null): panel is FloatingPanel =>
  panel !== null && FLOATING.includes(panel.kind);

const DIALOGS: readonly Panel['kind'][] = [
  'book-actions',
  'rename-series',
  'merge-series',
  'delete-series',
  'add-to-series',
  'new-shelf',
  'rename-shelf',
  'delete-shelf',
  'add-to-shelf',
  'forget-folder',
  'server-login',
  'server-settings',
  'restore-backup',
];

/** Whether it is a question or a small form in the middle of the screen. */
export const isDialog = (panel: Panel | null): boolean =>
  panel !== null && DIALOGS.includes(panel.kind);

/** Whether it is about words or passages. These panels show messages by themselves. */
export const isWordPanel = (panel: Panel | null): boolean =>
  panel !== null && ['dictionary', 'translation', 'vocabulary'].includes(panel.kind);

/** For readers who find a book at another place than they left it on this device. */
export const CAUGHT_UP = 'Moved to where you stopped on another device.';

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface Toast {
  id: number;
  message: string;
  action?: ToastAction;
}

/** Kept in the browser history, next to the address of the page. */
interface HistoryState {
  /** How many steps back it is to the first page. */
  depth?: number;
  panel?: Panel;
  /** Too long for an address, and nobody else has the same folders. */
  trail?: readonly Crumb[];
}

const ADDRESSES = {
  library: '#/',
  series: '#/series',
  shelves: '#/shelves',
  explorer: '#/explorer',
  jellyfin: '#/jellyfin',
  settings: '#/settings',
  reader: '#/read',
} as const satisfies Record<Route['page'], string>;

function toHash(route: Route): string {
  const base = ADDRESSES[route.page];
  const id =
    route.page === 'reader'
      ? route.bookId
      : route.page === 'series'
        ? route.seriesId
        : route.page === 'shelves'
          ? route.shelfId
          : route.page === 'settings'
            ? route.section
            : undefined;
  return id === undefined ? base : `${base}/${encodeURIComponent(id)}`;
}

function readRoute(): Route {
  // Ids contain nothing that needs decoding, so a broken address is just something unknown.
  const [, page, id] = window.location.hash.split('/');
  switch (page) {
    case 'read':
      return { page: 'reader', bookId: id ?? '' };
    case 'series':
      return id ? { page: 'series', seriesId: id } : { page: 'series' };
    case 'shelves':
      return id ? { page: 'shelves', shelfId: id } : { page: 'shelves' };
    case 'explorer':
      return { page: 'explorer', trail: readHistoryState().trail ?? [] };
    case 'jellyfin':
      return { page: 'jellyfin' };
    case 'settings':
      return id === 'dictionaries' || id === 'translation'
        ? { page: 'settings', section: id }
        : { page: 'settings' };
    default:
      return { page: 'library' };
  }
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
  /**
   * Shows a part of the main navigation, or another list in the library. However often somebody
   * changes between them, Back leads to the library, and from there out of the app.
   */
  openSection: (route: Exclude<Route, { page: 'reader' }>) => void;
  /** Goes up to a folder above the open one. 0 is the start of the explorer. */
  openCrumb: (length: number) => void;
  /**
   * Shows a place in a book, or with null where the reader was. If a book is open, it takes the
   * place of that one, so Back still leads to where it did before.
   */
  openBookAt: (bookId: string, target: JumpTarget | null) => void;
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
 * What has to wait until the browser has gone back, which takes it a moment. Null while it does not.
 * A new entry before that would be the one that gets removed.
 */
let afterClosing: (() => void)[] | null = null;
/** Comes first, and cannot be cancelled by closing a panel. */
let onArrival: (() => void) | null = null;

function whenClosed(step: () => void): void {
  if (afterClosing) afterClosing.push(step);
  else step();
}

function travelBack(steps: number, arrive: () => void): void {
  if (steps <= 0) {
    arrive();
    return;
  }
  afterClosing = [];
  onArrival = arrive;
  window.history.go(-steps);
}

const depthOf = ({ depth = 0 }: HistoryState) => depth;

const stateFor = (route: Route, depth: number): HistoryState => ({
  ...(depth > 0 && { depth }),
  ...(route.page === 'explorer' && { trail: route.trail }),
});

/** Where Back leads if nobody came from there. */
function parentOf(route: Route): Route {
  if (route.page === 'series' && route.seriesId) return { page: 'series' };
  if (route.page === 'shelves' && route.shelfId) return { page: 'shelves' };
  return { page: 'library' };
}

/** Pages live in the browser history, so browser and Android Back work as expected. */
export const useUiStore = create<UiState>()((set, get) => {
  // Feedback about the previous page would only cover the new one.
  const show = (route: Route) => {
    set({ route, panel: null, lightbox: null, toast: null, ...AT_REST });
    // Going back is different: there, the browser returns to where the page was.
    document.documentElement.scrollTop = 0;
  };
  const push = (route: Route) => {
    const state = stateFor(route, depthOf(readHistoryState()) + 1);
    window.history.pushState(state, '', toHash(route));
    show(route);
  };
  const replace = (route: Route) => {
    const state = stateFor(route, depthOf(readHistoryState()));
    window.history.replaceState(state, '', toHash(route));
    show(route);
  };

  return {
    ...readLocation(null),
    toast: null,
    returnStack: [],
    arrival: null,

    openPage: push,

    openSection: (route) => {
      get().closePanel();
      whenClosed(() => {
        const section = sectionOf(route);
        const isInside = section === sectionOf(get().route);
        const depth = depthOf(readHistoryState());
        if (section === 'library') {
          travelBack(depth, () => {
            // From another section, this leads to the list that was open last.
            if (isInside || sectionOf(get().route) !== 'library') replace(route);
          });
          return;
        }
        travelBack(depth - 1, () => {
          if (depthOf(readHistoryState()) > 0) {
            replace(route);
            return;
          }
          if (sectionOf(get().route) !== 'library') replace({ page: 'library' });
          push(route);
        });
      });
    },

    openCrumb: (length) => {
      const { route } = get();
      if (route.page !== 'explorer' || length >= route.trail.length) return;
      const trail = route.trail.slice(0, length);
      const steps = Math.min(route.trail.length - length, depthOf(readHistoryState()));
      travelBack(steps, () => {
        const { route: arrived } = get();
        if (arrived.page !== 'explorer' || arrived.trail.length !== length) {
          replace({ page: 'explorer', trail });
        }
      });
    },

    openBookAt: (bookId, target) => {
      get().closePanel();
      whenClosed(() => {
        const { route, returnStack } = get();
        if (route.page !== 'reader') push({ page: 'reader', bookId });
        else if (route.bookId !== bookId || target !== null) replace({ page: 'reader', bookId });
        // Unlike a book that is opened anew, a jump needs its way back.
        if (target !== null) set({ returnStack, arrival: { bookId, target } });
      });
    },

    finishArrival: (bookId) => {
      if (get().arrival?.bookId === bookId) set({ arrival: null });
    },

    goBack: () => {
      // With a panel open, the entry before this one is still the same page.
      if (get().panel) get().closePanel();
      whenClosed(() => {
        if (depthOf(readHistoryState()) > 0) window.history.back();
        else replace(parentOf(get().route));
      });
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
  };
});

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
  const arrive = onArrival;
  afterClosing = null;
  onArrival = null;
  arrive?.();
  for (const step of waiting) step();
});
