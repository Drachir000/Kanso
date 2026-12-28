import { describe, expect, it } from 'vitest';
import { contrast, multiplyColors, screenColors } from '@/core/color';
import {
  blendHighlight,
  HIGHLIGHT_COLOR_NAMES,
  HIGHLIGHT_COLORS,
  highlightPalette,
  isHighlightColor,
} from '@/core/highlight-colors';
import {
  BUILT_IN_THEME_IDS,
  DEFAULT_CUSTOM_THEME,
  READABLE_CONTRAST,
  resolveTheme,
  THEME_IDS,
} from '@/core/themes';

describe('highlight colours', () => {
  it('are the five that the database accepts', () => {
    expect(HIGHLIGHT_COLORS).toEqual(['amber', 'green', 'blue', 'pink', 'purple']);
    expect(Object.keys(HIGHLIGHT_COLOR_NAMES)).toEqual([...HIGHLIGHT_COLORS]);
    expect(['amber', 'Amber', 'red', '', null, 3].map(isHighlightColor)).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it('are blended the way browsers do it', () => {
    expect(multiplyColors('#ffffff', '#ffe08a')).toBe('#ffe08a');
    expect(multiplyColors('#000000', '#ffe08a')).toBe('#000000');
    expect(screenColors('#000000', '#5a4200')).toBe('#5a4200');
    expect(screenColors('#ffffff', '#5a4200')).toBe('#ffffff');
    expect(screenColors('#808080', '#808080')).toBe('#c0c0c0');
  });

  const themes = THEME_IDS.map((id) => resolveTheme(id, DEFAULT_CUSTOM_THEME));

  it.each(themes.map((theme) => [theme.id, theme] as const))(
    'keep text readable and can be told apart from the page on %s',
    (_id, theme) => {
      const palette = highlightPalette(theme);
      expect(palette.blendMode).toBe(theme.isDark ? 'screen' : 'multiply');
      for (const color of HIGHLIGHT_COLORS) {
        const { fill, accent } = palette.colors[color];
        const { background, text } = blendHighlight(theme.book, palette, fill);
        expect(contrast(background, text), color).toBeGreaterThanOrEqual(READABLE_CONTRAST);
        expect(contrast(background, theme.book.background), color).toBeGreaterThan(1.1);
        // Buttons and markers, for which WCAG asks for 3.
        expect(contrast(accent, theme.app.surface), color).toBeGreaterThanOrEqual(3);
        expect(contrast(accent, theme.app.background), color).toBeGreaterThanOrEqual(3);
      }
    },
  );

  it('are at full strength on the built-in themes', () => {
    const fills = BUILT_IN_THEME_IDS.map(
      (id) => highlightPalette(resolveTheme(id, DEFAULT_CUSTOM_THEME)).colors.amber.fill,
    );
    expect(fills).toEqual(['#ffe08a', '#ffe08a', '#5a4200', '#5a4200']);
  });

  it('give way on chosen colours with little contrast', () => {
    const custom = { ...DEFAULT_CUSTOM_THEME, background: '#8f8f8f', text: '#1c1c1c' };
    const theme = resolveTheme('custom', custom);
    const palette = highlightPalette(theme);
    const plain = contrast(custom.background, custom.text);
    for (const color of HIGHLIGHT_COLORS) {
      const { background, text } = blendHighlight(custom, palette, palette.colors[color].fill);
      expect(contrast(background, text)).toBeGreaterThanOrEqual(Math.min(READABLE_CONTRAST, plain));
    }
    expect(palette.colors.purple.fill).not.toBe('#dccbfb');
  });
});
