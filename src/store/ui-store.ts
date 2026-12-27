import { create } from 'zustand';
import type { ImageFile } from '@/core/image-file';

export type Route = { page: 'library' } | { page: 'settings' } | { page: 'reader'; bookId: string };

/** Something that covers the page. Back closes it before it leaves the page. */
export type Panel =
  | { kind: 'toc' }
  | { kind: 'reader-settings' }
  | { kind: 'book-actions'; bookId: string }
  | { kind: 'lightbox' };

export interface Toast {
  id: number;
  message: string;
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
  openPage: (route: Route) => void;
  /** Returns to where the user came from, or to the library after a direct visit. */
  goBack: () => void;
  openPanel: (panel: Panel) => void;
  closePanel: () => void;
  /** Shows an image on the whole screen. It is closed like every other panel. */
  openLightbox: (image: ImageFile) => void;
  showToast: (message: string) => void;
  dismissToast: () => void;
}

/**
 * The history only remembers that there was an image, because it could not hold a large one. So
 * after a reload, or after going forward again, there is none to show.
 */
function readLocation(lightbox: ImageFile | null) {
  const route = readRoute();
  const panel = readHistoryState().panel ?? null;
  if (panel?.kind !== 'lightbox') return { route, panel, lightbox: null };
  return { route, panel: lightbox && panel, lightbox };
}

/** Pages live in the browser history, so browser and Android Back work as expected. */
export const useUiStore = create<UiState>()((set, get) => ({
  ...readLocation(null),
  toast: null,

  openPage: (route) => {
    const state: HistoryState = { openedInApp: true };
    window.history.pushState(state, '', toHash(route));
    // Feedback about the previous page would only cover the new one.
    set({ route, panel: null, lightbox: null, toast: null });
  },

  goBack: () => {
    if (readHistoryState().openedInApp) {
      window.history.back();
      return;
    }
    const route: Route = { page: 'library' };
    window.history.replaceState(null, '', toHash(route));
    set({ route, panel: null, lightbox: null });
  },

  openPanel: (panel) => {
    if (get().panel) return;
    const state: HistoryState = { ...readHistoryState(), panel };
    window.history.pushState(state, '');
    set({ panel });
  },

  closePanel: () => {
    if (!get().panel) return;
    set({ panel: null, lightbox: null });
    window.history.back();
  },

  openLightbox: (image) => {
    if (get().panel) return;
    // Nothing may cover the image, not even feedback about something else.
    set({ lightbox: image, toast: null });
    get().openPanel({ kind: 'lightbox' });
  },

  showToast: (message) => set((state) => ({ toast: { id: (state.toast?.id ?? 0) + 1, message } })),

  dismissToast: () => set({ toast: null }),
}));

window.addEventListener('popstate', () =>
  useUiStore.setState(({ lightbox }) => readLocation(lightbox)),
);
