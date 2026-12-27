import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contrast, isDarkColor, mixColors, normalizeHex } from '@/core/color';
import {
  customThemeSchema,
  DEFAULT_CUSTOM_THEME,
  READABLE_CONTRAST,
  resolveTheme,
  THEME_IDS,
} from '@/core/themes';

describe('hex colours', () => {
  it.each([
    ['#A1B2C3', '#a1b2c3'],
    ['a1b2c3', '#a1b2c3'],
    [' #Fa0 ', '#ffaa00'],
    ['000', '#000000'],
  ])('understands %j', (input, expected) => expect(normalizeHex(input)).toBe(expected));

  it.each(['', '#', '#12', '#1234', '#12345', '#1234567', 'red', '#ggg', 'rgb(0,0,0)', '#000;}'])(
    'rejects %j',
    (input) => expect(normalizeHex(input)).toBeNull(),
  );

  it('are mixed and compared', () => {
    expect(mixColors('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mixColors('#102030', '#ffffff', 0)).toBe('#102030');
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21);
    expect(contrast('#336699', '#336699')).toBe(1);
    expect(isDarkColor('#1d1e20')).toBe(true);
    expect(isDarkColor('#f1e4cb')).toBe(false);
  });
});

describe('themes', () => {
  const theme = (id: (typeof THEME_IDS)[number]) => resolveTheme(id, DEFAULT_CUSTOM_THEME);

  it('are dark or light, and OLED Black is exactly black', () => {
    expect(THEME_IDS.map((id) => theme(id).isDark)).toEqual([false, false, true, true, false]);
    expect(theme('oled').book.background).toBe('#000000');
    expect(theme('oled').app.background).toBe('#000000');
  });

  it('are easy to read', () => {
    for (const id of THEME_IDS) {
      const { app, book } = theme(id);
      for (const color of [app.text, app.muted, app.accent, book.text, book.link]) {
        expect(contrast(color, book.background)).toBeGreaterThanOrEqual(READABLE_CONTRAST);
      }
      expect(contrast(book.text, book.highlight)).toBeGreaterThanOrEqual(READABLE_CONTRAST);
    }
  });

  it('match the colours that the app starts with', () => {
    const css = readFileSync('src/styles/reader-themes.css', 'utf8');
    const [light = '', dark = ''] = css.split('@media');
    for (const [part, id] of [
      [light, 'paper'],
      [dark, 'oled'],
    ] as const) {
      const colors = [...part.matchAll(/--kanso-\w+: (#\w+);/g)].map(([, color]) => color);
      const { background, surface, text, muted, border, accent } = theme(id).app;
      expect(colors).toEqual([background, surface, text, muted, border, accent]);
    }
  });
});

describe('the custom theme', () => {
  it('uses exactly the chosen colours for books', () => {
    const colors = {
      background: '#102040',
      text: '#eeddcc',
      link: '#99ccff',
      highlight: '#665500',
    };
    const theme = resolveTheme('custom', colors);
    expect(theme).toMatchObject({ book: colors, isDark: true, replacesBookColors: true });
    expect(theme.app).toMatchObject({ background: '#102040', text: '#eeddcc', accent: '#99ccff' });
  });

  it('keeps the app usable if its colours cannot be read', () => {
    const unreadable = {
      background: '#777777',
      text: '#787878',
      link: '#767676',
      highlight: '#777777',
    };
    const { book, app } = resolveTheme('custom', unreadable);
    expect(book).toEqual(unreadable);
    expect(app.background).toBe('#777777');
    for (const color of [app.text, app.muted, app.accent]) {
      expect(contrast(color, '#777777')).toBeGreaterThanOrEqual(READABLE_CONTRAST);
    }
  });

  it('replaces only the colours that are broken', () => {
    expect(
      customThemeSchema.parse({ background: '#ABC', text: 'black', link: 5, extra: true }),
    ).toEqual({ ...DEFAULT_CUSTOM_THEME, background: '#aabbcc' });
    expect(customThemeSchema.safeParse('#fff').success).toBe(false);
  });
});
