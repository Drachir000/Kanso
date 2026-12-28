import { z } from 'zod';
import { HIGHLIGHT_COLORS } from './highlight-colors';
import { SETTING_SCHEMAS } from './setting-schemas';
import type { AppSettings } from './types';

/*
 * A backup of everything that the reader has made, as one JSON file.
 *
 * Books are named by the hash of their file. Ids and paths are different on every device. Nothing
 * in here is a secret, so the file can be synced through any folder: it only has what is listed
 * below, and neither servers nor keys are.
 */

const time = z.number().int().nonnegative();
const count = z.number().int().nonnegative();
const text = z.string();
const id = z.string().min(1);
const fileHash = z.string().min(1);

const bookSchema = z
  .object({
    fileHash,
    title: text,
    author: text,
    format: z.enum(['epub', 'cbz', 'cbr', 'cb7', 'mobi', 'azw3', 'fb2']),
    language: text,
    writingMode: z.enum(['auto', 'ltr', 'rtl', 'vertical-rl']),
    /** An entry of `series` in the same file. */
    seriesId: id.nullable(),
    seriesIndex: z.number().finite().nullable(),
    /** The reader took it out of its series, so nothing may put it back. */
    isStandalone: z.boolean(),
    readStatus: z.enum(['unread', 'reading', 'finished']),
    lastOpenedAt: time.nullable(),
  })
  .strict();

const seriesSchema = z
  .object({
    id,
    name: text.min(1),
    /** False once the reader has changed something about it. */
    autoDetected: z.boolean(),
    /** Former names, under which new volumes still arrive. */
    aliases: z.array(text),
  })
  .strict();

const shelfSchema = z.object({ name: text.min(1), sortOrder: count, createdAt: time }).strict();

const bookShelfSchema = z.object({ fileHash, shelf: text.min(1), addedAt: time }).strict();

const progressSchema = z
  .object({
    fileHash,
    locationCfi: text.nullable(),
    chapterIndex: count,
    charOffset: count,
    pageIndex: count,
    scrollFraction: z.number().min(0).max(1),
    percent: z.number().min(0).max(100),
    updatedAt: time,
  })
  .strict();

const bookmarkSchema = z
  .object({
    id,
    fileHash,
    locationCfi: text.nullable(),
    pageIndex: count.nullable(),
    chapterTitle: text,
    label: text,
    excerpt: text,
    createdAt: time,
  })
  .strict();

const highlightSchema = z
  .object({
    id,
    fileHash,
    cfiRange: text.min(1),
    chapterIndex: count,
    chapterTitle: text,
    selectedText: text,
    color: z.enum(HIGHLIGHT_COLORS),
    note: text,
    createdAt: time,
    updatedAt: time,
  })
  .strict();

const glossarySchema = z
  .object({
    id,
    seriesId: id,
    term: text.min(1),
    definition: text,
    sourceFileHash: fileHash.nullable(),
    sourceChapterIndex: count.nullable(),
    sourceCfi: text.nullable(),
    createdAt: time,
  })
  .strict();

const vocabSchema = z
  .object({
    id,
    word: text.min(1),
    reading: text,
    baseForm: text,
    meaning: text,
    contextSentence: text,
    /** Null if the book was removed. Its title stays. */
    fileHash: fileHash.nullable(),
    bookTitle: text,
    createdAt: time,
  })
  .strict();

const sessionSchema = z
  .object({ id, fileHash, startedAt: time, endedAt: time, durationMs: time })
  .strict();

/**
 * The settings that go into a backup. This names what is allowed, not what is forbidden, so that a
 * setting with a secret cannot get in by being forgotten. `translation` has keys, and `customFonts`
 * lists files that only exist on this device.
 */
