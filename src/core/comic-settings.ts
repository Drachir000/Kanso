import { z } from 'zod';
import type { ComicInfo } from './comic-info';
import type { PageDirection } from './reading-mode';

/** How the pages of a comic follow each other. The first three show one page or spread at a time. */
export const COMIC_READING_MODES = [
  'manga-rtl',
  'comic-ltr',
  'vertical-paginated',
  'webtoon',
] as const;
export type ComicReadingMode = (typeof COMIC_READING_MODES)[number];

export const COMIC_FIT_MODES = ['fit-screen', 'fit-width', 'fit-height'] as const;
export type ComicFitMode = (typeof COMIC_FIT_MODES)[number];

/** `auto-2up` shows two pages side by side wherever the window is wider than high. */
export const COMIC_SPREAD_MODES = ['single', 'auto-2up'] as const;
export type ComicSpreadMode = (typeof COMIC_SPREAD_MODES)[number];

/** What happens to a page that is wider than high on a screen that is not. */
export const WIDE_SPREAD_BEHAVIORS = ['fit-height-pan', 'fit-screen'] as const;
export type WideSpreadBehavior = (typeof WIDE_SPREAD_BEHAVIORS)[number];

export const COMIC_BACKGROUNDS = ['oled-black', 'theme'] as const;
export type ComicBackground = (typeof COMIC_BACKGROUNDS)[number];

export interface ComicPreset {
  /** For comics that do not say how they are read, and for which the reader chose nothing. */
  readonly readingMode: ComicReadingMode;
  readonly fitMode: ComicFitMode;
  readonly spreadMode: ComicSpreadMode;
  /** Shows the first page alone, so that the two halves of printed spreads meet. */
  readonly coverSolo: boolean;
  readonly wideSpreadBehavior: WideSpreadBehavior;
  readonly background: ComicBackground;
}

/** Key of the preset in `app_settings`. */
export const COMIC_PRESET_KEY = 'preset:comic';

export const DEFAULT_COMIC_PRESET: ComicPreset = {
  readingMode: 'manga-rtl',
  fitMode: 'fit-screen',
  spreadMode: 'auto-2up',
  coverSolo: true,
  wideSpreadBehavior: 'fit-height-pan',
  background: 'oled-black',
};

/** Anything unusable gets its default, and the rest is kept. */
export const comicPresetSchema = z.object({
  readingMode: z.enum(COMIC_READING_MODES).catch(DEFAULT_COMIC_PRESET.readingMode),
  fitMode: z.enum(COMIC_FIT_MODES).catch(DEFAULT_COMIC_PRESET.fitMode),
  spreadMode: z.enum(COMIC_SPREAD_MODES).catch(DEFAULT_COMIC_PRESET.spreadMode),
  coverSolo: z.boolean().catch(DEFAULT_COMIC_PRESET.coverSolo),
  wideSpreadBehavior: z.enum(WIDE_SPREAD_BEHAVIORS).catch(DEFAULT_COMIC_PRESET.wideSpreadBehavior),
  background: z.enum(COMIC_BACKGROUNDS).catch(DEFAULT_COMIC_PRESET.background),
});

/** The reader's choice for single comics, by the id of the book. */
export type ComicReadingModes = Readonly<Record<string, ComicReadingMode>>;

const isReadingMode = (value: unknown): value is ComicReadingMode =>
  COMIC_READING_MODES.some((mode) => mode === value);

/** Leaves out unusable entries, so that one of them does not cost all others. */
export const comicReadingModesSchema = z
  .record(z.unknown())
  .transform((modes): ComicReadingModes =>
    Object.fromEntries(
      Object.entries(modes).filter((entry): entry is [string, ComicReadingMode] =>
        isReadingMode(entry[1]),
      ),
    ),
  );

type MangaInfo = Pick<ComicInfo, 'isManga'> | null;

/** The mode of a comic for which the reader chose nothing. */
export function detectComicMode(info: MangaInfo, preferred: ComicReadingMode): ComicReadingMode {
  if (info?.isManga) return 'manga-rtl';
  // "No manga" says nothing against a comic that is one long strip.
  if (info?.isManga === false && preferred === 'manga-rtl') return 'comic-ltr';
  return preferred;
}

/**
 * The side on which reading starts. Modes that go down have none of their own, but it still
 * decides which half of a wide page comes first.
 */
export function comicDirection(mode: ComicReadingMode, info: MangaInfo): PageDirection {
  if (mode === 'manga-rtl') return 'rtl';
  if (mode === 'comic-ltr') return 'ltr';
  return info?.isManga ? 'rtl' : 'ltr';
}
