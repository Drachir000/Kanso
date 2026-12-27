import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import { MemoryDatabase } from '@/adapters/database/web-db';
import { DEFAULT_APP_SETTINGS } from '@/core/types';
import { loadSettings, saveSetting } from '@/services/settings-service';
import { useSettingsStore } from '@/store/settings-store';

const adapters = vi.hoisted((): { database: unknown } => ({ database: undefined }));
vi.mock('@/adapters', () => ({ getAdapters: () => adapters }));

let db: MemoryDatabase;

beforeEach(async () => {
  db = new MemoryDatabase();
  await db.init();
  await runMigrations(db);
  adapters.database = db;
});

afterEach(() => db.close());

describe('settings service', () => {
  it('returns defaults for an empty database', async () => {
    expect(await loadSettings()).toEqual({
      theme: 'paper',
      libraryView: 'grid',
      readingFlow: 'paginated',
      verticalReadingFlow: 'paginated',
      furigana: 'show',
    });
  });

  it('stores and overwrites values', async () => {
    await saveSetting('theme', 'sepia');
    await saveSetting('theme', 'oled');
    expect(await loadSettings()).toEqual({ ...DEFAULT_APP_SETTINGS, theme: 'oled' });
    expect(await db.query('SELECT key, value_json FROM app_settings')).toEqual([
      { key: 'theme', value_json: '"oled"' },
    ]);
  });

  it.each(['not json', '"neon"', '42', 'null'])('ignores the invalid value %j', async (json) => {
    for (const key of Object.keys(DEFAULT_APP_SETTINGS)) {
      await db.execute('INSERT INTO app_settings VALUES (?, ?, 1)', [key, json]);
    }
    expect(await loadSettings()).toEqual(DEFAULT_APP_SETTINGS);
  });

  it('stores how the reader wants to read', async () => {
    await saveSetting('readingFlow', 'scrolled');
    await saveSetting('furigana', 'dim');
    expect(await loadSettings()).toEqual({
      ...DEFAULT_APP_SETTINGS,
      readingFlow: 'scrolled',
      furigana: 'dim',
    });
    await saveSetting('verticalReadingFlow', 'scrolled');
    await saveSetting('readingFlow', 'paginated');
    await saveSetting('furigana', 'hide');
    expect(await loadSettings()).toEqual({
      ...DEFAULT_APP_SETTINGS,
      verticalReadingFlow: 'scrolled',
      furigana: 'hide',
    });
  });

  it('keeps settings independent of each other', async () => {
    await saveSetting('libraryView', 'list');
    await db.execute("INSERT INTO app_settings VALUES ('theme', 'broken', 1)");
    expect(await loadSettings()).toEqual({ ...DEFAULT_APP_SETTINGS, libraryView: 'list' });
  });
});

describe('settings store', () => {
  beforeEach(() => useSettingsStore.getState().hydrate(DEFAULT_APP_SETTINGS));

  it('saves a new theme', async () => {
    await useSettingsStore.getState().change('theme', 'dark');
    expect(useSettingsStore.getState()).toMatchObject({ theme: 'dark', unsaved: null });
    expect(await loadSettings()).toEqual({ ...DEFAULT_APP_SETTINGS, theme: 'dark' });
  });

  it('restores the previous theme and says so when saving fails', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(db, 'execute').mockRejectedValue(new Error('disk full'));

    await useSettingsStore.getState().change('theme', 'dark');
    expect(useSettingsStore.getState()).toMatchObject({ theme: 'paper', unsaved: 'theme' });
    expect(logged).toHaveBeenCalled();
  });

  it('keeps a newer choice when saving an older one fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(db, 'execute').mockRejectedValueOnce(new Error('disk full'));

    const { change } = useSettingsStore.getState();
    await Promise.all([change('furigana', 'dim'), change('furigana', 'hide')]);
    expect(useSettingsStore.getState().furigana).toBe('hide');
    expect((await loadSettings()).furigana).toBe('hide');
  });
});
