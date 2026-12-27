import { create } from 'zustand';

export type Page = 'library' | 'settings';

const PAGE_HASHES: Readonly<Record<Page, string>> = { library: '#/', settings: '#/settings' };

function readPage(): Page {
  return window.location.hash === PAGE_HASHES.settings ? 'settings' : 'library';
}

interface UiState {
  page: Page;
  openPage: (page: Page) => void;
  /** Returns to where the user came from, or to the library after a direct visit. */
  goBack: () => void;
}

/** Pages live in the browser history, so browser and Android Back work as expected. */
export const useUiStore = create<UiState>()((set) => ({
  page: readPage(),

  openPage: (page) => {
    window.history.pushState({ openedInApp: true }, '', PAGE_HASHES[page]);
    set({ page });
  },

  goBack: () => {
    const state: unknown = window.history.state;
    if (typeof state === 'object' && state !== null && 'openedInApp' in state) {
      window.history.back();
      return;
    }
    window.history.replaceState(null, '', PAGE_HASHES.library);
    set({ page: 'library' });
  },
}));

window.addEventListener('popstate', () => useUiStore.setState({ page: readPage() }));
