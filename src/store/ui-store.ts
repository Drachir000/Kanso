import { create } from 'zustand';

export type Route = { page: 'library' } | { page: 'settings' } | { page: 'reader'; bookId: string };

/** Something that covers the page. Back closes it before it leaves the page. */
export type Panel =
  { kind: 'toc' } | { kind: 'reading-options' } | { kind: 'book-actions'; bookId: string };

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
  toast: Toast | null;
  openPage: (route: Route) => void;
  /** Returns to where the user came from, or to the library after a direct visit. */
  goBack: () => void;
  openPanel: (panel: Panel) => void;
  closePanel: () => void;
  showToast: (message: string) => void;
  dismissToast: () => void;
}

const readLocation = () => ({ route: readRoute(), panel: readHistoryState().panel ?? null });

/** Pages live in the browser history, so browser and Android Back work as expected. */
export const useUiStore = create<UiState>()((set, get) => ({
  ...readLocation(),
  toast: null,

  openPage: (route) => {
    const state: HistoryState = { openedInApp: true };
    window.history.pushState(state, '', toHash(route));
    // Feedback about the previous page would only cover the new one.
    set({ route, panel: null, toast: null });
  },

  goBack: () => {
    if (readHistoryState().openedInApp) {
      window.history.back();
      return;
    }
    const route: Route = { page: 'library' };
    window.history.replaceState(null, '', toHash(route));
    set({ route, panel: null });
  },

  openPanel: (panel) => {
    if (get().panel) return;
    const state: HistoryState = { ...readHistoryState(), panel };
    window.history.pushState(state, '');
    set({ panel });
  },

  closePanel: () => {
    if (!get().panel) return;
    set({ panel: null });
    window.history.back();
  },

  showToast: (message) => set((state) => ({ toast: { id: (state.toast?.id ?? 0) + 1, message } })),

  dismissToast: () => set({ toast: null }),
}));

window.addEventListener('popstate', () => useUiStore.setState(readLocation()));
