import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_FONTS,
  customFontFamily,
  customFontsSchema,
  fontNameFromFile,
  fontStackFor,
  type CustomFont,
} from '@/core/fonts';
import {
  DEFAULT_PRESETS,
  presetKey,
  presetSchema,
  profileFor,
  textProfileFor,
  TYPOGRAPHY_RANGES,
} from '@/core/typography';

const font: CustomFont = {
  id: 'abc123',
  displayName: "It's; } a font",
  filePath: 'fonts/abc123.ttf',
  format: 'ttf',
  isVariable: false,
  addedAt: 1,
};

describe('preset profiles', () => {
  it('belong to the direction of the text, not to the format', () => {
    for (const format of ['epub', 'mobi', 'azw3', 'fb2'] as const) {
      expect(profileFor(format, 'ltr')).toBe('epub:horizontal');
      expect(profileFor(format, 'rtl')).toBe('epub:horizontal');
      expect(profileFor(format, 'vertical-rl')).toBe('epub:vertical-rl');
    }
    expect(presetKey(textProfileFor('ltr'))).toBe('preset:epub:horizontal');
    expect(presetKey(textProfileFor('vertical-rl'))).toBe('preset:epub:vertical-rl');
  });

  it('keep a place for comics', () => {
    for (const format of ['cbz', 'cbr', 'cb7'] as const) {
      expect(profileFor(format, 'rtl')).toBe('comic');
    }
  });
});

describe('presets', () => {
  const schema = presetSchema('epub:vertical-rl');
  const defaults = DEFAULT_PRESETS['epub:vertical-rl'];

  it('have valid defaults', () => {
    for (const profile of ['epub:horizontal', 'epub:vertical-rl'] as const) {
      expect(presetSchema(profile).parse(DEFAULT_PRESETS[profile])).toEqual(
        DEFAULT_PRESETS[profile],
      );
    }
  });

  it('fill in what is missing, each with its own defaults', () => {
    expect(schema.parse({ fontWeight: 500 })).toEqual({ ...defaults, fontWeight: 500 });
    expect(presetSchema('epub:horizontal').parse({}).fontSize).not.toBe(defaults.fontSize);
  });

  it('move numbers into their range', () => {
    for (const [name, { min, max }] of Object.entries(TYPOGRAPHY_RANGES)) {
      expect(schema.parse({ [name]: -1e9 })).toEqual({ ...defaults, [name]: min });
      expect(schema.parse({ [name]: 1e9 })).toEqual({ ...defaults, [name]: max });
    }
  });

  it('repair single broken values', () => {
    const broken = {
      ...defaults,
      fontFamily: 'x; } body { display: none',
      fontSize: '20',
      lineHeight: Number.NaN,
      textAlign: 'center',
      hyphenation: 1,
      marginTop: 40,
    };
    expect(schema.parse(broken)).toEqual({ ...defaults, marginTop: 40 });
  });
});

describe('fonts', () => {
  it('resolve to a font stack', () => {
    expect(fontStackFor('publisher', [font])).toBeNull();
    expect(fontStackFor('literata', [])).toMatch(/^'Literata Variable', /);
    expect(fontStackFor('custom:abc123', [font])).toMatch(/^'kanso-font-abc123', /);
    // Deleted in the meantime.
    expect(fontStackFor('custom:abc123', [])).toBeNull();
    expect(new Set(BUILT_IN_FONTS.map(({ value }) => value)).size).toBe(BUILT_IN_FONTS.length);
  });

  it('never use the name of a file in style sheets', () => {
    expect(customFontFamily(font)).toBe('kanso-font-abc123');
  });

  it('are named after their file', () => {
    expect(fontNameFromFile('ShipporiMincho-Regular.ttf')).toBe('ShipporiMincho Regular');
    expect(fontNameFromFile('/a/b/My_Font.v2.woff2')).toBe('My Font.v2');
    expect(fontNameFromFile('.ttf')).toBe('Imported font');
  });

  it('are listed without broken entries', () => {
    const list = [font, null, { ...font, id: '../x' }, { ...font, format: 'exe' }, { id: 'a' }];
    expect(customFontsSchema.parse(list)).toEqual([font]);
    expect(customFontsSchema.safeParse({}).success).toBe(false);
  });
});
