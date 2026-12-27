import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import { MemoryDatabase } from '@/adapters/database/web-db';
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
    expect(await loadSettings()).toEqual({ theme: 'paper', libraryView: 'grid' });
  });

  it('stores and overwrites values', async () => {
    await saveSetting('theme', 'sepia');
    await saveSetting('theme', 'oled');
    expect(await loadSettings()).toEqual({ theme: 'oled', libraryView: 'grid' });
    expect(await db.query('SELECT key, value_json FROM app_settings')).toEqual([
      { key: 'theme', value_json: '"oled"' },
    ]);
  });

  it.each(['not json', '"neon"', '42', 'null'])('ignores the invalid value %j', async (json) => {
    await db.execute("INSERT INTO app_settings VALUES ('theme', ?, 1)", [json]);
    expect(await loadSettings()).toEqual({ theme: 'paper', libraryView: 'grid' });
  });

  it('keeps settings independent of each other', async () => {
    await saveSetting('libraryView', 'list');
    await db.execute("INSERT INTO app_settings VALUES ('theme', 'broken', 1)");
    expect(await loadSettings()).toEqual({ theme: 'paper', libraryView: 'list' });
  });
});

describe('settings store', () => {
  beforeEach(() => useSettingsStore.getState().hydrate({ theme: 'paper', libraryView: 'grid' }));

  it('saves a new theme', async () => {
    await useSettingsStore.getState().setTheme('dark');
    expect(useSettingsStore.getState()).toMatchObject({ theme: 'dark', saveFailed: false });
    expect(await loadSettings()).toEqual({ theme: 'dark', libraryView: 'grid' });
  });

  it('restores the previous theme and says so when saving fails', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(db, 'execute').mockRejectedValue(new Error('disk full'));

    await useSettingsStore.getState().setTheme('dark');
    expect(useSettingsStore.getState()).toMatchObject({ theme: 'paper', saveFailed: true });
    expect(logged).toHaveBeenCalled();
  });
});
