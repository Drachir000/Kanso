import { getAdapters } from '@/adapters';
import { SETTING_SCHEMAS } from '@/core/setting-schemas';
import { DEFAULT_APP_SETTINGS, type AppSettings } from '@/core/types';
import { parseStored, saveValue, type Schema } from './stored-values';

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
    tapZones: readSetting(stored, 'tapZones'),
    imageDimming: readSetting(stored, 'imageDimming'),
    brightnessGesture: readSetting(stored, 'brightnessGesture'),
    volumeKeys: readSetting(stored, 'volumeKeys'),
    showFooterClock: readSetting(stored, 'showFooterClock'),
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
): AppSettings[K] => {
  const schemas: { [Key in keyof AppSettings]: Schema<AppSettings[Key]> } = SETTING_SCHEMAS;
  return parseStored(stored.get(key), schemas[key], DEFAULT_APP_SETTINGS[key]);
};
