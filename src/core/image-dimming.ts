import { z } from 'zod';
import type { ResolvedTheme } from './themes';
import type { NumberRange } from './typography';

/** Bright pictures on a dark page. The full-screen viewer never dims them. */
export interface ImageDimming {
  readonly dimImagesInDarkMode: boolean;
  /** What is left of the brightness. */
  readonly strength: number;
}

export const DIMMING_RANGE: NumberRange = { min: 0.7, max: 0.95, step: 0.05 };

export const DEFAULT_IMAGE_DIMMING: ImageDimming = { dimImagesInDarkMode: true, strength: 0.85 };

/** Anything unusable gets its default, and the rest is kept. */
export const imageDimmingSchema = z.object({
  dimImagesInDarkMode: z.boolean().catch(DEFAULT_IMAGE_DIMMING.dimImagesInDarkMode),
  strength: z
    .number()
    .transform((value) => Math.min(DIMMING_RANGE.max, Math.max(DIMMING_RANGE.min, value)))
    .catch(DEFAULT_IMAGE_DIMMING.strength),
});

export const shouldDimImages = (
  { isDark }: Pick<ResolvedTheme, 'isDark'>,
  { dimImagesInDarkMode }: ImageDimming,
): boolean => isDark && dimImagesInDarkMode;

/** The value for the CSS property `filter`, or null if pictures stay as they are. */
export const imageFilter = (
  theme: Pick<ResolvedTheme, 'isDark'>,
  setting: ImageDimming,
): string | null =>
  shouldDimImages(theme, setting) ? `brightness(${Number(setting.strength.toFixed(2))})` : null;