export const BACKUP_SETTING_KEYS = [
  'theme',
  'customTheme',
  'preset:epub:horizontal',
  'preset:epub:vertical-rl',
  'preset:comic',
  'comicReadingModes',
  'readingFlow',
  'verticalReadingFlow',
  'furigana',
  'libraryView',
  'libraryFilters',
  'tapZones',
  'imageDimming',
  'brightnessGesture',
  'volumeKeys',
  'showFooterClock',
] as const satisfies readonly (keyof AppSettings)[];
export type BackupSettingKey = (typeof BACKUP_SETTING_KEYS)[number];

const settingsSchema = z
  .object({
    theme: SETTING_SCHEMAS.theme,
    customTheme: SETTING_SCHEMAS.customTheme,
    'preset:epub:horizontal': SETTING_SCHEMAS['preset:epub:horizontal'],
    'preset:epub:vertical-rl': SETTING_SCHEMAS['preset:epub:vertical-rl'],
    'preset:comic': SETTING_SCHEMAS['preset:comic'],
    /** By the hash of the file instead of the id of the book. */
    comicReadingModes: SETTING_SCHEMAS.comicReadingModes,
    readingFlow: SETTING_SCHEMAS.readingFlow,
    verticalReadingFlow: SETTING_SCHEMAS.verticalReadingFlow,
    furigana: SETTING_SCHEMAS.furigana,
    libraryView: SETTING_SCHEMAS.libraryView,
    libraryFilters: SETTING_SCHEMAS.libraryFilters,
    tapZones: SETTING_SCHEMAS.tapZones,
    imageDimming: SETTING_SCHEMAS.imageDimming,
    brightnessGesture: SETTING_SCHEMAS.brightnessGesture,
    volumeKeys: SETTING_SCHEMAS.volumeKeys,
    showFooterClock: SETTING_SCHEMAS.showFooterClock,
  } satisfies Record<BackupSettingKey, z.ZodTypeAny>)
  .partial()
  .strict();

export const BACKUP_VERSION = 1;

/** Unknown fields are refused. Whatever changes the format has to raise its version. */
export const KansoBackupV1Schema = z
  .object({
    version: z.literal(BACKUP_VERSION),
    exportedAt: z.string().datetime(),
    appVersion: text,
    books: z.array(bookSchema),
    series: z.array(seriesSchema),
    shelves: z.array(shelfSchema),
    bookShelves: z.array(bookShelfSchema),
    progress: z.array(progressSchema),
    bookmarks: z.array(bookmarkSchema),
    highlights: z.array(highlightSchema),
    seriesGlossary: z.array(glossarySchema),
    savedVocab: z.array(vocabSchema),
    readingSessions: z.array(sessionSchema),
    settings: settingsSchema,
  })
  .strict();

export type KansoBackup = z.output<typeof KansoBackupV1Schema>;
export type BackupBook = KansoBackup['books'][number];

/** `damaged` also means a JSON file that has nothing to do with Kanso. */
export type BackupProblem = 'damaged' | 'newer-version';

export type ParsedBackup =
  { valid: true; backup: KansoBackup } | { valid: false; problem: BackupProblem; detail: string };

/** Checks everything at once, so that nobody has to deal with half of a backup. */
export function parseBackup(json: string): ParsedBackup {
  let value: unknown;
  try {
    // Some editors put this mark in front of a text file.
    value = JSON.parse(json.replace(/^\uFEFF/, ''));
  } catch (error) {
    return { valid: false, problem: 'damaged', detail: String(error) };
  }
  const { version } = (value ?? {}) as { version?: unknown };
  if (typeof version === 'number' && version > BACKUP_VERSION) {
    return { valid: false, problem: 'newer-version', detail: `Version ${version}` };
  }
  const parsed = KansoBackupV1Schema.safeParse(value);
  if (parsed.success) return { valid: true, backup: parsed.data };
  const [issue] = parsed.error.issues;
  return {
    valid: false,
    problem: 'damaged',
    detail: issue ? `${issue.path.join('.')}: ${issue.message}` : 'Unknown problem',
  };
}
