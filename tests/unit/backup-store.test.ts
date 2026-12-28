// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APP_SETTINGS } from '@/core/types';
import type * as BackupService from '@/services/backup-service';
import { useBackupStore } from '@/store/backup-store';
import { describeMissingBooks, describeRestore } from '@/store/restore-message';
import { useSettingsStore } from '@/store/settings-store';
import { useUiStore } from '@/store/ui-store';

const services = vi.hoisted(() => ({
  exportBackup: vi.fn<() => Promise<string>>(),
  pickBackup: vi.fn<() => Promise<string | null>>(),
  inspectBackupJson: vi.fn(),
  restoreBackupJson: vi.fn(),
  loadSettings: vi.fn(),
  saveSetting: vi.fn(() => Promise.resolve()),
}));
vi.mock('@/services/backup-service', () => {
  class ExportUnavailableError extends Error {}
  return { ...services, ExportUnavailableError };
});
vi.mock('@/services/settings-service', () => services);
vi.mock('@/services/font-service', () => ({}));
vi.mock('@/store/library-store', () => ({
  useLibraryStore: { getState: () => ({ hydrate: vi.fn(), refresh: () => Promise.resolve() }) },
}));
vi.mock('@/store/stats-store', () => ({
  useStatsStore: { getState: () => ({ load: () => Promise.resolve() }) },
}));
vi.mock('@/store/vocab-store', () => ({ useVocabStore: { getState: () => ({ items: null }) } }));

const NOTHING: BackupService.RestoreSummary = {
  matchedBooks: 1,
  unmatchedBooks: [],
  progress: 0,
  bookmarks: 0,
  highlights: 0,
  glossary: 0,
  vocab: 0,
  sessions: 0,
  skippedGlossary: 0,
};
const store = () => useBackupStore.getState();
const message = () => useUiStore.getState().toast?.message;
const panel = () => useUiStore.getState().panel;
const closed = () =>
  new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  useBackupStore.setState({ isBusy: false, picked: null });
  useUiStore.setState({ panel: null, toast: null });
  useSettingsStore.getState().hydrate(DEFAULT_APP_SETTINGS);
  services.pickBackup.mockResolvedValue('{}');
  services.inspectBackupJson.mockResolvedValue({ valid: true });
  services.restoreBackupJson.mockResolvedValue(NOTHING);
});

describe('exporting', () => {
  it('says where the file is, and saves what a slider has just changed first', async () => {
    services.exportBackup.mockImplementation(() => {
      expect(services.saveSetting).toHaveBeenCalledWith('theme', 'oled');
      return Promise.resolve('Documents/Kanso/kanso-backup-2026-12-28.json');
    });
    useSettingsStore.getState().adjust('theme', 'oled');
    await store().exportAll();
    expect(message()).toContain('Saved as Documents/Kanso/kanso-backup-2026-12-28.json.');
    expect(store().isBusy).toBe(false);
  });

  it('explains why it did not work', async () => {
    const { ExportUnavailableError } = await import('@/services/backup-service');
    services.exportBackup.mockRejectedValueOnce(new ExportUnavailableError());
    await store().exportAll();
    expect(message()).toBe('Saving files requires Android 11.');
    services.exportBackup.mockRejectedValueOnce(new Error('disk full'));
    await store().exportAll();
    expect(message()).toBe('Couldn’t save the backup.');
    expect(store().isBusy).toBe(false);
  });
});

describe('restoring', () => {
  it('asks first, and does nothing if no file was picked or if it is unusable', async () => {
    services.pickBackup.mockResolvedValueOnce(null);
    await store().pick();
    expect(panel()).toBeNull();
    services.inspectBackupJson.mockResolvedValueOnce({ valid: false, problem: 'damaged' });
    await store().pick();
    expect(panel()).toBeNull();
    expect(message()).toContain('isn’t a Kanso backup');
    await store().pick();
    expect(panel()).toEqual({ kind: 'restore-backup' });
    expect(message()).toBeUndefined();
    expect(services.restoreBackupJson).not.toHaveBeenCalled();
    const closing = closed();
    useUiStore.getState().closePanel();
    await closing;
  });

  it('applies the settings at once, but only if the reader wants them', async () => {
    services.loadSettings.mockResolvedValue({ ...DEFAULT_APP_SETTINGS, theme: 'sepia' });
    for (const includeSettings of [false, true]) {
      await store().pick();
      const closing = closed();
      await store().restore({ includeSettings });
      await closing;
      expect(services.restoreBackupJson).toHaveBeenLastCalledWith('{}', { includeSettings });
      expect(useSettingsStore.getState().theme).toBe(includeSettings ? 'sepia' : 'paper');
      expect(panel()).toBeNull();
      expect(store().picked).toBeNull();
    }
  });

  it('keeps the dialog open if it fails, so that it can be tried again', async () => {
    await store().pick();
    services.restoreBackupJson.mockRejectedValueOnce(new Error('disk full'));
    await store().restore({ includeSettings: false });
    expect(message()).toBe('Couldn’t restore the backup. Nothing was changed.');
    expect(panel()).toEqual({ kind: 'restore-backup' });
    expect(store()).toMatchObject({ isBusy: false, picked: { json: '{}' } });
  });
});

describe('the messages', () => {
  it.each([
    [{}, 'Restored. There was nothing new in this backup.'],
    [{ bookmarks: 1 }, 'Restored 1 bookmark.'],
    [
      { progress: 2, highlights: 1, vocab: 12 },
      'Restored 2 reading positions, 1 highlight and 12 saved words.',
    ],
    [{ glossary: 1, sessions: 3 }, 'Restored 1 glossary entry and 3 reading sessions.'],
  ])('about %j', (changes, text) => expect(describeRestore({ ...NOTHING, ...changes })).toBe(text));

  it('about books that are missing', () => {
    expect(describeMissingBooks([])).toBeNull();
    expect(describeMissingBooks(['a'])).toBe('1 book in this backup isn’t on this device yet.');
    expect(describeMissingBooks(['a', 'b'])).toBe(
      '2 books in this backup aren’t on this device yet.',
    );
  });
});
