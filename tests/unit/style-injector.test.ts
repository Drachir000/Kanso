import { describe, expect, it } from 'vitest';
import { buildBookStyles, buildLayoutStyles, type BookColors } from '@/engines/epub/style-injector';

const colors: BookColors = {
  background: '#faf8f4',
  text: '#211f1b',
  link: '#8a3b26',
  furiganaDim: '0.4',
  isDark: false,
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

describe('colours', () => {
  it('win over those of the book', () => {
    const css = buildBookStyles(colors, 'show');
    expect(declarations(css, 'html, body')).toEqual({
      background: '#faf8f4 !important',
      color: '#211f1b !important',
    });
    expect(declarations(css, 'a:any-link').color).toBe('#8a3b26 !important');
    expect(declarations(css, 'body *')).toEqual({});
  });

  it('replace all others in dark themes only', () => {
    const css = buildBookStyles({ ...colors, isDark: true }, 'show');
    expect(declarations(css, 'html')['color-scheme']).toBe('dark');
    expect(declarations(css, 'body *')).toEqual({
      color: 'inherit !important',
      'background-color': 'transparent !important',
    });
  });
});

describe('furigana', () => {
  it('sits above horizontal and beside vertical lines, which have room for it', () => {
    for (const mode of ['show', 'dim', 'hide'] as const) {
      const css = buildBookStyles(colors, mode);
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
      declarations(buildBookStyles(colors, mode), 'rt');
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
