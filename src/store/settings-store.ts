import { create } from 'zustand';
import {
  COMIC_PRESET_KEY,
  DEFAULT_COMIC_PRESET,
  type ComicPreset,
  type ComicReadingMode,
} from '@/core/comic-settings';
import type { CustomFont } from '@/core/fonts';
import { imageFilter } from '@/core/image-dimming';
import { resolveTheme } from '@/core/themes';
import { DEFAULT_APP_SETTINGS, type AppSettings } from '@/core/types';
import {
  DEFAULT_PRESETS,
  presetKey,
  type TextProfile,
  type TypographyPreset,
} from '@/core/typography';
import { deleteFont, importFont, type FontImportResult } from '@/services/font-service';
import { saveSetting } from '@/services/settings-service';

type SettingKey = keyof AppSettings;

interface SettingsState extends AppSettings {
  /** The setting whose last change could not be stored. */
  unsaved: SettingKey | null;
  hydrate: (settings: AppSettings) => void;
  /** Applies at once and is undone if it cannot be stored. */
  change: <K extends SettingKey>(key: K, value: AppSettings[K]) => Promise<void>;
  /** The same for controls that send many values in a row. Only the last one is stored. */
  adjust: <K extends SettingKey>(key: K, value: AppSettings[K]) => void;
  /** Stores what `adjust` has changed now. Never rejects. */
  flush: () => Promise<void>;
  changePreset: (profile: TextProfile, changes: Partial<TypographyPreset>) => Promise<void>;
  adjustPreset: (profile: TextProfile, changes: Partial<TypographyPreset>) => void;
  resetPreset: (profile: TextProfile) => Promise<void>;
  /** Applies to all comics. */
  changeComicPreset: (changes: Partial<ComicPreset>) => Promise<void>;
  /** Resets everything about the pages. How comics are read by default stays. */
  resetComicLayout: () => Promise<void>;
  /** Applies to one comic. Null means that it is detected again. */
  setComicMode: (bookId: string, mode: ComicReadingMode | null) => Promise<void>;
  /** Must be called from a user gesture, because it opens the file picker. */
  importFont: () => Promise<FontImportResult>;
  deleteFont: (font: CustomFont) => Promise<void>;
}

const SAVE_DELAY_MS = 300;

/** The CSS filter for pictures in books, or null. Not for the full-screen viewer. */
export const useImageFilter = (): string | null =>
  useSettingsStore(({ theme, customTheme, imageDimming }) =>
    imageFilter(resolveTheme(theme, customTheme), imageDimming),
  );

export const useSettingsStore = create<SettingsState>()((set, get) => {
  /** What the database contains, as far as anyone knows. A failed change goes back to this. */
  let stored: AppSettings = DEFAULT_APP_SETTINGS;
  /** Settings that `adjust` has changed since they were last stored. */
  const waiting = new Set<SettingKey>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const save = async (key: SettingKey): Promise<void> => {
    waiting.delete(key);
    const value = get()[key];
    try {
      await saveSetting(key, value);
      stored = { ...stored, [key]: value };
    } catch (error) {
      console.error(`Could not save the setting "${key}"`, error);
      // Leave the setting alone if the user already picked another value in the meantime.
      set((state) => ({ [key]: state[key] === value ? stored[key] : state[key], unsaved: key }));
    }
  };

  return {
    ...DEFAULT_APP_SETTINGS,
    unsaved: null,

    hydrate: (settings) => {
      stored = settings;
      waiting.clear();
      clearTimeout(timer);
      set({ ...settings, unsaved: null });
    },

    change: async (key, value) => {
      if (value === get()[key]) return;
      set({ [key]: value, unsaved: null });
      await save(key);
    },

    adjust: (key, value) => {
      if (value === get()[key]) return;
      set({ [key]: value, unsaved: null });
      waiting.add(key);
      clearTimeout(timer);
      timer = setTimeout(() => void get().flush(), SAVE_DELAY_MS);
    },

    flush: async () => {
      clearTimeout(timer);
      await Promise.all([...waiting].map((key) => save(key)));
    },

    changePreset: (profile, changes) => {
      const key = presetKey(profile);
      return get().change(key, { ...get()[key], ...changes });
    },

    adjustPreset: (profile, changes) => {
      const key = presetKey(profile);
      get().adjust(key, { ...get()[key], ...changes });
    },

    resetPreset: (profile) => get().change(presetKey(profile), DEFAULT_PRESETS[profile]),

    changeComicPreset: (changes) =>
      get().change(COMIC_PRESET_KEY, { ...get()[COMIC_PRESET_KEY], ...changes }),

    resetComicLayout: () => {
      const { readingMode } = get()[COMIC_PRESET_KEY];
      return get().change(COMIC_PRESET_KEY, { ...DEFAULT_COMIC_PRESET, readingMode });
    },

    setComicMode: async (bookId, mode) => {
      const { [bookId]: current, ...others } = get().comicReadingModes;
      if ((current ?? null) === mode) return;
      await get().change('comicReadingModes', mode ? { ...others, [bookId]: mode } : others);
    },

    importFont: async () => {
      const result = await importFont(get().customFonts);
      if (result.status === 'imported') {
        const { customFonts } = result;
        stored = { ...stored, customFonts };
        set({ customFonts });
      }
      return result;
    },

    deleteFont: async (font) => {
      // Otherwise a preset that still names the font could be stored after it is gone.
      await get().flush();
      set({ unsaved: null });
      try {
        const changes = await deleteFont(font, get());
        stored = { ...stored, ...changes };
        set(changes);
      } catch (error) {
        console.error(`Could not delete the font "${font.displayName}"`, error);
        set({ unsaved: 'customFonts' });
      }
    },
  };
});
