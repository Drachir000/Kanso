// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { DatabaseOpenError } from '@/adapters/database/types';
import { DEFAULT_APP_SETTINGS } from '@/core/types';
import type * as AppStartup from '@/services/app-startup';
import type * as FolderService from '@/services/folder-service';
import type * as JellyfinService from '@/services/jellyfin-service';
import type * as LibraryService from '@/services/library-service';
import type * as SystemService from '@/services/system-service';
import { useSettingsStore } from '@/store/settings-store';
import { useUiStore } from '@/store/ui-store';

const startApp = vi.hoisted(() => vi.fn<typeof AppStartup.startApp>());
vi.mock('@/services/app-startup', async (importOriginal) => ({
  ...(await importOriginal<typeof AppStartup>()),
  startApp,
}));
vi.mock('@/services/library-service', async (importOriginal) => ({
  ...(await importOriginal<typeof LibraryService>()),
  listBooks: () => Promise.resolve([]),
}));
const system = vi.hoisted(() => ({
  isAndroid: () => false,
  applySystemBarsTheme: vi.fn(() => Promise.resolve()),
  onAppHidden: vi.fn<(listener: () => void) => Promise<() => void>>(() =>
    Promise.resolve(() => undefined),
  ),
  onAppShown: vi.fn<(listener: () => void) => Promise<() => void>>(() =>
    Promise.resolve(() => undefined),
  ),
  onLaunchFile: vi.fn<typeof SystemService.onLaunchFile>(() => Promise.resolve(() => undefined)),
}));
vi.mock('@/services/system-service', () => system);
vi.mock('@/services/folder-service', async (importOriginal) => ({
  ...(await importOriginal<typeof FolderService>()),
  listWatchedFolders: () => Promise.resolve([]),
  scanAllWatchedFolders: () =>
    Promise.resolve({ results: [], unavailable: [], isStopped: false, isCapped: false }),
}));
const syncPending = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('@/services/jellyfin-service', async (importOriginal) => ({
  ...(await importOriginal<typeof JellyfinService>()),
  syncPending,
  listServers: () => Promise.resolve([]),
}));
const saveSetting = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('@/services/series-service', () => ({ listSeries: () => Promise.resolve([]) }));
vi.mock('@/services/stats-service', () => ({
  getReadingStatsSummary: () =>
    Promise.resolve({
      totalMs: 0,
      sessionCount: 0,
      counts: { unread: 0, reading: 0, finished: 0 },
      books: [],
    }),
  getBookReadingTimeMs: () => Promise.resolve(0),
}));
vi.mock('@/services/shelf-service', () => ({ listShelves: () => Promise.resolve([]) }));
vi.mock('@/services/settings-service', () => ({ saveSetting }));
vi.mock('@/services/dictionary-service', () => ({
  dictionaryService: { listPacks: () => Promise.resolve([]) },
}));

beforeEach(() => {
  saveSetting.mockClear();
  document.documentElement.removeAttribute('style');
  window.history.replaceState(null, '', '#/');
  useUiStore.setState({ route: { page: 'library' }, panel: null });
  delete document.documentElement.dataset.theme;
});

describe('App', () => {
  it('shows the library and applies the saved theme', async () => {
    startApp.mockResolvedValue({
      settings: { ...DEFAULT_APP_SETTINGS, theme: 'sepia' },
      savesData: true,
    });
    render(<App />);
    await screen.findByRole('heading', { name: 'Library' });
    await screen.findByText('Your library is empty');
    expect(document.documentElement.dataset.theme).toBe('sepia');

    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Warm Sepia' }).checked).toBe(true);
  });

  it('colours everything like the theme, down to the system bars', async () => {
    const customTheme = {
      background: '#102030',
      text: '#eeeeee',
      link: '#88bbff',
      highlight: '#554400',
    };
    startApp.mockResolvedValue({
      settings: { ...DEFAULT_APP_SETTINGS, theme: 'oled', customTheme },
      savesData: true,
    });
    render(<App />);
    await screen.findByRole('heading', { name: 'Library' });
    const { style, dataset } = document.documentElement;
    expect(style.getPropertyValue('--kanso-bg')).toBe('#000000');
    expect(style.colorScheme).toBe('dark');

    await act(() => useSettingsStore.getState().change('theme', 'custom'));
    expect(dataset.theme).toBe('custom');
    expect(style.getPropertyValue('--kanso-bg')).toBe('#102030');
    expect(style.getPropertyValue('--kanso-text')).toBe('#eeeeee');
    expect(system.applySystemBarsTheme).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'custom', isDark: true }),
    );
  });

  it('syncs what is left from earlier at the start, and whenever it comes back', async () => {
    startApp.mockResolvedValue({ settings: DEFAULT_APP_SETTINGS, savesData: true });
    syncPending.mockClear();
    render(<App />);
    await screen.findByRole('heading', { name: 'Library' });
    await vi.waitFor(() => expect(syncPending).toHaveBeenCalledTimes(1));
    system.onAppShown.mock.lastCall?.[0]();
    expect(syncPending).toHaveBeenCalledTimes(2);
  });

  it('asks for a server if there is none yet', async () => {
    startApp.mockResolvedValue({ settings: DEFAULT_APP_SETTINGS, savesData: true });
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: 'Jellyfin' }));
    expect(window.location.hash).toBe('#/jellyfin');
    const signIn = await screen.findByRole<HTMLButtonElement>('button', { name: 'Sign in' });
    expect(signIn.disabled).toBe(true);
    await userEvent.type(screen.getByLabelText('Server address'), 'nas.local');
    screen.getByText(/isn’t encrypted/);
    await userEvent.type(screen.getByLabelText('Username'), 'me');
    expect(signIn.disabled).toBe(false);
  });

  it('saves waiting changes when the app is left', async () => {
    startApp.mockResolvedValue({ settings: DEFAULT_APP_SETTINGS, savesData: true });
    render(<App />);
    await screen.findByRole('heading', { name: 'Library' });
    act(() => useSettingsStore.getState().adjustPreset('epub:horizontal', { fontSize: 20 }));
    expect(saveSetting).not.toHaveBeenCalled();
    system.onAppHidden.mock.lastCall?.[0]();
    expect(saveSetting).toHaveBeenCalledWith(
      'preset:epub:horizontal',
      expect.objectContaining({ fontSize: 20 }),
    );
  });

  it.each([
    [new DatabaseOpenError('in-use', 'x'), 'Kanso is open in another tab'],
    [new DatabaseOpenError('newer-version', 'x'), 'This library needs a newer Kanso'],
    [new Error('disk I/O error'), 'Kanso couldn’t open your library'],
  ])('explains the startup failure "%s"', async (error, title) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    startApp.mockRejectedValue(error);
    render(<App />);
    await screen.findByRole('heading', { name: title });
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    // An empty library here would look like data loss.
    expect(screen.queryByText('Your library is empty')).toBeNull();
  });
});
