// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FileUnavailableError } from '@/adapters/filesystem/types';
import type { LaunchFile } from '@/adapters/native/types';
import type { WatchedFolder } from '@/core/types';
import type * as FolderService from '@/services/folder-service';
import type * as LibraryService from '@/services/library-service';
import type { ImportResult, LibraryBook } from '@/services/library-service';
import { useExplorerStore } from '@/store/explorer-store';
import { openLaunchFile, watchDevice } from '@/store/launch';
import { useLibraryStore } from '@/store/library-store';
import { useUiStore } from '@/store/ui-store';

const folders = vi.hoisted(() => ({
  listFolder: vi.fn<typeof FolderService.listFolder>(),
  listWatchedFolders: vi.fn<typeof FolderService.listWatchedFolders>(),
  addWatchedFolder: vi.fn<typeof FolderService.addWatchedFolder>(),
  removeWatchedFolder: vi.fn(() => Promise.resolve()),
  scanWatchedFolder: vi.fn<typeof FolderService.scanWatchedFolder>(),
  scanAllWatchedFolders: vi.fn<typeof FolderService.scanAllWatchedFolders>(),
  pickFolder: vi.fn<typeof FolderService.pickFolder>(),
  getFolderAccess: vi.fn<typeof FolderService.getFolderAccess>(),
  listLocations: vi.fn<typeof FolderService.listLocations>(),
  requestAllFilesAccess: vi.fn(() => Promise.resolve(false)),
}));
vi.mock('@/services/folder-service', () => folders);
const library = vi.hoisted(() => ({
  importBookFiles: vi.fn<typeof LibraryService.importBookFiles>(),
  listBooks: vi.fn(() => Promise.resolve([])),
}));
vi.mock('@/services/library-service', async (importOriginal) => ({
  ...(await importOriginal<typeof LibraryService>()),
  ...library,
}));
vi.mock('@/services/series-service', () => ({ listSeries: () => Promise.resolve([]) }));
vi.mock('@/services/shelf-service', () => ({ listShelves: () => Promise.resolve([]) }));
const startIndexing = vi.hoisted(() => vi.fn());
vi.mock('@/services/index-service', () => ({ bookIndexer: { start: startIndexing } }));
const device = vi.hoisted(() => ({
  launch: null as ((file: LaunchFile) => void) | null,
  shown: null as (() => void) | null,
  stopped: 0,
}));
vi.mock('@/services/system-service', () => {
  const stop = () => {
    device.stopped += 1;
  };
  return {
    onLaunchFile: (listener: (file: LaunchFile) => void) => {
      device.launch = listener;
      return Promise.resolve(stop);
    },
    onAppShown: (listener: () => void) => {
      device.shown = listener;
      return Promise.resolve(stop);
    },
  };
});

const explorer = () => useExplorerStore.getState();
const ui = () => useUiStore.getState();
const book = (id: string) => ({ id, title: `Book ${id}` }) as LibraryBook;
const imported = (id: string): ImportResult => ({ status: 'imported', book: book(id) });
const file = (name: string) => ({
  name,
  path: `/books/${name}`,
  isDirectory: false,
  size: 1,
  modifiedAt: 1,
});
const manga: WatchedFolder = {
  id: 'f',
  path: '/manga',
  displayName: 'Manga',
  lastScannedAt: null,
};
const scanned = (changes: Partial<FolderService.ScanResult> = {}): FolderService.ScanResult => ({
  results: [],
  unavailable: [],
  isStopped: false,
  isCapped: false,
  ...changes,
});

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, '', '#/');
  useUiStore.setState({ route: { page: 'library' }, panel: null, toast: null });
  useLibraryStore.setState({ activity: null });
  useExplorerStore.setState({
    listing: null,
    selection: new Set(),
    watched: [],
    isScanning: false,
  });
  folders.listWatchedFolders.mockResolvedValue([]);
  folders.listLocations.mockResolvedValue([]);
  folders.getFolderAccess.mockResolvedValue({
    canAskForAllFiles: true,
    hasAllFiles: false,
    canPickFolder: true,
  });
  folders.scanAllWatchedFolders.mockResolvedValue(scanned());
});

