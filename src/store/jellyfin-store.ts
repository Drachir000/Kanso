import { create } from 'zustand';
import {
  JellyfinError,
  type JellyfinLibrary,
  type JellyfinProblem,
  type JellyfinSort,
} from '@/core/jellyfin';
import {
  connectServer,
  disconnectServer,
  downloadBook,
  findDownloaded,
  listBookLibraries,
  listLibraryItems,
  listServers,
  loadPluginState,
  syncPending,
  syncServer,
  testConnection,
  toggleBookreaderPlugin,
  type Credentials,
  type DownloadPhase,
  type JellyfinAccount,
  type JellyfinBookItem,
  type PluginState,
} from '@/services/jellyfin-service';
import { attempt, notify } from './attempt';
import { describeImport } from './import-message';
import { useLibraryStore } from './library-store';

/** `unknown` is something that does not come from the server. The console says more about it. */
export type ServerProblem = JellyfinProblem | 'unknown';

export type Download = DownloadPhase | { phase: 'waiting' };

/** Something that the reader has asked a server for, in its settings. */
export type ServerCheck =
  | { status: 'running'; message: string }
  | { status: 'done'; message: string }
  | { status: 'failed'; problem: ServerProblem };

interface JellyfinState {
  /** Null until they are loaded. */
  servers: readonly JellyfinAccount[] | null;
  /** By the ID of the server. */
  plugins: Readonly<Record<string, PluginState>>;
  /** The server on the screen. Null if there is none. */
  serverId: string | null;
  /** Null until the server has answered. */
  libraries: readonly JellyfinLibrary[] | null;
  libraryId: string | null;
  sort: JellyfinSort;
  searchTerm: string;
  /** Null until the server has answered. */
  items: readonly JellyfinBookItem[] | null;
  nextIndex: number | null;
  isLoading: boolean;
  /** Why the books on the screen are missing or old. */
  problem: ServerProblem | null;
  /** By `downloadKey()`. They go on when the reader leaves the page. */
  downloads: ReadonlyMap<string, Download>;
  check: ServerCheck | null;
  /** Shows what is new since the last visit. */
  load: () => Promise<void>;
  /** Resolves to what is wrong, or to null if it worked. `renews` is a server that is known. */
  connect: (credentials: Credentials, renews?: string) => Promise<ServerProblem | null>;
  disconnect: (server: JellyfinAccount) => Promise<void>;
  showServer: (serverId: string) => Promise<void>;
  showLibrary: (libraryId: string) => Promise<void>;
  setSort: (sort: JellyfinSort) => Promise<void>;
  setSearchTerm: (searchTerm: string) => void;
  retry: () => Promise<void>;
  loadMore: () => Promise<void>;
  download: (item: JellyfinBookItem) => Promise<void>;
  cancelDownload: (itemId: string) => void;
  testConnection: (serverId: string) => Promise<void>;
  syncNow: (serverId: string) => Promise<void>;
  togglePlugin: (serverId: string, enabled: boolean) => Promise<void>;
  /** What the last check has found does not say much later on. */
  forgetCheck: () => void;
}

const PROBLEM_TEXT: Readonly<Record<ServerProblem, string>> = {
  'no-address': 'That isn’t the address of a server.',
  'not-jellyfin': 'There is no Jellyfin server at this address. Check it, including the port.',
  'wrong-login': 'The username or the password is wrong.',
  'signed-out': 'You aren’t signed in to this server any more.',
  forbidden: 'Your Jellyfin account isn’t allowed to do this.',
  'not-found': 'The server doesn’t have this any more.',
  'server-down': 'The server has a problem at the moment. Try again later.',
  moved: 'The server has moved to another address. Sign in again with the new one.',
  unreachable: 'Couldn’t reach the server. Check your connection, and that the server is on.',
  blocked: 'This browser can’t use the server directly. It works in the Kanso app.',
  timeout: 'The server took too long to answer. Try again.',
  'no-local-access':
    'Kanso isn’t allowed to use your local network. You can allow that in the system settings of the app.',
  unknown: 'Something went wrong. Try again.',
};

/** What went wrong, and what the reader can do about it. Never contains anything they have typed. */
export const describeServerProblem = (problem: ServerProblem): string => PROBLEM_TEXT[problem];

const DOWNLOAD_PROBLEM_TEXT: Partial<Record<ServerProblem, string>> = {
  forbidden:
    'Your Jellyfin account isn’t allowed to download. The owner of the server can change that.',
  'not-found': 'The server doesn’t have this book any more.',
};

