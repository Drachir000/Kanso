import { describe, expect, it } from 'vitest';
import { contrast } from '@/core/color';
import type { CustomFont } from '@/core/fonts';
import { buildFontFaceCss, buildLayoutStyles } from '@/core/reader-css';
import { resolveReadingLayout, type TextLayout } from '@/core/reading-mode';
import { DEFAULT_CUSTOM_THEME, resolveTheme, type ThemeId } from '@/core/themes';
import type { FuriganaMode } from '@/core/types';
import { DEFAULT_PRESETS, type TypographyPreset } from '@/core/typography';
import { buildBookStyles, DEFAULT_BOOK_STYLES, placeStyles } from '@/engines/epub/style-injector';

const styles = (
  look: {
    theme?: ThemeId;
    furigana?: FuriganaMode;
    preset?: Partial<TypographyPreset>;
    fontStack?: string;
  } = {},
) =>
  buildBookStyles({
    theme: resolveTheme(look.theme ?? 'paper', DEFAULT_CUSTOM_THEME),
    furigana: look.furigana ?? 'show',
    preset: { ...DEFAULT_PRESETS['epub:horizontal'], ...look.preset },
    fontStack: look.fontStack ?? null,
  });

/** All style sheets of a chapter in one. */
const allCss = (look?: Parameters<typeof styles>[0]) => {
  const { layout, paint } = styles(look);
  return `${layout}\n${paint}`;
};

/** Declarations of all rules for exactly this selector. */
function declarations(css: string, selector: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const [, selectors = '', body = ''] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (selectors.trim() !== selector) continue;
    for (const declaration of body.split(';')) {
      const [name = '', value = ''] = declaration.split(':').map((part) => part.trim());
      if (name) found[name] = value;
    }
  }
  return found;
}

describe('pictures', () => {
  const build = (imageFilter?: string) =>
    buildBookStyles({
      theme: resolveTheme('oled', DEFAULT_CUSTOM_THEME),
      furigana: 'show',
      preset: DEFAULT_PRESETS['epub:horizontal'],
      fontStack: null,
      ...(imageFilter && { imageFilter }),
    });

  it('are dimmed without touching the layout, which would move the text', () => {
    const [plain, dimmed] = [build(), build('brightness(0.85)')];
    expect(plain.imageFilter).toBeNull();
    expect(plain.paint).not.toContain('filter');
    expect(dimmed.imageFilter).toBe('brightness(0.85)');
    expect(declarations(dimmed.paint, 'img, svg image')).toEqual({
      filter: 'brightness(0.85) !important',
    });
    expect(dimmed.layout).toBe(plain.layout);
  });
});

describe('colours', () => {
  it('win over those of the book', () => {
    const css = allCss();
    expect(declarations(css, 'html, body')).toEqual({
      background: '#faf8f4 !important',
      color: '#211f1b !important',
    });
    expect(declarations(css, 'a:any-link').color).toBe('#8a3b26 !important');
    expect(declarations(css, 'body *')).toEqual({});
  });

  it('replace all others in dark themes only', () => {
    for (const theme of ['dark', 'oled', 'custom'] as const) {
      const css = allCss({ theme });
      expect(declarations(css, 'html')['color-scheme']).toBe(theme === 'custom' ? 'light' : 'dark');
      expect(declarations(css, 'body *')).toEqual({
        color: 'inherit !important',
        'background-color': 'transparent !important',
      });
    }
  });

  it.each([
    ['paper', '#faf8f4', '#211f1b', '#8a3b26'],
    ['sepia', '#f1e4cb', '#44331f', '#8c3f1d'],
    ['dark', '#1d1e20', '#dcdad5', '#e0977c'],
    ['oled', '#000000', '#d2cfc9', '#e0977c'],
    [
      'custom',
      DEFAULT_CUSTOM_THEME.background,
      DEFAULT_CUSTOM_THEME.text,
      DEFAULT_CUSTOM_THEME.link,
    ],
  ] as const)('of the theme "%s" are used exactly', (theme, background, text, link) => {
    const { paint } = styles({ theme });
    expect(declarations(paint, 'html, body')).toEqual({
      background: `${background} !important`,
      color: `${text} !important`,
    });
    expect(declarations(paint, 'a:any-link').color).toBe(`${link} !important`);
    const { highlight } = resolveTheme(theme, DEFAULT_CUSTOM_THEME).book;
    expect(declarations(paint, 'mark')['background-color']).toBe(`${highlight} !important`);
    expect(declarations(paint, '::selection')['background-color']).toContain(highlight);
    expect(contrast(highlight, text)).toBeGreaterThan(4.5);
  });

  it('never decide about the layout, and the other way round', () => {
    const { paint } = styles({ theme: 'oled', furigana: 'hide' });
    const layoutOf = (look: Parameters<typeof styles>[0]) => styles(look).layout;
    expect(paint).not.toMatch(/font|margin|padding|line-height|spacing|display|align|hyphens/);
    expect(layoutOf({ theme: 'oled', furigana: 'hide' })).toBe(layoutOf({}));
    expect(layoutOf({ preset: { fontSize: 30, fontWeight: 600 } })).not.toMatch(
      /[^-]color|opacity/,
    );
  });
});