describe('a folder', () => {
  it('shows what is in it, and forgets the selection of another one', async () => {
    folders.listFolder.mockResolvedValue([file('a.cbz')]);
    await explorer().openFolder('/books');
    expect(explorer().listing).toEqual({
      path: '/books',
      entries: [file('a.cbz')],
      problem: null,
    });
    explorer().toggle('/books/a.cbz');
    await explorer().openFolder('/books');
    expect(explorer().selection.size).toBe(1);
    await explorer().openFolder('/other');
    expect(explorer().selection.size).toBe(0);
  });

  it.each(['missing', 'no-access'] as const)('says that it is %s', async (reason) => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    folders.listFolder.mockRejectedValue(new FileUnavailableError(reason, '/books'));
    await explorer().openFolder('/books');
    expect(explorer().listing).toMatchObject({ entries: null, problem: reason });
    folders.listFolder.mockRejectedValue(new Error('broken'));
    await explorer().openFolder('/books');
    expect(explorer().listing).toMatchObject({ entries: null, problem: 'unknown' });
  });

  it('does not show up in the place of one that was opened later', async () => {
    let answer: (entries: FolderService.DirectoryEntry[]) => void = () => undefined;
    folders.listFolder.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const slow = explorer().openFolder('/slow');
    folders.listFolder.mockResolvedValue([file('b.cbz')]);
    await explorer().openFolder('/books');
    answer([file('a.cbz')]);
    await slow;
    expect(explorer().listing).toMatchObject({ path: '/books', entries: [file('b.cbz')] });
  });

  it('opens right after it was picked', async () => {
    folders.pickFolder.mockResolvedValue(null);
    await explorer().pickFolder();
    expect(ui().route).toEqual({ page: 'library' });
    const picked = { label: 'Manga', path: 'content://tree/manga' };
    folders.pickFolder.mockResolvedValue(picked);
    await explorer().pickFolder();
    expect(ui().route).toEqual({ page: 'explorer', trail: [picked] });
  });

  it('adds the selected files in one go', async () => {
    folders.listFolder.mockResolvedValue([file('a.cbz'), file('b.cbz'), file('c.cbz')]);
    await explorer().openFolder('/books');
    explorer().toggle('/books/c.cbz');
    explorer().toggle('/books/b.cbz');
    explorer().toggle('/books/a.cbz');
    explorer().toggle('/books/b.cbz');
    library.importBookFiles.mockResolvedValue([imported('a'), imported('c')]);
    await explorer().addSelected();
    expect(library.importBookFiles.mock.calls[0]?.[0].map(({ name }) => name)).toEqual([
      'a.cbz',
      'c.cbz',
    ]);
    expect(explorer().selection.size).toBe(0);
    expect(ui().toast?.message).toBe('Added 2 books.');
    expect(startIndexing).toHaveBeenCalled();
  });
});

describe('a watched folder', () => {
  it('is looked through as soon as it is watched', async () => {
    folders.addWatchedFolder.mockResolvedValue(manga);
    folders.listWatchedFolders.mockResolvedValue([manga]);
    folders.scanWatchedFolder.mockResolvedValue(scanned({ results: [imported('a')] }));
    const crumb = { label: 'Manga', path: '/manga' };
    await explorer().setWatched(crumb, true);
    expect(folders.addWatchedFolder).toHaveBeenCalledWith('/manga', 'Manga');
    expect(folders.scanWatchedFolder.mock.calls[0]?.[0]).toBe('f');
    expect(ui().toast?.message).toBe('Added “Book a”.');

    folders.listWatchedFolders.mockResolvedValue([]);
    await explorer().setWatched(crumb, false);
    expect(folders.removeWatchedFolder).toHaveBeenCalledWith('f');
    expect(folders.scanWatchedFolder).toHaveBeenCalledTimes(1);
  });

  it('says what a scan has found', async () => {
    const tell = async (result: Partial<FolderService.ScanResult>) => {
      folders.scanWatchedFolder.mockResolvedValue(scanned(result));
      await explorer().scanFolder('f');
      return ui().toast?.message;
    };
    expect(await tell({})).toBe('No new books found.');
    expect(await tell({ results: [{ status: 'duplicate', book: book('a') }] })).toBe(
      'No new books found.',
    );
    expect(await tell({ unavailable: ['Manga'] })).toBe('No new books found. Couldn’t open Manga.');
    expect(await tell({ results: [{ status: 'reconnected', book: book('a') }] })).toBe(
      'Found “Book a” again. You can go on where you left off.',
    );
  });
});

