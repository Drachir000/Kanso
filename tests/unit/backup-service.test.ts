import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import type { SQLValue } from '@/adapters/database/types';
import { MemoryDatabase } from '@/adapters/database/web-db';
import { DEFAULT_APP_SETTINGS } from '@/core/types';
import { DEFAULT_PRESETS } from '@/core/typography';
import { parseBackup, type KansoBackup } from '@/core/backup-schema';
import {
  createBookmark,
  createHighlight,
  listAllHighlights,
  updateHighlight,
} from '@/services/annotation-service';
import {
  BackupUnreadableError,
  createBackupJson,
  exportBackup,
  inspectBackupJson,
  pickBackup,
  restoreBackupJson,
} from '@/services/backup-service';
import { listAllGlossaryEntries, pinToGlossary } from '@/services/glossary-service';
import { getBookById, listBooks } from '@/services/library-service';
import { loadStandaloneBooks } from '@/services/library-records';
import { getProgress, saveProgress, setReadStatus } from '@/services/progress-service';
import {
  assignBookToNamedSeries,
  assignBookToSeries,
  findSeries,
  listSeries,
  renameSeries,
} from '@/services/series-service';
import { loadSettings, saveSetting } from '@/services/settings-service';
import { addBookToShelf, createShelf, listShelves } from '@/services/shelf-service';
import { listSessions } from '@/services/stats-service';
import { listSavedVocab, saveWord } from '@/services/vocab-service';
import { createTestAdapters, type TestAdapters } from '../helpers/test-adapters';

const current = vi.hoisted((): { adapters: unknown } => ({ adapters: undefined }));
vi.mock('@/adapters', () => ({ getAdapters: () => current.adapters }));

const SECRETS = ['jellyfin-token-4711', 'deepl-key-4712:fx', 'libre-key-4713'];

interface Device {
  db: MemoryDatabase;
  adapters: TestAdapters;
}
const devices: Device[] = [];

/** A device of its own. From then on, all services work with it. */
async function newDevice(): Promise<Device> {
  const db = new MemoryDatabase();
  await db.init();
  await runMigrations(db);
  const device = { db, adapters: createTestAdapters(db) };
  devices.push(device);
  use(device);
  return device;
}
const use = ({ adapters }: Device) => {
  current.adapters = adapters;
};
const database = () => (current.adapters as TestAdapters).database;

/** The same `name` stands for the same file on every device. */
async function addBook(id: string, name: string, format = 'epub'): Promise<void> {
  await database().execute(
    `INSERT INTO books (id, file_hash, file_path, storage_kind, format, title, sort_title, added_at)
     VALUES (?, ?, ?, 'internal', ?, ?, ?, 1)`,
    [id, `hash of ${name}`, `/data/${id}/${name}`, format, name, name.toLowerCase()],
  );
}

const TABLES = [
  'books',
  'series',
  'shelves',
  'book_shelves',
  'progress',
  'bookmarks',
  'highlights',
  'series_glossary',
  'saved_vocab',
  'reading_sessions',
  'app_settings',
  'jellyfin_servers',
  'watched_folders',
];
/** Everything there is, to compare it with later. The time of a setting does not matter. */
async function snapshot(): Promise<Record<string, unknown[]>> {
  const entries: [string, unknown[]][] = [];
  for (const table of TABLES) {
    const rows = await database().query(`SELECT * FROM ${table} ORDER BY 1, 2`);
    entries.push([
      table,
      table === 'app_settings'
        ? rows.map((row) => ({ ...(row as object), updated_at: undefined }))
        : rows,
    ]);
  }
  return Object.fromEntries(entries);
}

const place = (percent: number) => ({
  locationCfi: `epubcfi(/6/4!/4/2/1:${percent})`,
  chapterIndex: 2,
  charOffset: percent * 10,
  scrollFraction: 0.25,
  percent,
});
const at = (time: string) => vi.setSystemTime(new Date(`2026-12-${time}Z`));
const addSession = (id: string, bookId: string, startedAt: number) =>
  database().execute(
    `INSERT INTO reading_sessions (id, book_id, started_at, ended_at, duration_ms)
     VALUES (?, ?, ?, ?, ?)`,
    [id, bookId, startedAt, startedAt + 60_000, 60_000] satisfies SQLValue[],
  );

