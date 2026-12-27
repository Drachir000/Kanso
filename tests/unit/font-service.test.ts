import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import { MemoryDatabase } from '@/adapters/database/web-db';
import type { CustomFont } from '@/core/fonts';
import { DEFAULT_APP_SETTINGS } from '@/core/types';
import { deleteFont, FontLoader, importFont } from '@/services/font-service';
import { loadSettings, saveSetting } from '@/services/settings-service';
import { useSettingsStore } from '@/store/settings-store';
import {
  createSyntheticOtf,
  createSyntheticTtf,
  createSyntheticWoff2,
} from '../fixtures/synthetic-font';
import { createTestAdapters, type TestAdapters } from '../helpers/test-adapters';

const current = vi.hoisted((): { adapters: unknown } => ({ adapters: undefined }));
vi.mock('@/adapters', () => ({ getAdapters: () => current.adapters }));

let db: MemoryDatabase;
let adapters: TestAdapters;
const files = () => [...adapters.fileSystem.files.keys()];

beforeEach(async () => {
  vi.stubGlobal('location', { origin: 'http://app.test' });
  db = new MemoryDatabase();
  await db.init();
  await runMigrations(db);
  adapters = createTestAdapters(db);
  current.adapters = adapters;
});

afterEach(() => {
  vi.unstubAllGlobals();
  return db.close();
});

async function pick(name: string, bytes: Uint8Array, existing: readonly CustomFont[] = []) {
  adapters.fileSystem.nextFont = { name, bytes };
  return importFont(existing);
}

async function imported(name: string, bytes: Uint8Array, existing?: readonly CustomFont[]) {
  const result = await pick(name, bytes, existing);
  if (result.status !== 'imported') throw new Error(`Not imported: ${JSON.stringify(result)}`);
  return result;
}

describe('importing a font', () => {
  it.each([
    ['ttf', createSyntheticTtf()],
    ['otf', createSyntheticOtf()],
    ['woff2', createSyntheticWoff2()],
  ])('stores a .%s file unchanged and lists it', async (format, bytes) => {
    // The name does not matter, only the content.
    const { font } = await imported('My-Font.bin', bytes);
    expect(font).toMatchObject({ displayName: 'My Font', format, isVariable: false });
    expect(font.filePath).toBe(`fonts/${font.id}.${format}`);
    expect(adapters.fileSystem.files.get(font.filePath)).toEqual(bytes);
    expect((await loadSettings()).customFonts).toEqual([font]);
  });

  it('rejects files that are not fonts, without storing anything', async () => {
    const ttf = createSyntheticTtf();
    for (const bytes of [
      new Uint8Array(),
      new TextEncoder().encode('plain text'),
      ttf.subarray(0, 300),
    ]) {
      expect(await pick('fake.ttf', bytes)).toEqual({ status: 'failed', reason: 'invalid' });
    }
    expect(files()).toEqual([]);
    expect((await loadSettings()).customFonts).toEqual([]);
  });

  it('rejects fonts that the browser refuses', async () => {
    vi.stubGlobal(
      'FontFace',
      class {
        load = () => Promise.reject(new SyntaxError('OTS parsing error'));
      },
    );
    const result = await pick('damaged.ttf', createSyntheticTtf());
    expect(result).toEqual({ status: 'failed', reason: 'invalid' });
    expect(files()).toEqual([]);
  });

  it('does nothing when cancelled', async () => {
    expect(await importFont([])).toEqual({ status: 'cancelled' });
  });

  it('adds the same font only once', async () => {
    const first = await imported('a.ttf', createSyntheticTtf());
    const other = await imported('b.woff2', createSyntheticWoff2(), first.customFonts);
    const again = await imported('copy.ttf', createSyntheticTtf(), other.customFonts);
    expect(again.font).toEqual(first.font);
    expect(again.customFonts).toHaveLength(2);
    expect(files()).toHaveLength(2);
  });

  it('leaves no file behind if the list cannot be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(db, 'execute').mockRejectedValueOnce(new Error('disk full'));
    const result = await pick('a.ttf', createSyntheticTtf());
    expect(result).toEqual({ status: 'failed', reason: 'not-saved' });
    expect(files()).toEqual([]);
  });
});

describe('deleting a font', () => {
  async function setUp() {
    const { font, customFonts } = await imported('a.ttf', createSyntheticTtf());
    const settings = {
      ...DEFAULT_APP_SETTINGS,
      customFonts,
      'preset:epub:horizontal': {
        ...DEFAULT_APP_SETTINGS['preset:epub:horizontal'],
        fontFamily: `custom:${font.id}`,
        fontSize: 21,
      },
      'preset:epub:vertical-rl': {
        ...DEFAULT_APP_SETTINGS['preset:epub:vertical-rl'],
        fontFamily: 'mincho',
      },
    };
    for (const key of ['preset:epub:horizontal', 'preset:epub:vertical-rl'] as const) {
      await saveSetting(key, settings[key]);
    }
    return { font, settings };
  }

  it('removes its file and resets only the presets that use it', async () => {
    const { font, settings } = await setUp();
    await deleteFont(font, settings);
    expect(files()).toEqual([]);
    const stored = await loadSettings();
    expect(stored.customFonts).toEqual([]);
    expect(stored['preset:epub:horizontal']).toMatchObject({
      fontFamily: 'publisher',
      fontSize: 21,
    });
    expect(stored['preset:epub:vertical-rl'].fontFamily).toBe('mincho');
  });

  it('changes nothing at all if it cannot be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { font, settings } = await setUp();
    useSettingsStore.getState().hydrate(settings);
    // The list is written first, the preset second.
    const execute = db.execute.bind(db);
    let writes = 0;
    vi.spyOn(db, 'execute').mockImplementation((...args) => {
      writes += 1;
      return writes === 2 ? Promise.reject(new Error('disk full')) : execute(...args);
    });
    await useSettingsStore.getState().deleteFont(font);
    expect(await loadSettings()).toEqual(settings);
    expect(useSettingsStore.getState()).toMatchObject({ ...settings, unsaved: 'customFonts' });
    expect(files()).toHaveLength(1);
  });
});

describe('loading fonts', () => {
  let live: Set<string>;

  beforeEach(() => {
    live = new Set();
    let count = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const url = `blob:http://app.test/${(count += 1)}`;
      live.add(url);
      return url;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void live.delete(url));
  });

  it('creates one address per font and frees it when the font or the book is gone', async () => {
    const a = await imported('a.ttf', createSyntheticTtf());
    const b = await imported('b.woff2', createSyntheticWoff2(), a.customFonts);
    const loader = new FontLoader();
    const css = await loader.load(b.customFonts);
    expect(css).toContain(`font-family: 'kanso-font-${a.font.id}'`);
    expect(css).toContain('url("blob:http://app.test/1") format("truetype")');
    expect(css).toContain('url("blob:http://app.test/2") format("woff2")');
    expect(await loader.load(b.customFonts)).toBe(css);
    expect(live.size).toBe(2);

    expect(await loader.load(a.customFonts)).not.toContain(b.font.id);
    await vi.waitFor(() => expect([...live]).toEqual(['blob:http://app.test/1']));
    loader.close();
    await vi.waitFor(() => expect(live.size).toBe(0));
  });

  it('goes on without a font whose file is gone', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { font, customFonts } = await imported('a.ttf', createSyntheticTtf());
    adapters.fileSystem.files.clear();
    expect(await new FontLoader().load(customFonts)).not.toContain(font.id);
    expect(logged).toHaveBeenCalled();
  });
});