describe('what happens outside of the app', () => {
  const launched = (changes: Partial<LaunchFile> = {}): LaunchFile => ({
    name: 'a.epub',
    path: 'content://downloads/1',
    storageKind: 'saf_uri',
    ...changes,
  });

  it('opens a file that another app hands over, also while others are being added', async () => {
    library.importBookFiles.mockResolvedValue([imported('a')]);
    useLibraryStore.setState({ activity: 'Adding books…' });
    const opening = openLaunchFile(launched());
    await new Promise((resolve) => setTimeout(resolve));
    expect(library.importBookFiles).not.toHaveBeenCalled();
    useLibraryStore.setState({ activity: null });
    await opening;
    expect(ui().route).toEqual({ page: 'reader', bookId: 'a' });
    // Access ends soon, so this one has to be copied.
    expect(library.importBookFiles.mock.calls[0]?.[0][0]).toMatchObject({
      externalPath: 'content://downloads/1',
      staysAccessible: false,
    });

    library.importBookFiles.mockResolvedValue([{ status: 'duplicate', book: book('b') }]);
    await openLaunchFile(launched({ path: '/sdcard/b.epub', storageKind: 'external' }));
    expect(ui().route).toEqual({ page: 'reader', bookId: 'b' });
    expect(library.importBookFiles.mock.calls[1]?.[0][0]).toMatchObject({ staysAccessible: true });
  });

  it('says why such a file cannot be opened', async () => {
    library.importBookFiles.mockResolvedValue([
      { status: 'failed', filename: 'a.epub', reason: 'damaged' },
    ]);
    await openLaunchFile(launched());
    expect(ui()).toMatchObject({
      route: { page: 'library' },
      toast: { message: '“a.epub” is damaged and can’t be opened.' },
    });
  });

  it('looks for new books at the start and later, but not all the time, or in a book', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(10_000_000);
    const scans = () => folders.scanAllWatchedFolders.mock.calls.length;
    folders.scanAllWatchedFolders.mockResolvedValue(scanned({ results: [imported('a')] }));
    const stop = watchDevice();
    await vi.waitFor(() => expect(ui().toast?.message).toBe('Added “Book a”.'));
    device.shown?.();
    expect(scans()).toBe(1);

    now.mockReturnValue(10_100_000);
    useUiStore.setState({ route: { page: 'reader', bookId: 'a' }, toast: null });
    device.shown?.();
    expect(scans()).toBe(1);
    // A scan that has already started stops, too.
    expect(folders.scanAllWatchedFolders.mock.calls[0]?.[0]?.shouldStop?.()).toBe(true);

    useUiStore.setState({ route: { page: 'library' } });
    folders.scanAllWatchedFolders.mockResolvedValue(scanned({ unavailable: ['Manga'] }));
    device.shown?.();
    await vi.waitFor(() => expect(scans()).toBe(2));
    await vi.waitFor(() => expect(explorer().isScanning).toBe(false));
    // Nobody asked for it, so there is nothing to say without new books.
    expect(ui().toast).toBeNull();
    stop();
    await vi.waitFor(() => expect(device.stopped).toBe(2));
    now.mockRestore();
  });
});
