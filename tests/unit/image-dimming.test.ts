import { describe, expect, it } from 'vitest';
import {
  DEFAULT_IMAGE_DIMMING,
  imageDimmingSchema,
  imageFilter,
  shouldDimImages,
} from '@/core/image-dimming';
import { DEFAULT_CUSTOM_THEME, resolveTheme, type ThemeId } from '@/core/themes';

const theme = (id: ThemeId, background = '#ffffff') =>
  resolveTheme(id, { ...DEFAULT_CUSTOM_THEME, background });

describe('dimmed images', () => {
  it.each([
    ['dark', theme('dark'), true],
    ['oled', theme('oled'), true],
    ['a dark custom theme', theme('custom', '#101820'), true],
    ['paper', theme('paper'), false],
    ['sepia', theme('sepia'), false],
    ['a bright custom theme', theme('custom', '#e3eadf'), false],
  ])('in %s: %s', (_name, resolved, isDimmed) => {
    expect(shouldDimImages(resolved, DEFAULT_IMAGE_DIMMING)).toBe(isDimmed);
    expect(imageFilter(resolved, DEFAULT_IMAGE_DIMMING)).toBe(isDimmed ? 'brightness(0.85)' : null);
    const off = { ...DEFAULT_IMAGE_DIMMING, dimImagesInDarkMode: false };
    expect(shouldDimImages(resolved, off)).toBe(false);
    expect(imageFilter(resolved, off)).toBeNull();
  });

  it('are as dark as the reader wants, within limits', () => {
    const read = (value: unknown) => imageDimmingSchema.parse(value);
    expect(read({ dimImagesInDarkMode: false, strength: 0.75 })).toEqual({
      dimImagesInDarkMode: false,
      strength: 0.75,
    });
    expect(read({ dimImagesInDarkMode: true, strength: 0 }).strength).toBe(0.7);
    expect(read({ dimImagesInDarkMode: true, strength: 1 }).strength).toBe(0.95);
    expect(read({})).toEqual(DEFAULT_IMAGE_DIMMING);
    // A slider adds its steps up, which does not always end at a round number.
    const uneven = { dimImagesInDarkMode: true, strength: 0.7 + 0.05 + 0.05 };
    expect(imageFilter(theme('oled'), uneven)).toBe('brightness(0.8)');
  });
});