export const PLUGIN_MISSING =
  'This server doesn’t have the plugin. Kanso still syncs which books you have finished.';

function problemOf(error: unknown): ServerProblem {
  if (error instanceof JellyfinError) return error.problem;
  console.error('Something about Jellyfin did not work', error);
  return 'unknown';
}

export const downloadKey = (serverId: string, itemId: string): string => `${serverId}/${itemId}`;

const PAGE_SIZE = 60;
const TYPING_DELAY_MS = 300;

const NO_BOOKS = { items: null, nextIndex: null, problem: null } as const;
const NO_SERVER = {
  ...NO_BOOKS,
  serverId: null,
  libraries: null,
  libraryId: null,
  searchTerm: '',
  isLoading: false,
} as const;

/** The servers of the reader, and what is on them. */
export const useJellyfinStore = create<JellyfinState>()((set, get) => {
  /** Answers to older questions are ignored. */
  let latest = 0;
  let latestCheck = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancelling = new Map<string, AbortController>();

  const loadServers = async () => {
    const servers = await listServers();
    const states = servers.map(async ({ id }) => [id, await loadPluginState(id)] as const);
    set({ servers, plugins: Object.fromEntries(await Promise.all(states)) });
    return servers;
  };

  /** Asks for the first books. What is on the screen stays there until the answer arrives. */
  const browse = async (limit = PAGE_SIZE): Promise<void> => {
    clearTimeout(timer);
    const request = (latest += 1);
    const isCurrent = () => request === latest;
    const { serverId, sort, searchTerm } = get();
    if (serverId === null) return;
    set({ isLoading: true });
    try {
      const libraries = get().libraries ?? (await listBookLibraries(serverId));
      if (!isCurrent()) return;
      const { libraryId } = get();
      const library = libraries.find(({ id }) => id === libraryId) ?? libraries[0];
      set({ libraries, libraryId: library?.id ?? null });
      const page = library
        ? await listLibraryItems(serverId, library, { searchTerm, sort, limit })
        : { items: [], nextIndex: null };
      if (isCurrent()) set({ ...page, problem: null });
    } catch (error) {
      if (isCurrent()) set({ problem: problemOf(error) });
    }
    if (isCurrent()) set({ isLoading: false });
  };

  /** Asks for everything again. As many books as before, or the list would jump. */
  const reload = async (): Promise<void> => {
    const { serverId, items } = get();
    if (serverId === null) return;
    const request = (latest += 1);
    set({ isLoading: true });
    try {
      const libraries = await listBookLibraries(serverId);
      if (request !== latest) return;
      set({ libraries });
      await browse(Math.max(PAGE_SIZE, items?.length ?? 0));
    } catch (error) {
      if (request === latest) set({ problem: problemOf(error), isLoading: false });
    }
  };

  const setDownload = (key: string, download: Download | null) => {
    const downloads = new Map(get().downloads);
    if (download) downloads.set(key, download);
    else downloads.delete(key);
    set({ downloads });
  };

  const updateDownloaded = async (serverId: string) => {
    const { items } = get();
    if (get().serverId !== serverId || !items) return;
    const updated = await findDownloaded(serverId, items);
    // Others may be on the screen by now, which already know.
    if (get().items === items) set({ items: updated });
  };

  /** One at a time. Runs in the settings of a server, which show how it went. */
  const runCheck = async (message: string, action: () => Promise<string | null>) => {
    const own = (latestCheck += 1);
    set({ check: { status: 'running', message } });
    let check: ServerCheck | null;
    try {
      const result = await action();
      check = result === null ? null : { status: 'done', message: result };
    } catch (error) {
      check = { status: 'failed', problem: problemOf(error) };
    }
    if (own === latestCheck) set({ check });
    await attempt(loadServers, 'Couldn’t load your servers.');
  };

  return {
    ...NO_SERVER,
    servers: null,
    plugins: {},
    sort: 'title',
    downloads: new Map(),
    check: null,

    load: async () => {
      await attempt(async () => {
        const servers = await loadServers();
        const [first] = servers;
        if (servers.some(({ id }) => id === get().serverId)) await reload();
        else if (first) await get().showServer(first.id);
        else set(NO_SERVER);
      }, 'Couldn’t load your servers.');
    },

    connect: async (credentials, renews) => {
      try {
        const { id } = await connectServer(credentials, renews === undefined ? {} : { renews });
        await loadServers();
        void get().showServer(id);
        // There may be something that this server could not be told before.
        void syncPending();
        return null;
      } catch (error) {
        return problemOf(error);
      }
    },

    disconnect: async ({ id, name }) => {
      for (const [key, controller] of cancelling) {
        if (key.startsWith(`${id}/`)) controller.abort();
      }
      const isDone = await attempt(
        () => disconnectServer(id),
        `Couldn’t disconnect from “${name}”. Try again.`,
      );
      if (isDone) {
        notify(`Disconnected from “${name}”.`);
        latest += 1;
        set(NO_SERVER);
      }
      await get().load();
    },

    showServer: async (serverId) => {
      set({ ...NO_SERVER, serverId });
      await browse();
    },

    showLibrary: async (libraryId) => {
      set({ ...NO_BOOKS, libraryId });
      await browse();
    },

    setSort: async (sort) => {
      set({ ...NO_BOOKS, sort });
      await browse();
    },

    setSearchTerm: (searchTerm) => {
      // The next books would belong to what was typed before.
      set({ searchTerm, nextIndex: null });
      clearTimeout(timer);
      timer = setTimeout(() => void browse(), TYPING_DELAY_MS);
    },

    retry: reload,

    loadMore: async () => {
      const { serverId, libraries, libraryId, sort, searchTerm, nextIndex, isLoading } = get();
      const library = libraries?.find(({ id }) => id === libraryId);
      if (serverId === null || !library || nextIndex === null || isLoading) return;
      const request = (latest += 1);
      set({ isLoading: true });
      try {
        const query = { searchTerm, sort, startIndex: nextIndex, limit: PAGE_SIZE };
        const page = await listLibraryItems(serverId, library, query);
        if (request !== latest) return;
        // Books move to other places in the list if somebody adds one in the meantime.
        const shown = get().items ?? [];
        const known = new Set(shown.map(({ id }) => id));
        const items = [...shown, ...page.items.filter(({ id }) => !known.has(id))];
        set({ items, nextIndex: page.nextIndex, problem: null });
      } catch (error) {
        if (request === latest) set({ problem: problemOf(error) });
      }
      if (request === latest) set({ isLoading: false });
    },

    download: async (item) => {
      const { serverId } = get();
      if (serverId === null) return;
      const key = downloadKey(serverId, item.id);
      if (cancelling.has(key)) return;
      const controller = new AbortController();
      const { signal } = controller;
      cancelling.set(key, controller);
      setDownload(key, { phase: 'waiting' });
      try {
        const result = await downloadBook(serverId, item, {
          signal,
          onProgress: (progress) => {
            if (!signal.aborted) setDownload(key, progress);
          },
        });
        if (result.status === 'added') {
          const { book, isNew } = result;
          await useLibraryStore.getState().welcomeBooks();
          notify(describeImport([{ status: isNew ? 'imported' : 'duplicate', book }]));
        } else if (result.status === 'failed') {
          notify(describeImport([result]));
        }
      } catch (error) {
        const problem = problemOf(error);
        const reason = DOWNLOAD_PROBLEM_TEXT[problem] ?? PROBLEM_TEXT[problem];
        notify(`Couldn’t download “${item.title}”. ${reason}`);
        // The page has a button for that.
        if (problem === 'signed-out' && get().serverId === serverId) set({ problem });
      }
      cancelling.delete(key);
      await attempt(() => updateDownloaded(serverId), 'Couldn’t load your library.');
      setDownload(key, null);
    },

    cancelDownload: (itemId) => {
      const { serverId } = get();
      if (serverId === null) return;
      const key = downloadKey(serverId, itemId);
      cancelling.get(key)?.abort();
      // The request may take a moment to end.
      setDownload(key, null);
    },

    testConnection: (serverId) =>
      runCheck('Testing…', async () => {
        const { libraries } = await testConnection(serverId);
        const count = libraries === 1 ? 'one book library' : `${libraries} book libraries`;
        return `Connected. The server has ${count}.`;
      }),

    syncNow: (serverId) =>
      runCheck('Syncing…', async () => {
        await syncServer(serverId);
        await useLibraryStore.getState().refresh();
        void reload();
        return 'Everything is up to date.';
      }),

    togglePlugin: (serverId, enabled) => {
      const change = (account: JellyfinAccount) =>
        account.id === serverId ? { ...account, bookreaderPluginEnabled: enabled } : account;
      set({ servers: get().servers?.map(change) ?? null });
      return runCheck(enabled ? 'Looking for the plugin…' : 'Saving…', async () => {
        const state = await toggleBookreaderPlugin(serverId, enabled);
        return enabled && state === 'found' ? 'The plugin is there.' : null;
      });
    },

    forgetCheck: () => {
      latestCheck += 1;
      if (get().check) set({ check: null });
    },
  };
});