/** A phone with two volumes, a comic and a bit of everything. */
async function fillPhone(): Promise<Device> {
  const phone = await newDevice();
  at('10T10:00');
  await addBook('phone-1', 'Tide 1');
  await addBook('phone-2', 'Tide 2');
  await addBook('phone-c', 'Comic', 'cbz');
  await addBook('phone-s', 'Alone 3');
  const series = await assignBookToNamedSeries('phone-1', 'Tide', 1);
  await assignBookToSeries('phone-2', series, 2.5);
  await renameSeries(series, 'The Tide');
  await database().execute(
    `INSERT INTO app_settings (key, value_json, updated_at) VALUES ('standaloneBooks', ?, 1)`,
    [JSON.stringify(['phone-s'])],
  );
  await saveProgress('phone-1', place(40));
  await saveProgress('phone-c', { pageIndex: 7, scrollFraction: 0, percent: 100 });
  await setReadStatus('phone-s', 'finished');
  await createBookmark({
    bookId: 'phone-1',
    locationCfi: 'cfi-a',
    chapterTitle: 'One',
    label: 'x',
  });
  await createBookmark({ bookId: 'phone-c', pageIndex: 3, chapterTitle: '' });
  await createHighlight({
    bookId: 'phone-1',
    cfiRange: 'range-a',
    chapterIndex: 2,
    chapterTitle: 'Two',
    selectedText: 'lantern',
    color: 'blue',
    note: 'Ask about this',
  });
  const shelf = await createShelf('Favourites');
  await createShelf('Empty');
  await addBookToShelf('phone-1', shelf.id);
  await pinToGlossary({
    seriesId: series,
    term: 'Aki',
    definition: 'Keeper',
    sourceBookId: 'phone-1',
  });
  await saveWord({ word: '灯台', meaning: 'lighthouse', bookId: 'phone-1', bookTitle: 'Tide 1' });
  await saveWord({ word: 'loose', meaning: 'without a book' });
  await addSession('session-1', 'phone-1', 1000);

  await saveSetting('theme', 'oled');
  await saveSetting('tapZones', {
    preset: 'custom',
    custom: { left: 'next', center: 'hud', right: 'none', top: 'prev', bottom: 'next' },
  });
  await saveSetting('comicReadingModes', { 'phone-c': 'manga-rtl', 'long-gone': 'webtoon' });
  await saveSetting('translation', {
    ...DEFAULT_APP_SETTINGS.translation,
    deeplApiKey: SECRETS[1] ?? '',
    libreTranslateApiKey: SECRETS[2] ?? '',
  });
  await database().execute(
    `INSERT INTO jellyfin_servers (id, name, base_url, user_id, username, access_token, device_id, created_at)
     VALUES ('s', 'Home', 'https://media.example', 'u', 'reader', ?, 'device', 1)`,
    [SECRETS[0] ?? ''],
  );
  return phone;
}

/** Another device with the same files, except for the second volume. */
async function newDesktop(): Promise<Device> {
  const desktop = await newDevice();
  await addBook('desk-1', 'Tide 1');
  await addBook('desk-c', 'Comic', 'cbz');
  await addBook('desk-s', 'Alone 3');
  return desktop;
}

