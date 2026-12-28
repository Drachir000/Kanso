import {
  DEFAULT_COMIC_PRESET,
  type COMIC_PRESET_KEY,
  type ComicPreset,
  type ComicReadingModes,
} from './comic-settings';
import type { CustomFont } from './fonts';
import type { HighlightColor } from './highlight-colors';
import { DEFAULT_IMAGE_DIMMING, type ImageDimming } from './image-dimming';
import { DEFAULT_LIBRARY_FILTERS, type LibraryFilters } from './library-filter';
import { DEFAULT_TAP_ZONE_SETTINGS, type TapZoneSettings } from './tap-zones';
import { DEFAULT_CUSTOM_THEME, type ThemeColors, type ThemeId } from './themes';
import { DEFAULT_TRANSLATION_SETTINGS, type TranslationSettings } from './translation';
import { DEFAULT_PRESETS, type PresetKey, type TypographyPreset } from './typography';

/**
 * Domain models. Each one mirrors a table of the locked SQLite schema (SPEC.md §3),
 * with camelCase names, real booleans, and epoch-millisecond timestamps.
 */

export type EpochMs = number;

export type StorageKind = 'internal' | 'external' | 'saf_uri' | 'opfs';
export type BookFormat = 'epub' | 'cbz' | 'cbr' | 'cb7' | 'mobi' | 'azw3' | 'fb2';
export type WritingMode = 'auto' | 'ltr' | 'rtl' | 'vertical-rl';
export type ReadStatus = 'unread' | 'reading' | 'finished';

export interface Series {
  id: string;
  name: string;
  sortName: string;
  autoDetected: boolean;
  createdAt: EpochMs;
  updatedAt: EpochMs;
}

export interface Book {
  id: string;
  /** SHA-256 of the original file; used to detect duplicates. */
  fileHash: string;
  filePath: string;
  storageKind: StorageKind;
  format: BookFormat;
  title: string;
  sortTitle: string;
  author: string;
  language: string;
  writingMode: WritingMode;
  coverPath: string | null;
  pageCount: number | null;
  fileSize: number;
  seriesId: string | null;
  /** Fractional values are valid, e.g. 4.5 for a side volume. */
  seriesIndex: number | null;
  jellyfinServerId: string | null;
  jellyfinItemId: string | null;
  readStatus: ReadStatus;
  ftsIndexed: boolean;
  addedAt: EpochMs;
  lastOpenedAt: EpochMs | null;
}

export interface Shelf {
  id: string;
  name: string;
  sortOrder: number;
  createdAt: EpochMs;
}

export interface BookShelf {
  bookId: string;
  shelfId: string;
  addedAt: EpochMs;
}

export interface Progress {
  bookId: string;
  /** EPUB CFI; null for comics. */
  locationCfi: string | null;
  chapterIndex: number;
  charOffset: number;
  /** 0-based page index for comics. */
  pageIndex: number;
  scrollFraction: number;
  percent: number;
  updatedAt: EpochMs;
}

export interface Bookmark {
  id: string;
  bookId: string;
  locationCfi: string | null;
  pageIndex: number | null;
  chapterTitle: string;
  label: string;
  excerpt: string;
  createdAt: EpochMs;
}

export interface Highlight {
  id: string;
  bookId: string;
  cfiRange: string;
  chapterIndex: number;
  chapterTitle: string;
  selectedText: string;
  color: HighlightColor;
  note: string;
  createdAt: EpochMs;
  updatedAt: EpochMs;
}

export interface BookChunk {
  id: number;
  bookId: string;
  chapterIndex: number;
  chapterTitle: string;
  paragraphIndex: number;
  charOffset: number;
  locationCfi: string | null;
  textContent: string;
}

export interface GlossaryEntry {
  id: string;
  seriesId: string;
  term: string;
  definition: string;
  sourceBookId: string | null;
  sourceChapterIndex: number | null;
  sourceCfi: string | null;
  createdAt: EpochMs;
}

export interface SavedVocab {
  id: string;
  word: string;
  reading: string;
  baseForm: string;
  meaning: string;
  contextSentence: string;
  bookId: string | null;
  bookTitle: string;
  createdAt: EpochMs;
}

export interface JellyfinServer {
  id: string;
  name: string;
  baseUrl: string;
  userId: string;
  username: string;
  accessToken: string;
  deviceId: string;
  bookreaderPluginEnabled: boolean;
  lastSyncedAt: EpochMs | null;
  createdAt: EpochMs;
}

export interface ReadingSession {
  id: string;
  bookId: string;
  startedAt: EpochMs;
  endedAt: EpochMs;
  durationMs: number;
}

export interface WatchedFolder {
  id: string;
  path: string;
  displayName: string;
  lastScannedAt: EpochMs | null;
}

export const LIBRARY_VIEWS = ['grid', 'list'] as const;
export type LibraryView = (typeof LIBRARY_VIEWS)[number];

/** Separate pages, or one long column that continues from chapter to chapter. */
export const READING_FLOWS = ['paginated', 'scrolled'] as const;
export type ReadingFlow = (typeof READING_FLOWS)[number];

/** What happens to the readings that a publisher printed next to kanji. */
export const FURIGANA_MODES = ['show', 'dim', 'hide'] as const;
export type FuriganaMode = (typeof FURIGANA_MODES)[number];

/** Page turns with the volume keys of a phone. Down is the next page, unless it is inverted. */
export interface VolumeKeySettings {
  readonly enabled: boolean;
  readonly inverted: boolean;
}

/** Settings stored as one JSON value per key in `app_settings`. */
export interface AppSettings extends Record<PresetKey, TypographyPreset> {
  theme: ThemeId;
  /** Kept while another theme is active. */
  customTheme: ThemeColors;
  customFonts: readonly CustomFont[];
  libraryView: LibraryView;
  readingFlow: ReadingFlow;
  /** Books with vertical text remember their own flow, because scrolling turns their lines. */
  verticalReadingFlow: ReadingFlow;
  furigana: FuriganaMode;
  [COMIC_PRESET_KEY]: ComicPreset;
  comicReadingModes: ComicReadingModes;
  /** How the list of books is filtered and sorted. */
  libraryFilters: LibraryFilters;
  translation: TranslationSettings;
  tapZones: TapZoneSettings;
  imageDimming: ImageDimming;
  /** Whether a finger along the left side of the page changes the brightness. */
  brightnessGesture: boolean;
  volumeKeys: VolumeKeySettings;
  /** The time next to how far the book has been read. */
  showFooterClock: boolean;
}

export const DEFAULT_APP_SETTINGS: Readonly<AppSettings> = {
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
  libraryFilters: DEFAULT_LIBRARY_FILTERS,
  translation: DEFAULT_TRANSLATION_SETTINGS,
  tapZones: DEFAULT_TAP_ZONE_SETTINGS,
  imageDimming: DEFAULT_IMAGE_DIMMING,
  brightnessGesture: true,
  volumeKeys: { enabled: false, inverted: false },
  showFooterClock: false,
};