describe('furigana', () => {
  it('sits above horizontal and beside vertical lines, which have room for it', () => {
    for (const mode of ['show', 'dim', 'hide'] as const) {
      const css = allCss({ furigana: mode });
      // The same value means "to the right" in vertical text.
      expect(declarations(css, 'ruby')).toEqual({ 'ruby-position': 'over' });
      expect(declarations(css, 'rt')['font-size']).toBe('50%');
      expect(Number(declarations(css, 'html:lang(ja)')['line-height'])).toBeGreaterThanOrEqual(
        1.75,
      );
    }
  });

  it('is shown, dimmed or hidden without ever taking it out of the text', () => {
    const readings = (mode: 'show' | 'dim' | 'hide') =>
      declarations(allCss({ furigana: mode }), 'rt');
    expect(readings('show')).not.toHaveProperty('opacity');
    expect(readings('show')).not.toHaveProperty('visibility');
    expect(readings('dim')).toMatchObject({ opacity: '0.4 !important' });
    expect(readings('hide')).toMatchObject({ visibility: 'hidden !important' });
    // That would move the text to other pages.
    for (const mode of ['show', 'dim', 'hide'] as const) {
      expect(readings(mode)).not.toHaveProperty('display');
    }
  });
});

describe('typography', () => {
  const text = 'html, body, p, li, dt, dd, td, th, blockquote, figcaption, div';

  it('leaves the design of the book alone by default', () => {
    const { layout } = styles();
    expect(declarations(layout, 'html')).toMatchObject({ 'font-size': '16px !important' });
    expect(declarations(layout, text)).toEqual({ hyphens: 'manual !important' });
    expect(declarations(layout, 'p')).toEqual({});
    expect(layout).not.toMatch(/font-weight|text-align|letter-spacing: [^0]|--kanso/);
    // Only a fallback for Japanese books without any font of their own.
    expect(layout.match(/font-family/g)).toHaveLength(1);
  });

  it('is applied to all text', () => {
    const { layout } = styles({
      preset: {
        fontSize: 26,
        fontWeight: 600,
        lineHeight: 1.9,
        letterSpacing: 0.05,
        paragraphSpacing: 1.2,
        hyphenation: true,
      },
      fontStack: `'Some Font', serif`,
    });
    const html = declarations(layout, 'html');
    expect(html['font-size']).toBe('26px !important');
    expect(html['--kanso-font-weight']).toBe('600');
    expect(declarations(layout, 'html, body')['font-weight']).toBe('600 !important');
    expect(declarations(layout, text)).toEqual({
      'line-height': '1.9 !important',
      'letter-spacing': '0.05em !important',
      hyphens: 'auto !important',
    });
    // Beside the paragraphs of vertical text, and above and below those of horizontal text.
    expect(declarations(layout, 'p')).toEqual({ 'margin-block': '1.2em !important' });
    expect(layout).toMatch(
      /body \*:not\(pre,[^{]*code[^{]*\{ font-family: 'Some Font', serif !imp/,
    );
    // Readings are not spaced like the text below them.
    expect(declarations(layout, 'rt')['letter-spacing']).toBe('0');
  });

  it('aligns text where lines start, and never touches centred text', () => {
    const align = (textAlign: TypographyPreset['textAlign']) =>
      declarations(styles({ preset: { textAlign } }).layout, 'html')['--kanso-text-align'];
    expect([align('publisher'), align('left'), align('justify')]).toEqual([
      undefined,
      'start',
      'justify',
    ]);
    expect(styles({ preset: { textAlign: 'justify' } }).layout).not.toMatch(/\bp\b[^{]*text-align/);
  });

  it('always gives the same result for the same settings', () => {
    expect(styles({ theme: 'custom' })).toEqual(styles({ theme: 'custom' }));
  });
});

describe('margins', () => {
  const place = (detected: TextLayout, options: { scrolled?: boolean; fixed?: boolean } = {}) => {
    const flow = options.scrolled ? 'scrolled' : 'paginated';
    return placeStyles(
      { ...DEFAULT_BOOK_STYLES, margins: { top: 10, bottom: 20, side: 30 } },
      resolveReadingLayout(
        { flow, verticalFlow: flow, writingMode: 'auto' },
        detected,
        options.fixed,
      ),
    );
  };

  it('are repeated beside the text of every horizontal page', () => {
    for (const placed of [
      place('ltr'),
      place('rtl'),
      place('ltr', { scrolled: true }),
      place('vertical-rl', { scrolled: true }),
    ]) {
      expect(placed.padding).toBe('10px 0px 20px');
      expect(declarations(placed.css, 'body')).toEqual({ padding: '0 30px !important' });
    }
  });

  it('surround vertical pages, whose text runs from top to bottom', () => {
    const { css, padding } = place('vertical-rl');
    expect(padding).toBe('10px 30px 20px');
    expect(declarations(css, 'body')).toEqual({ padding: '0 0px !important' });
  });

  it('do not shrink pages with a fixed design', () => {
    expect(place('ltr', { fixed: true })).toEqual({ css: '', padding: '0' });
  });
});

describe('imported fonts', () => {
  const font: CustomFont = {
    id: 'abc',
    displayName: `Evil"; } * { display: none`,
    filePath: 'fonts/abc.otf',
    format: 'otf',
    isVariable: false,
    addedAt: 0,
  };

  it('are declared with their address and format', () => {
    const css = buildFontFaceCss(font, 'blob:http://127.0.0.1/1');
    expect(css).toContain(`font-family: 'kanso-font-abc'`);
    expect(css).toContain('src: url("blob:http://127.0.0.1/1") format("opentype")');
    expect(css).toContain('font-display: block');
    expect(css).not.toContain('Evil');
    expect(css).not.toContain('font-weight');
  });

  it('offer all weights if they contain them', () => {
    const css = buildFontFaceCss({ ...font, format: 'woff2', isVariable: true }, 'blob:x');
    expect(css).toContain('format("woff2")');
    expect(css).toContain('font-weight: 100 900');
  });
});

describe('layout', () => {
  it('leaves the book alone unless something else was chosen', () => {
    expect(buildLayoutStyles({ lines: null, direction: null })).toBe('');
  });

  it('forces vertical lines', () => {
    const css = buildLayoutStyles({ lines: 'vertical', direction: 'ltr' });
    expect(declarations(css, 'html, body')).toEqual({
      'writing-mode': 'vertical-rl !important',
      direction: 'ltr !important',
    });
  });

  it('forces horizontal lines, also where a book sets them further down', () => {
    const css = buildLayoutStyles({ lines: 'horizontal', direction: 'ltr' });
    expect(declarations(css, 'html, body, body *')).toEqual({
      'writing-mode': 'horizontal-tb !important',
    });
    expect(css).not.toContain('plaintext');
  });

  it('runs pages from right to left, while each paragraph keeps its own direction', () => {
    const css = buildLayoutStyles({ lines: 'horizontal', direction: 'rtl' });
    expect(declarations(css, 'html, body').direction).toBe('rtl !important');
    expect(css).toMatch(/\bp\b[^{]*\{ unicode-bidi: plaintext; \}/);
  });
});
