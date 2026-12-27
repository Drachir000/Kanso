import type { ForcedLayout } from '@/core/reading-mode';
import type { FuriganaMode } from '@/core/types';

export interface BookColors {
  background: string;
  text: string;
  link: string;
  /** Opacity of dimmed furigana, 0..1. */
  furiganaDim: string;
  isDark: boolean;
}

/**
 * Style sheet that is added after the book's own styles, so pages match the app's theme.
 *
 * Only readings that the publisher put into the book are styled. Nothing here adds any.
 */
export function buildBookStyles(colors: BookColors, furigana: FuriganaMode): string {
  const { background, text, link, isDark } = colors;
  const base = `
html { color-scheme: ${isDark ? 'dark' : 'light'}; line-height: 1.5; }
html, body { background: ${background} !important; color: ${text} !important; }
a:any-link { color: ${link} !important; }`;
  // Books often set black text or white boxes, which would be unreadable or glaring here.
  const darkOnly = `
body * { color: inherit !important; background-color: transparent !important; }`;
  return [isDark ? darkOnly : '', base, buildRubyStyles(colors, furigana)].join('');
}

function buildRubyStyles({ furiganaDim }: BookColors, furigana: FuriganaMode): string {
  // `over` is above horizontal lines and to the right of vertical ones. The line height leaves
  // room for readings. With less, lines with and without furigana would be spaced unevenly.
  // The fonts are a fallback for books that name none. Some systems would pick one without
  // vertical metrics, and its characters overlap. `:where` lets every rule of the book win.
  const base = `
:where(html:lang(ja)) { font-family: 'Noto Serif CJK JP', 'Noto Sans CJK JP', serif; }
html:lang(ja) { line-height: 1.75; }
ruby { ruby-position: over; }
rt { font-size: 50%; line-height: 1; text-indent: 0; letter-spacing: 0; }`;
  if (furigana === 'dim') return `${base}\nrt { opacity: ${furiganaDim} !important; }`;
  // Not `display: none`, which would move the text whenever readings are shown or hidden.
  if (furigana === 'hide') return `${base}\nrt { visibility: hidden !important; }`;
  return base;
}

/** Elements that hold a paragraph of their own. */
const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, dt, dd, td, th, blockquote, figcaption, div';

/** Style sheet for a layout that differs from the one the publisher chose. Empty if none does. */
export function buildLayoutStyles({ lines, direction }: ForcedLayout): string {
  const rules: string[] = [];
  if (lines === 'horizontal') {
    // Vertical text may also be set further down, on a wrapper around the whole chapter.
    rules.push('html, body, body * { writing-mode: horizontal-tb !important; }');
  }
  if (lines === 'vertical') rules.push('html, body { writing-mode: vertical-rl !important; }');
  if (direction) rules.push(`html, body { direction: ${direction} !important; }`);
  if (direction === 'rtl') {
    // Pages run from right to left, while each paragraph keeps the direction of its script.
    rules.push(`${BLOCKS} { unicode-bidi: plaintext; }`);
  }
  return rules.join('\n');
}
