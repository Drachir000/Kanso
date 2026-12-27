import { z } from 'zod';
import { getAdapters } from '@/adapters';
import { comicPresetSchema, comicReadingModesSchema } from '@/core/comic-settings';
import { customFontsSchema } from '@/core/fonts';
import { customThemeSchema, THEME_IDS } from '@/core/themes';
import {
  DEFAULT_APP_SETTINGS,
  FURIGANA_MODES,
  LIBRARY_VIEWS,
  READING_FLOWS,
  type AppSettings,
} from '@/core/types';
import { presetSchema } from '@/core/typography';

/** One schema per setting. The key is also the `app_settings.key` value in the database. */
const SETTING_SCHEMAS: {
  [K in keyof AppSettings]: z.ZodType<AppSettings[K], z.ZodTypeDef, unknown>;
} = {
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
};

/** Loads all settings. Missing or unreadable values fall back to their default. */
export async function loadSettings(): Promise<AppSettings> {
  const rows = await getAdapters().database.query<{ key: string; value_json: string }>(
    'SELECT key, value_json FROM app_settings',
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
  };
}

export async function saveSetting<K extends keyof AppSettings>(
  key: K,
  value: AppSettings[K],
): Promise<void> {
  await getAdapters().database.execute(
    `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    [key, JSON.stringify(value), Date.now()],
  );
}

function readSetting<K extends keyof AppSettings>(
  stored: ReadonlyMap<string, string>,
  key: K,
): AppSettings[K] {
  const json = stored.get(key);
  if (json === undefined) return DEFAULT_APP_SETTINGS[key];

  const parsed = SETTING_SCHEMAS[key].safeParse(parseJson(json));
  return parsed.success ? parsed.data : DEFAULT_APP_SETTINGS[key];
}

function parseJson(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}