const parsed = (json: string): KansoBackup => {
  const result = parseBackup(json);
  if (!result.valid) throw new Error(result.detail);
  return result.backup;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(async () => {
  vi.useRealTimers();
  for (const { db } of devices.splice(0)) await db.close();
});

describe('a backup', () => {
  it('names books by their file, and never by ids or paths', async () => {
    await fillPhone();
    const json = await createBackupJson();
    expect(json).not.toContain('phone-');
    expect(json).not.toContain('/data/');
    const backup = parsed(json);
    expect(backup.books.map(({ fileHash }) => fileHash).sort()).toEqual([
      'hash of Alone 3',
      'hash of Comic',
      'hash of Tide 1',
      'hash of Tide 2',
    ]);
    expect(backup.settings.comicReadingModes).toEqual({ 'hash of Comic': 'manga-rtl' });
    expect(backup.series).toMatchObject([{ name: 'The Tide', autoDetected: false }]);
    expect(backup.series[0]?.aliases).toHaveLength(1);
  });

  it('has no secrets in it, nor anything else about servers', async () => {
    await fillPhone();
    // They are really there.
    const everything = JSON.stringify(await snapshot());
    for (const secret of SECRETS) expect(everything).toContain(secret);
    const json = await createBackupJson();
    for (const secret of SECRETS) expect(json).not.toContain(secret);
    expect(json).not.toMatch(/jellyfin|media\.example|token|api_?key|deepl|libre/i);
  });

  it('is saved under the date of today', async () => {
    const { adapters } = await fillPhone();
    vi.setSystemTime(new Date(2026, 11, 28, 14, 30, 5));
    expect(await exportBackup()).toBe('kanso-backup-2026-12-28.json');
    expect(adapters.nativeHooks.exportTextFile).toHaveBeenCalledWith({
      text: await createBackupJson(),
      filename: 'kanso-backup-2026-12-28.json',
      alternativeFilename: 'kanso-backup-2026-12-28-143005.json',
      mimeType: 'application/json',
    });
  });

  it('works for an empty library, too', async () => {
    await newDevice();
    const json = await createBackupJson();
    expect(await inspectBackupJson(json)).toMatchObject({ valid: true, bookCount: 0 });
    await expect(restoreBackupJson(json, { includeSettings: false })).resolves.toMatchObject({
      matchedBooks: 0,
    });
  });
});

describe('looking into a backup', () => {
  it('says what would arrive on this device, and changes nothing', async () => {
    await fillPhone();
    await createBookmark({ bookId: 'phone-2', locationCfi: 'cfi-b', chapterTitle: '' });
    const json = await createBackupJson();
    const { adapters } = await newDesktop();
    const before = await snapshot();
    adapters.fileSystem.nextBackup = { name: 'b.json', bytes: new TextEncoder().encode(json) };
    expect(await pickBackup()).toBe(json);
    expect(await inspectBackupJson(json)).toEqual({
      valid: true,
      exportedAt: expect.stringMatching(/^2026-12-10T10:00/) as string,
      bookCount: 4,
      matchedLocalBooks: 3,
      unmatchedBooks: ['Tide 2'],
      progressCount: 2,
      bookmarkCount: 2,
      highlightCount: 1,
      glossaryCount: 1,
      vocabCount: 2,
      sessionCount: 1,
      shelfCount: 2,
      hasSettings: true,
    });
    expect(await snapshot()).toEqual(before);
  });

  it('is fine with nothing being picked', async () => {
    await newDevice();
    expect(await pickBackup()).toBeNull();
  });
});

describe('restoring on another device', () => {
  it('brings everything to the books that are there', async () => {
    await fillPhone();
    const json = await createBackupJson();
    await newDesktop();
    expect(await restoreBackupJson(json, { includeSettings: true })).toEqual({
      matchedBooks: 3,
      unmatchedBooks: ['Tide 2'],
      progress: 2,
      bookmarks: 2,
      highlights: 1,
      glossary: 1,
      vocab: 2,
      sessions: 1,
      skippedGlossary: 0,
    });

    const books = await listBooks();
    // No row without a file.
    expect(books.map(({ id }) => id).sort()).toEqual(['desk-1', 'desk-c', 'desk-s']);
    expect(await getProgress('desk-1')).toEqual({
      bookId: 'desk-1',
      ...place(40),
      pageIndex: 0,
      updatedAt: new Date('2026-12-10T10:00Z').getTime(),
    });
    expect(await getBookById('desk-1')).toMatchObject({ readStatus: 'reading', seriesIndex: 1 });
    expect(await getBookById('desk-c')).toMatchObject({ readStatus: 'finished', percent: 100 });
    expect(await getBookById('desk-s')).toMatchObject({ readStatus: 'finished', seriesId: null });
    expect(await loadStandaloneBooks()).toEqual(['desk-s']);

    const [series] = await listSeries();
    expect(series).toMatchObject({ name: 'The Tide', autoDetected: false });
    expect(series?.volumes.map(({ id }) => id)).toEqual(['desk-1']);
    // New volumes with the old name go there as well.
    expect(await findSeries('Tide', 'epub')).toBe(series?.id);
    expect(await listAllGlossaryEntries()).toMatchObject([
      { seriesId: series?.id, term: 'Aki', sourceBookId: 'desk-1' },
    ]);

    const shelves = await listShelves();
    expect(shelves.map(({ name }) => name)).toEqual(['Favourites', 'Empty']);
    expect((await getBookById('desk-1'))?.shelfIds).toEqual([shelves[0]?.id]);
    expect(await listAllHighlights()).toMatchObject([
      { bookId: 'desk-1', color: 'blue', note: 'Ask about this', selectedText: 'lantern' },
    ]);
    expect((await listSavedVocab()).map(({ word, bookId }) => [word, bookId])).toEqual(
      expect.arrayContaining([
        ['灯台', 'desk-1'],
        ['loose', null],
      ]),
    );
    expect(await listSessions()).toMatchObject([{ bookId: 'desk-1', durationMs: 60_000 }]);

    const settings = await loadSettings();
    expect(settings.theme).toBe('oled');
    expect(settings.tapZones.custom).toMatchObject({ left: 'next', right: 'none' });
    expect(settings.comicReadingModes).toEqual({ 'desk-c': 'manga-rtl' });
  });

  it('changes nothing when it is done twice', async () => {
    await fillPhone();
    const json = await createBackupJson();
    await newDesktop();
    await restoreBackupJson(json, { includeSettings: true });
    const once = await snapshot();
    at('20T10:00');
    expect(await restoreBackupJson(json, { includeSettings: true })).toMatchObject({
      progress: 0,
      bookmarks: 0,
      highlights: 0,
      glossary: 0,
      vocab: 0,
      sessions: 0,
    });
    expect(await snapshot()).toEqual(once);
  });

  it('changes nothing on the device that it comes from', async () => {
    await fillPhone();
    const json = await createBackupJson();
    const before = await snapshot();
    await restoreBackupJson(json, { includeSettings: false });
    expect(await snapshot()).toEqual(before);
    expect(parsed(await createBackupJson())).toEqual(parsed(json));
  });

  it('links what was left over once the missing book is there', async () => {
    await fillPhone();
    await saveWord({ word: '潮', meaning: 'tide', bookId: 'phone-2', bookTitle: 'Tide 2' });
    const json = await createBackupJson();
    await newDesktop();
    await restoreBackupJson(json, { includeSettings: false });
    await addBook('desk-2', 'Tide 2');
    expect(await restoreBackupJson(json, { includeSettings: false })).toMatchObject({
      unmatchedBooks: [],
      vocab: 0,
    });
    expect((await listSavedVocab()).find(({ word }) => word === '潮')?.bookId).toBe('desk-2');
    const [series] = await listSeries();
    expect(series?.volumes.map(({ id, seriesIndex }) => [id, seriesIndex])).toEqual([
      ['desk-1', 1],
      ['desk-2', 2.5],
    ]);
  });

  it('restores hundreds of rows', async () => {
    await fillPhone();
    for (let page = 0; page < 450; page += 1) {
      await createBookmark({ bookId: 'phone-c', pageIndex: 10 + page, chapterTitle: '' });
    }
    const json = await createBackupJson();
    await newDesktop();
    expect(await restoreBackupJson(json, { includeSettings: false })).toMatchObject({
      bookmarks: 452,
    });
  });
});

describe('what both devices have', () => {
  it('keeps the latest position, together with its status', async () => {
    await fillPhone();
    const json = await createBackupJson();
    await newDesktop();
    at('09T10:00');
    await saveProgress('desk-1', place(10));
    at('11T10:00');
    await saveProgress('desk-c', { pageIndex: 2, scrollFraction: 0, percent: 20 });
    expect(await restoreBackupJson(json, { includeSettings: false })).toMatchObject({
      progress: 1,
    });
    expect(await getProgress('desk-1')).toMatchObject({ percent: 40 });
    expect(await getProgress('desk-c')).toMatchObject({ percent: 20, pageIndex: 2 });
    expect(await getBookById('desk-c')).toMatchObject({
      readStatus: 'reading',
      lastOpenedAt: new Date('2026-12-11T10:00Z').getTime(),
    });
  });

  it('keeps the latest note of a highlight, and takes no bookmark twice', async () => {
    await fillPhone();
    const json = await createBackupJson();
    await newDesktop();
    at('09T10:00');
    const same = {
      bookId: 'desk-1',
      cfiRange: 'range-a',
      chapterIndex: 2,
      chapterTitle: 'Two',
      selectedText: 'lantern',
    };
    const own = await createHighlight({ ...same, color: 'amber', note: 'old' });
    await createBookmark({ bookId: 'desk-1', locationCfi: 'cfi-a', chapterTitle: 'One' });
    expect(await restoreBackupJson(json, { includeSettings: false })).toMatchObject({
      highlights: 1,
      bookmarks: 1,
    });
    expect(await listAllHighlights()).toMatchObject([
      { id: own.id, color: 'blue', note: 'Ask about this' },
    ]);

    at('12T10:00');
    await updateHighlight(own.id, { note: 'newer' });
    await restoreBackupJson(json, { includeSettings: false });
    expect(await listAllHighlights()).toMatchObject([{ id: own.id, note: 'newer' }]);
  });

  it('uses shelves and series with the same name', async () => {
    await fillPhone();
    const json = await createBackupJson();
    await newDesktop();
    const shelf = await createShelf('FAVOURITES');
    const series = await assignBookToNamedSeries('desk-1', 'the tide', 7);
    await restoreBackupJson(json, { includeSettings: false });
    expect((await listShelves()).map(({ name }) => name)).toEqual(['FAVOURITES', 'Empty']);
    expect(await getBookById('desk-1')).toMatchObject({
      shelfIds: [shelf.id],
      seriesId: series,
      // The reader has decided that on this device.
      seriesIndex: 7,
    });
    expect(await listSeries()).toHaveLength(1);
    expect(await listAllGlossaryEntries()).toMatchObject([{ seriesId: series }]);
  });

  it('puts the glossary into the series of the volumes, whatever it is called here', async () => {
    await fillPhone();
    const json = await createBackupJson();
    await newDesktop();
    const series = await assignBookToNamedSeries('desk-1', 'Gezeiten', 1);
    await restoreBackupJson(json, { includeSettings: false });
    expect((await listSeries()).map(({ name }) => name)).toEqual(['Gezeiten']);
    expect(await listAllGlossaryEntries()).toMatchObject([{ seriesId: series }]);
  });

  it('replaces a series that was only detected, and removes it if nothing is left', async () => {
    await fillPhone();
    const json = await createBackupJson();
    const { db } = await newDesktop();
    await db.execute(
      `INSERT INTO series (id, name, sort_name, auto_detected, created_at, updated_at)
       VALUES ('auto', 'Tide Novel', 'tide novel', 1, 1, 1)`,
    );
    await db.execute("UPDATE books SET series_id = 'auto', series_index = 9 WHERE id = 'desk-1'");
    await restoreBackupJson(json, { includeSettings: false });
    expect((await listSeries()).map(({ name }) => name)).toEqual(['The Tide']);
    expect(await getBookById('desk-1')).toMatchObject({ seriesIndex: 1 });
  });

  it('leaves out a glossary whose series is not here, and says so', async () => {
    await fillPhone();
    const json = await createBackupJson();
    await newDevice();
    expect(await restoreBackupJson(json, { includeSettings: false })).toMatchObject({
      matchedBooks: 0,
      glossary: 0,
      skippedGlossary: 1,
      vocab: 2,
    });
    expect(await listSeries()).toEqual([]);
    expect(await listShelves()).toHaveLength(2);
  });
});

describe('settings', () => {
  it('only arrive if the reader wants them', async () => {
    await fillPhone();
    const json = await createBackupJson();
    await newDesktop();
    await saveSetting('theme', 'sepia');
    await restoreBackupJson(json, { includeSettings: false });
    expect(await loadSettings()).toEqual({ ...DEFAULT_APP_SETTINGS, theme: 'sepia' });
  });

  it('never touch servers, keys, folders or fonts of this device', async () => {
    await fillPhone();
    await saveSetting('preset:epub:horizontal', {
      ...DEFAULT_PRESETS['epub:horizontal'],
      fontFamily: 'custom:font-on-the-phone',
      fontSize: 27,
    });
    const json = await createBackupJson();
    const { db } = await newDesktop();
    const own = { ...DEFAULT_APP_SETTINGS.translation, deeplApiKey: 'my own key' };
    await saveSetting('translation', own);
    await saveSetting('preset:epub:horizontal', {
      ...DEFAULT_PRESETS['epub:horizontal'],
      fontFamily: 'literata',
    });
    await saveSetting('comicReadingModes', { 'desk-other': 'webtoon' });
    await db.execute(
      `INSERT INTO jellyfin_servers (id, name, base_url, user_id, username, access_token, device_id, created_at)
       VALUES ('d', 'Desk', 'https://desk.example', 'u', 'reader', 'desk token', 'device', 1)`,
    );
    await db.execute(
      "INSERT INTO watched_folders (id, path, display_name) VALUES ('w', '/books', 'Books')",
    );
    const { jellyfin_servers, watched_folders } = await snapshot();
    const { translation } = await loadSettings();
    await restoreBackupJson(json, { includeSettings: true });
    expect(await snapshot()).toMatchObject({ jellyfin_servers, watched_folders });
    const settings = await loadSettings();
    expect(settings.translation).toEqual(translation);
    expect(settings['preset:epub:horizontal']).toMatchObject({
      fontFamily: 'literata',
      fontSize: 27,
    });
    expect(settings.comicReadingModes).toEqual({
      'desk-other': 'webtoon',
      'desk-c': 'manga-rtl',
    });
  });
});

describe('a file that cannot be used', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it.each<[string, (json: string) => string, string]>([
    ['is cut off', (json) => json.slice(0, -40), 'damaged'],
    ['is something else', () => '{"name":"kanso"}', 'damaged'],
    [
      'has one bad row at the very end',
      (json) => json.replace(/"durationMs": \d+/, '"durationMs": "long"'),
      'damaged',
    ],
    [
      'comes from a newer version',
      (json) => json.replace('"version": 1', '"version": 9'),
      'newer-version',
    ],
  ])('changes nothing if it %s', async (_name, spoil, problem) => {
    await fillPhone();
    const json = await createBackupJson();
    const spoiled = spoil(json);
    expect(spoiled).not.toBe(json);
    await newDesktop();
    const before = await snapshot();
    expect(await inspectBackupJson(spoiled)).toEqual({ valid: false, problem });
    const restoring = restoreBackupJson(spoiled, { includeSettings: true });
    await expect(restoring).rejects.toBeInstanceOf(BackupUnreadableError);
    await expect(restoring).rejects.toMatchObject({ problem });
    expect(await snapshot()).toEqual(before);
  });

  it('leaves nothing behind if the database fails in the middle', async () => {
    await fillPhone();
    const json = await createBackupJson();
    const { db } = await newDesktop();
    const before = await snapshot();
    const execute = db.execute.bind(db);
    vi.spyOn(db, 'execute').mockImplementation((statement, params) =>
      statement.includes('INTO saved_vocab')
        ? Promise.reject(new Error('disk full'))
        : execute(statement, params),
    );
    await expect(restoreBackupJson(json, { includeSettings: true })).rejects.toThrow('disk full');
    expect(await snapshot()).toEqual(before);
  });
});
