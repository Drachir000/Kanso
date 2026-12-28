import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import { MemoryDatabase } from '@/adapters/database/web-db';
import { DEFAULT_COMIC_PRESET } from '@/core/comic-settings';
import { DEFAULT_CUSTOM_THEME } from '@/core/themes';
import { DEFAULT_APP_SETTINGS } from '@/core/types';
import { DEFAULT_PRESETS } from '@/core/typography';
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
      customTheme: DEFAULT_CUSTOM_THEME,
      customFonts: [],
      'preset:epub:horizontal': DEFAULT_PRESETS['epub:horizontal'],
      'preset:epub:vertical-rl': DEFAULT_PRESETS['epub:vertical-rl'],
      libraryView: 'grid',
      readingFlow: 'paginated',
      verticalReadingFlow: 'paginated',
      furigana: 'show',
      'preset:comic': DEFAULT_COMIC_PRESET,
      comicReadingModes: {},
      libraryFilters: { format: 'all', status: 'all', language: null, sort: 'added_at' },
      translation: {
        preferredTier: 'native-first',
        provider: 'none',
        targetLanguage: 'en',
        deeplApiKey: '',
        libreTranslateUrl: '',
        libreTranslateApiKey: '',
      },
      tapZones: {
        preset: 'classic',
        custom: { left: 'prev', center: 'hud', right: 'next', top: 'hud', bottom: 'hud' },
      },
      imageDimming: { dimImagesInDarkMode: true, strength: 0.85 },
      brightnessGesture: true,
      volumeKeys: { enabled: false, inverted: false },
      showFooterClock: false,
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

  it('keeps one preset per profile, and repairs only what is broken', async () => {
    const horizontal = { ...DEFAULT_PRESETS['epub:horizontal'], fontSize: 26 };
    await saveSetting('preset:epub:horizontal', horizontal);
    expect(await loadSettings()).toEqual({
      ...DEFAULT_APP_SETTINGS,
      'preset:epub:horizontal': horizontal,
    });

    await db.execute(
      `INSERT INTO app_settings VALUES ('preset:epub:vertical-rl', '{"fontSize":999,"lineHeight":"x","marginTop":8}', 1)`,
    );
    await db.execute(
      `INSERT INTO app_settings VALUES ('customTheme', '{"background":"#123","text":"nope"}', 1)`,
    );
    expect(await loadSettings()).toEqual({
      ...DEFAULT_APP_SETTINGS,
      'preset:epub:horizontal': horizontal,
      'preset:epub:vertical-rl': {
        ...DEFAULT_PRESETS['epub:vertical-rl'],
        fontSize: 40,
        marginTop: 8,
      },
      customTheme: { ...DEFAULT_CUSTOM_THEME, background: '#112233' },
    });
  });
});

describe('settings for reading comfortably', () => {
  it('are stored like all others', async () => {
    const settings = {
      tapZones: {
        preset: 'custom',
        custom: { left: 'none', center: 'hud', right: 'next', top: 'prev', bottom: 'next' },
      },
      imageDimming: { dimImagesInDarkMode: false, strength: 0.7 },
      brightnessGesture: false,
      volumeKeys: { enabled: true, inverted: true },
      showFooterClock: true,
    } as const;
    await saveSetting('tapZones', settings.tapZones);
    await saveSetting('imageDimming', settings.imageDimming);
    await saveSetting('brightnessGesture', settings.brightnessGesture);
    await saveSetting('volumeKeys', settings.volumeKeys);
    await saveSetting('showFooterClock', settings.showFooterClock);
    expect(await loadSettings()).toEqual({ ...DEFAULT_APP_SETTINGS, ...settings });
  });

  it('repairs only what is broken', async () => {
    const stored = {
      tapZones: '{"preset":"diagonal","custom":{"left":"next","top":"explode"}}',
      imageDimming: '{"dimImagesInDarkMode":"yes","strength":0.1}',
      volumeKeys: '{"enabled":true}',
    };
    for (const [key, json] of Object.entries(stored)) {
      await db.execute('INSERT INTO app_settings VALUES (?, ?, 1)', [key, json]);
    }
    expect(await loadSettings()).toEqual({
      ...DEFAULT_APP_SETTINGS,
      tapZones: {
        preset: 'classic',
        custom: { ...DEFAULT_APP_SETTINGS.tapZones.custom, left: 'next' },
      },
      imageDimming: { dimImagesInDarkMode: true, strength: 0.7 },
      volumeKeys: { enabled: true, inverted: false },
    });
  });
});

