import { describe, expect, it } from 'vitest';
import { bookmarkKey, mergeRows, takesSeriesFromBackup, vocabKey } from '@/core/backup-merge';
import {
  BACKUP_SETTING_KEYS,
  KansoBackupV1Schema,
  parseBackup,
  type KansoBackup,
} from '@/core/backup-schema';
import { backupFileNames } from '@/core/file-name';
import { DEFAULT_APP_SETTINGS } from '@/core/types';

const EMPTY: KansoBackup = {
  version: 1,
  exportedAt: '2026-12-28T20:00:00.000Z',
  appVersion: '0.1.0',
  books: [],
  series: [],
  shelves: [],
  bookShelves: [],
  progress: [],
  bookmarks: [],
  highlights: [],
  seriesGlossary: [],
  savedVocab: [],
  readingSessions: [],
  settings: {},
};
const PROGRESS = {
  fileHash: 'hash',
  locationCfi: null,
  chapterIndex: 0,
  charOffset: 0,
  pageIndex: 3,
  scrollFraction: 0,
  percent: 12.5,
  updatedAt: 5,
};
const parse = (changes: object) => parseBackup(JSON.stringify({ ...EMPTY, ...changes }));

describe('the format', () => {
  it('accepts a backup, also with the mark that some editors put in front', () => {
    expect(parse({ progress: [PROGRESS] })).toEqual({
      valid: true,
      backup: { ...EMPTY, progress: [PROGRESS] },
    });
    expect(parseBackup(`\uFEFF${JSON.stringify(EMPTY)}`).valid).toBe(true);
  });

  it.each<[string, object]>([
    ['a missing list', { bookmarks: undefined }],
    ['a list that is none', { bookmarks: {} }],
    ['a position beyond the end', { progress: [{ ...PROGRESS, percent: 101 }] }],
    ['a time in words', { progress: [{ ...PROGRESS, updatedAt: 'yesterday' }] }],
    ['no hash', { progress: [{ ...PROGRESS, fileHash: '' }] }],
    ['an unknown field', { progress: [{ ...PROGRESS, filePath: '/sdcard/a.epub' }] }],
    ['an unknown list', { jellyfinServers: [] }],
    ['an unknown setting', { settings: { translation: {} } }],
    ['a date in another format', { exportedAt: '28.12.2026' }],
    ['no version', { version: undefined }],
    ['an old version that never existed', { version: 0 }],
  ])('refuses %s', (_name, changes) =>
    expect(parse(changes)).toMatchObject({ valid: false, problem: 'damaged' }),
  );

  it.each(['', 'null', '[]', '"text"', '{"version":1', 'PK\u0003\u0004'])(
    'refuses %j, which is no backup at all',
    (json) => expect(parseBackup(json)).toMatchObject({ valid: false, problem: 'damaged' }),
  );

  it('tells a newer version from a damaged file', () => {
    expect(parse({ version: 2, anything: 'new' })).toMatchObject({
      valid: false,
      problem: 'newer-version',
    });
  });

  it('says where the problem is', () => {
    const parsed = parse({ progress: [PROGRESS, { ...PROGRESS, percent: -1 }] });
    expect(parsed).toMatchObject({
      detail: expect.stringContaining('progress.1.percent') as string,
    });
  });

  it('knows every setting except those that have secrets or belong to a device', () => {
    const left = Object.keys(DEFAULT_APP_SETTINGS).filter(
      (key) => !(BACKUP_SETTING_KEYS as readonly string[]).includes(key),
    );
    expect(left.sort()).toEqual(['customFonts', 'translation']);
    const settings = Object.fromEntries(
      BACKUP_SETTING_KEYS.map((key) => [key, DEFAULT_APP_SETTINGS[key]]),
    );
    expect(KansoBackupV1Schema.parse({ ...EMPTY, settings }).settings).toEqual(settings);
  });

  it('is named after the day, and after the time if there is another one', () => {
    expect(backupFileNames(new Date(2026, 0, 5, 9, 3, 7))).toEqual({
      filename: 'kanso-backup-2026-01-05.json',
      alternativeFilename: 'kanso-backup-2026-01-05-090307.json',
    });
  });
});

describe('merging rows', () => {
  interface Row {
    id: string;
    bookId: string;
    locationCfi: string | null;
    pageIndex: number | null;
    note?: string;
  }
  const row = (id: string, pageIndex: number, note?: string): Row => ({
    id,
    bookId: 'b',
    locationCfi: null,
    pageIndex,
    ...(note !== undefined && { note }),
  });
  const longer = (here: Row, there: Row) =>
    (there.note?.length ?? 0) > (here.note?.length ?? 0) ? { ...here, note: there.note } : null;

  it('adds what is new, by id and by place', () => {
    const merged = mergeRows(
      [row('1', 1), row('2', 2)],
      [row('1', 9), row('x', 2), row('y', 3)],
      bookmarkKey,
    );
    expect(merged).toEqual({ added: [row('y', 3)], changed: [] });
  });

  it('improves rows without changing their id', () => {
    const merged = mergeRows([row('1', 1, 'a')], [row('x', 1, 'abc')], bookmarkKey, longer);
    expect(merged).toEqual({ added: [], changed: [row('1', 1, 'abc')] });
  });

  it('takes a row only once, even if the file has it twice', () => {
    const incoming = [row('x', 1, 'a'), row('x', 1, 'abc'), row('z', 1, 'ab')];
    const merged = mergeRows([], incoming, bookmarkKey, longer);
    expect(merged).toEqual({ added: [row('x', 1, 'abc')], changed: [] });
  });

  it('changes nothing the second time', () => {
    const incoming = [row('x', 1, 'abc'), row('y', 2)];
    const first = mergeRows([row('1', 1, 'a')], incoming, bookmarkKey, longer);
    const after = [...first.changed, ...first.added];
    expect(mergeRows(after, incoming, bookmarkKey, longer)).toEqual({ added: [], changed: [] });
  });

  it('cannot mix up fields that are next to each other', () => {
    const word = { word: 'a', reading: 'b', meaning: '', contextSentence: '', bookTitle: '' };
    expect(vocabKey(word)).not.toBe(vocabKey({ ...word, word: 'ab', reading: '' }));
    expect(vocabKey(word)).not.toBe(vocabKey({ ...word, word: 'a","b', reading: '' }));
  });
});

describe('the series of a book', () => {
  const none = { seriesId: null, isDetected: true, isStandalone: false };
  const detected = { seriesId: 's', isDetected: true, isStandalone: false };
  const arranged = { seriesId: 's', isDetected: false, isStandalone: false };
  const standalone = { seriesId: null, isDetected: true, isStandalone: true };

  it.each([
    ['none', none, detected, true],
    ['none', none, arranged, true],
    ['none', none, standalone, true],
    ['none', none, none, false],
    ['a detected one', detected, arranged, true],
    ['a detected one', detected, standalone, true],
    ['a detected one', detected, detected, false],
    ['a detected one', detected, none, false],
    ['an arranged one', arranged, arranged, false],
    ['an arranged one', arranged, standalone, false],
    ['no series on purpose', standalone, arranged, false],
    ['no series on purpose', standalone, detected, false],
  ])('with %s here, %j and %j: %s', (_name, local, backup, expected) =>
    expect(takesSeriesFromBackup(local, backup)).toBe(expected),
  );
});
