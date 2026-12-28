import { z } from 'zod';
import { getAdapters } from '@/adapters';
import { comicPresetSchema, comicReadingModesSchema } from '@/core/comic-settings';
import { customFontsSchema } from '@/core/fonts';
import { libraryFiltersSchema } from '@/core/library-filter';
import { customThemeSchema, THEME_IDS } from '@/core/themes';
import { translationSettingsSchema } from '@/core/translation';
import {
  DEFAULT_APP_SETTINGS,
  FURIGANA_MODES,
  LIBRARY_VIEWS,
  READING_FLOWS,
  type AppSettings,
} from '@/core/types';
import { presetSchema } from '@/core/typography';
import { parseStored, saveValue, type Schema } from './stored-values';

/** One schema per setting. The key is also the `app_settings.key` value in the database. */
const SETTING_SCHEMAS: { [K in keyof AppSettings]: Schema<AppSettings[K]> } = {
  theme: z.enum(THEME_IDS),
  customTheme: customThemeSchema,
  customFonts: customFontsSchema,
  'preset:epub:horizontal': presetSchema('epub:horizontal'),
  'preset:epub:vertical-rl': presetSchema('epub:vertical-rl'),
  libraryView: z.enum(LIBRARY_VIEWS),
  readingFlow: z.enum(READING_FLOWS),
  verticalReadingFlow: z.enum(READING_FLOWS),
  furigana: z.enum(FURIGANA_MODES),
  'preset:comic': comicPresetSchema,
  comicReadingModes: comicReadingModesSchema,
  libraryFilters: libraryFiltersSchema,
  translation: translationSettingsSchema,
};

/** Loads all settings. Missing or unreadable values fall back to their default. */
export async function loadSettings(): Promise<AppSettings> {
  // The table also holds what the library remembers, which can be a lot.
  const keys = Object.keys(SETTING_SCHEMAS);
  const rows = await getAdapters().database.query<{ key: string; value_json: string }>(
    `SELECT key, value_json FROM app_settings WHERE key IN (${keys.map(() => '?').join(', ')})`,
    keys,
  );
  const stored = new Map(rows.map((row) => [row.key, row.value_json]));
  return {
    theme: readSetting(stored, 'theme'),
    customTheme: readSetting(stored, 'customTheme'),
    customFonts: readSetting(stored, 'customFonts'),
    'preset:epub:horizontal': readSetting(stored, 'preset:epub:horizontal'),
    'preset:epub:vertical-rl': readSetting(stored, 'preset:epub:vertical-rl'),
    libraryView: readSetting(stored, 'libraryView'),
    readingFlow: readSetting(stored, 'readingFlow'),
    verticalReadingFlow: readSetting(stored, 'verticalReadingFlow'),
    furigana: readSetting(stored, 'furigana'),
    'preset:comic': readSetting(stored, 'preset:comic'),
    comicReadingModes: readSetting(stored, 'comicReadingModes'),
    libraryFilters: readSetting(stored, 'libraryFilters'),
    translation: readSetting(stored, 'translation'),
  };
}

export async function saveSetting<K extends keyof AppSettings>(
  key: K,
  value: AppSettings[K],
): Promise<void> {
  await saveValue(key, value);
}

const readSetting = <K extends keyof AppSettings>(
  stored: ReadonlyMap<string, string>,
  key: K,
): AppSettings[K] => parseStored(stored.get(key), SETTING_SCHEMAS[key], DEFAULT_APP_SETTINGS[key]);
