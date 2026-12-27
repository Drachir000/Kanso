import { describe, expect, it } from 'vitest';
import {
  COMIC_READING_MODES,
  comicDirection,
  comicPresetSchema,
  comicReadingModesSchema,
  DEFAULT_COMIC_PRESET,
  detectComicMode,
} from '@/core/comic-settings';

describe('comicPresetSchema', () => {
  it('accepts every valid preset unchanged', () => {
    const preset = {
      readingMode: 'webtoon',
      fitMode: 'fit-width',
      spreadMode: 'single',
      coverSolo: false,
      wideSpreadBehavior: 'fit-screen',
      background: 'theme',
    };
    expect(comicPresetSchema.parse(preset)).toEqual(preset);
    expect(comicPresetSchema.parse(DEFAULT_COMIC_PRESET)).toEqual(DEFAULT_COMIC_PRESET);
  });

  it('repairs single fields and keeps the others', () => {
    const broken = { readingMode: 'sideways', coverSolo: 'yes', fitMode: 'fit-width', extra: 1 };
    expect(comicPresetSchema.parse(broken)).toEqual({
      ...DEFAULT_COMIC_PRESET,
      fitMode: 'fit-width',
    });
  });
});

describe('comicReadingModesSchema', () => {
  it('leaves out what it does not know', () => {
    const stored = { a: 'webtoon', b: 'sideways', c: 3, d: 'comic-ltr' };
    expect(comicReadingModesSchema.parse(stored)).toEqual({ a: 'webtoon', d: 'comic-ltr' });
  });

  it('refuses anything else', () => {
    expect(comicReadingModesSchema.safeParse('webtoon').success).toBe(false);
  });
});

describe('detectComicMode', () => {
  it.each(COMIC_READING_MODES)('believes a manga that says so, not the default %s', (preferred) => {
    expect(detectComicMode({ isManga: true }, preferred)).toBe('manga-rtl');
  });

  it.each([
    [{ isManga: false }, 'manga-rtl', 'comic-ltr'],
    [{ isManga: false }, 'webtoon', 'webtoon'],
    [{ isManga: false }, 'vertical-paginated', 'vertical-paginated'],
    [{ isManga: null }, 'manga-rtl', 'manga-rtl'],
    [null, 'webtoon', 'webtoon'],
  ] as const)('%o with the default %s: %s', (info, preferred, mode) => {
    expect(detectComicMode(info, preferred)).toBe(mode);
  });
});

describe('comicDirection', () => {
  it.each([
    ['manga-rtl', false, 'rtl'],
    ['comic-ltr', true, 'ltr'],
    ['vertical-paginated', true, 'rtl'],
    ['vertical-paginated', null, 'ltr'],
    ['webtoon', false, 'ltr'],
  ] as const)('%s, manga: %s, starts at the side of %s', (mode, isManga, direction) => {
    expect(comicDirection(mode, { isManga })).toBe(direction);
  });
});
