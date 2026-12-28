// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DictionarySettings } from '@/components/settings/DictionarySettings';
import { ReadingControls } from '@/components/settings/ReadingControls';
import { TranslationSettings } from '@/components/settings/TranslationSettings';
import type { DictPack } from '@/core/dictionary';
import { DEFAULT_TRANSLATION_SETTINGS } from '@/core/translation';
import type * as SystemService from '@/services/system-service';
import { usePackStore } from '@/store/pack-store';
import { useSettingsStore } from '@/store/settings-store';
import { useTranslationStore } from '@/store/translation-store';

const { isAndroid, listPacks, togglePack, testConnection } = vi.hoisted(() => ({
  isAndroid: vi.fn(),
  listPacks: vi.fn(),
  togglePack: vi.fn(),
  testConnection: vi.fn(),
}));
vi.mock('@/services/system-service', async (importOriginal) => ({
  ...(await importOriginal<typeof SystemService>()),
  isAndroid,
}));
vi.mock('@/services/dictionary-service', () => ({ dictionaryService: { listPacks, togglePack } }));
vi.mock('@/services/translation-service', () => ({ testConnection, translatePassage: vi.fn() }));
vi.mock('@/services/settings-service', () => ({ saveSetting: () => Promise.resolve() }));

const PACK: DictPack = {
  id: 'jmdict-test',
  name: 'Japanese Test',
  language: 'ja',
  version: '2026-01-02',
  attribution: 'Written for tests',
  entryCount: 1234,
  kanjiCount: 0,
  fileSize: 2_000_000,
  enabled: true,
  importedAt: 1,
};
const translation = () => useSettingsStore.getState().translation;

beforeEach(() => {
  isAndroid.mockReturnValue(false);
  listPacks.mockResolvedValue([PACK]);
  togglePack.mockResolvedValue(undefined);
  useSettingsStore.setState({ translation: DEFAULT_TRANSLATION_SETTINGS });
  usePackStore.setState(usePackStore.getInitialState());
  useTranslationStore.setState(useTranslationStore.getInitialState());
});
afterEach(cleanup);

it('lets only Android choose between other apps and Kanso', async () => {
  const { unmount } = render(<TranslationSettings />);
  expect(screen.queryByRole('radio', { name: 'Inside Kanso' })).toBeNull();
  unmount();

  isAndroid.mockReturnValue(true);
  render(<TranslationSettings />);
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Apps on this device' }).checked).toBe(
    true,
  );
  await userEvent.click(screen.getByRole('radio', { name: 'Inside Kanso' }));
  expect(translation().preferredTier).toBe('in-app');
});

it('never shows a key, and keeps those of both services', async () => {
  render(<TranslationSettings />);
  await userEvent.click(screen.getByRole('radio', { name: 'DeepL API Free' }));
  const key = screen.getByLabelText<HTMLInputElement>('API key');
  expect(key.type).toBe('password');
  await userEvent.type(key, 'secret:fx');

  await userEvent.click(screen.getByRole('radio', { name: 'LibreTranslate' }));
  const optional = screen.getByLabelText<HTMLInputElement>('API key (optional)');
  expect(optional.type).toBe('password');
  expect(optional.value).toBe('');
  expect(translation()).toMatchObject({ provider: 'libretranslate', deeplApiKey: 'secret:fx' });
  expect(document.body.textContent).not.toContain('secret:fx');
});

it('warns about addresses that are not encrypted, and forgets an old test result', async () => {
  testConnection.mockResolvedValue({
    status: 'translated',
    provider: 'libretranslate',
    translatedText: 'Hello',
  });
  render(<TranslationSettings />);
  await userEvent.click(screen.getByRole('radio', { name: 'LibreTranslate' }));
  const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Test connection' });
  expect(button.disabled).toBe(true);

  const address = screen.getByLabelText('Server address');
  await userEvent.type(address, 'http://192.168.1.20:5000');
  expect(screen.queryByText(/isn’t encrypted/)).not.toBeNull();
  await userEvent.click(button);
  await waitFor(() => {
    expect(screen.getByRole('status').textContent).toBe('LibreTranslate works: “Hello”');
  });

  await userEvent.clear(address);
  await userEvent.type(address, 'https://translate.example.org');
  expect(screen.queryByText(/isn’t encrypted/)).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('');
});

it('lists dictionaries with what they contain and where they come from', async () => {
  render(<DictionarySettings />);
  const row = await screen.findByRole('article', { name: 'Japanese Test' });
  expect(row.textContent).toContain('Japanese · 1,234 words · 2.0 MB · 2026-01-02');
  expect(row.textContent).toContain('Written for tests');

  listPacks.mockResolvedValue([{ ...PACK, enabled: false }]);
  await userEvent.click(screen.getByRole('switch', { name: 'Japanese Test' }));
  expect(togglePack).toHaveBeenCalledExactlyOnceWith('jmdict-test', false);
  await waitFor(() => {
    expect(screen.getByRole<HTMLInputElement>('switch').checked).toBe(false);
  });
});

it('offers the volume keys only where Kanso can see them', async () => {
  const volumeKeys = () => useSettingsStore.getState().volumeKeys;
  useSettingsStore.setState({ volumeKeys: { enabled: false, inverted: false } });
  const { unmount } = render(<ReadingControls />);
  expect(screen.queryByRole('switch', { name: /volume/i })).toBeNull();
  unmount();

  isAndroid.mockReturnValue(true);
  render(<ReadingControls />);
  expect(screen.queryByRole('switch', { name: 'Invert volume keys' })).toBeNull();
  await userEvent.click(screen.getByRole('switch', { name: 'Turn pages with the volume keys' }));
  expect(volumeKeys()).toEqual({ enabled: true, inverted: false });
  expect(screen.queryByText(/^Volume down is the next page/)).not.toBeNull();
  await userEvent.click(screen.getByRole('switch', { name: 'Invert volume keys' }));
  expect(volumeKeys()).toEqual({ enabled: true, inverted: true });
  expect(screen.queryByText(/^Volume up is the next page/)).not.toBeNull();
});