describe('settings store', () => {
  beforeEach(() => useSettingsStore.getState().hydrate(DEFAULT_APP_SETTINGS));

  describe('for comics', () => {
    const store = () => useSettingsStore.getState();
    const storedKeys = async () =>
      (await db.query<{ key: string }>('SELECT key FROM app_settings ORDER BY key')).map(
        ({ key }) => key,
      );

    it('stores the preset without touching those of ebooks, and the other way round', async () => {
      await store().changeComicPreset({ readingMode: 'webtoon', background: 'theme' });
      expect(await storedKeys()).toEqual(['preset:comic']);
      const comic = { ...DEFAULT_COMIC_PRESET, readingMode: 'webtoon', background: 'theme' };
      expect(await loadSettings()).toEqual({ ...DEFAULT_APP_SETTINGS, 'preset:comic': comic });

      await store().changePreset('epub:horizontal', { fontSize: 20 });
      expect(await loadSettings()).toMatchObject({
        'preset:comic': comic,
        'preset:epub:horizontal': { fontSize: 20 },
        'preset:epub:vertical-rl': DEFAULT_PRESETS['epub:vertical-rl'],
      });
    });

    it('repairs only what is broken', async () => {
      await db.execute(
        `INSERT INTO app_settings VALUES ('preset:comic', '{"fitMode":"huge","coverSolo":false}', 1)`,
      );
      await db.execute(
        `INSERT INTO app_settings VALUES ('comicReadingModes', '{"a":"webtoon","b":"huge"}', 1)`,
      );
      expect(await loadSettings()).toEqual({
        ...DEFAULT_APP_SETTINGS,
        'preset:comic': { ...DEFAULT_COMIC_PRESET, coverSolo: false },
        comicReadingModes: { a: 'webtoon' },
      });
    });

    it('resets the layout of the pages, but not how comics are read', async () => {
      await store().changeComicPreset({ readingMode: 'comic-ltr', fitMode: 'fit-width' });
      await store().resetComicLayout();
      expect((await loadSettings())['preset:comic']).toEqual({
        ...DEFAULT_COMIC_PRESET,
        readingMode: 'comic-ltr',
      });
    });

    it('remembers the mode of single comics, and forgets it again', async () => {
      await store().setComicMode('a', 'webtoon');
      await store().setComicMode('b', 'comic-ltr');
      expect((await loadSettings()).comicReadingModes).toEqual({ a: 'webtoon', b: 'comic-ltr' });
      await store().setComicMode('a', null);
      expect((await loadSettings()).comicReadingModes).toEqual({ b: 'comic-ltr' });
    });
  });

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

  describe('with sliders', () => {
    const store = () => useSettingsStore.getState();
    let execute: MockInstance<MemoryDatabase['execute']>;
    const savesOf = (key: string) =>
      execute.mock.calls.filter(([, params]) => params?.[0] === key).length;

    beforeEach(() => {
      vi.useFakeTimers();
      execute = vi.spyOn(db, 'execute');
    });
    afterEach(() => vi.useRealTimers());

    it('applies every step at once but stores only the last', async () => {
      for (const fontSize of [17, 18, 19]) {
        store().adjustPreset('epub:horizontal', { fontSize });
        expect(store()['preset:epub:horizontal'].fontSize).toBe(fontSize);
        await vi.advanceTimersByTimeAsync(100);
      }
      expect(savesOf('preset:epub:horizontal')).toBe(0);
      await vi.advanceTimersByTimeAsync(300);
      expect(savesOf('preset:epub:horizontal')).toBe(1);
      const stored = await loadSettings();
      expect(stored['preset:epub:horizontal'].fontSize).toBe(19);
      expect(stored['preset:epub:vertical-rl']).toEqual(DEFAULT_PRESETS['epub:vertical-rl']);
    });

    it('stores at once when asked to, and only once', async () => {
      store().adjustPreset('epub:vertical-rl', { marginTop: 40 });
      store().adjust('customTheme', { ...DEFAULT_CUSTOM_THEME, text: '#000000' });
      await store().flush();
      await vi.advanceTimersByTimeAsync(1000);
      expect(savesOf('preset:epub:vertical-rl')).toBe(1);
      expect(savesOf('customTheme')).toBe(1);
      expect((await loadSettings()).customTheme.text).toBe('#000000');
    });

    it('goes back to what is stored if saving fails', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      store().adjustPreset('epub:horizontal', { fontSize: 20 });
      await store().flush();
      execute.mockRejectedValueOnce(new Error('disk full'));
      store().adjustPreset('epub:horizontal', { fontSize: 25 });
      store().adjustPreset('epub:horizontal', { fontSize: 30 });
      await store().flush();
      expect(store()['preset:epub:horizontal'].fontSize).toBe(20);
      expect(store().unsaved).toBe('preset:epub:horizontal');
    });

    it('combines both ways of changing the same preset', async () => {
      store().adjustPreset('epub:horizontal', { fontSize: 22 });
      await store().changePreset('epub:horizontal', { hyphenation: true });
      await vi.advanceTimersByTimeAsync(1000);
      expect(savesOf('preset:epub:horizontal')).toBe(1);
      expect((await loadSettings())['preset:epub:horizontal']).toMatchObject({
        fontSize: 22,
        hyphenation: true,
      });

      await store().resetPreset('epub:horizontal');
      expect(await loadSettings()).toEqual(DEFAULT_APP_SETTINGS);
    });
  });
});
