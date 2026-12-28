import { z } from 'zod';
import { comicPresetSchema, comicReadingModesSchema } from './comic-settings';
import { customFontsSchema } from './fonts';
import { imageDimmingSchema } from './image-dimming';
import { libraryFiltersSchema } from './library-filter';
import { tapZoneSettingsSchema } from './tap-zones';
import { customThemeSchema, THEME_IDS } from './themes';
import { translationSettingsSchema } from './translation';
import { FURIGANA_MODES, LIBRARY_VIEWS, READING_FLOWS, type AppSettings } from './types';
import { presetSchema } from './typography';

/** One schema per setting. The key is also the `app_settings.key` value in the database. */
export const SETTING_SCHEMAS = {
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
  tapZones: tapZoneSettingsSchema,
  imageDimming: imageDimmingSchema,
  brightnessGesture: z.boolean(),
  volumeKeys: z.object({
    enabled: z.boolean().catch(false),
    inverted: z.boolean().catch(false),
  }),
  showFooterClock: z.boolean(),
} satisfies { [K in keyof AppSettings]: z.ZodType<AppSettings[K], z.ZodTypeDef, unknown> };
