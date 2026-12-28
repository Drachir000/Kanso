import { customFontFamily, MINCHO, type CustomFont, type FontFormat } from './fonts';
import type { ForcedLayout } from './reading-mode';
import type { ResolvedTheme } from './themes';
import type { FuriganaMode } from './types';
import type { TypographyPreset } from './typography';

/*
 * Style sheets for the pages of a book. They are added after the book's own styles.
 *
 * Only readings that the publisher put into the book are styled. Nothing here adds any.
 */

/** Elements that hold running text. Headings are left out, since they have a design of their own. */
const TEXT = 'html, body, p, li, dt, dd, td, th, blockquote, figcaption, div';
const HEADINGS = 'h1, h2, h3, h4, h5, h6';
/** Elements that need the font they have. */
const FIXED_FONTS = 'pre, pre *, code, code *, kbd, samp, tt, math, math *, svg, svg *';

/**
 * Colours and visibility. Nothing in here may ever move the text. `imageFilter` dims pictures, for
 * example with `brightness(0.85)`.
 */
export function buildPaintCss(
  theme: ResolvedTheme,
  furigana: FuriganaMode,
  imageFilter: string | null = null,
): string {
  const { background, text, link, highlight } = theme.book;
  const rules = [`html { color-scheme: ${theme.isDark ? 'dark' : 'light'}; }`];
  if (theme.replacesBookColors) {
    rules.push('body * { color: inherit !important; background-color: transparent !important; }');
  }
  rules.push(
    `html, body { background: ${background} !important; color: ${text} !important; }`,
    `a:any-link { color: ${link} !important; }`,
    `mark { background-color: ${highlight} !important; color: inherit !important; }`,
    // Chromium would mix a colour without any transparency with white.
    `::selection { background-color: ${highlight}fe; }`,
  );
  if (furigana === 'dim') rules.push(`rt { opacity: ${theme.furiganaDim} !important; }`);
  // Not `display: none`, which would move the text whenever readings are shown or hidden.
  if (furigana === 'hide') rules.push('rt { visibility: hidden !important; }');
  // Covers are often SVG files with a picture inside.
  if (imageFilter) rules.push(`img, svg image { filter: ${imageFilter} !important; }`);
  return rules.join('\n');
}

/** Everything that decides where text ends up, except for the margins. */
export function buildTypographyCss(preset: TypographyPreset, fontStack: string | null): string {
  const { fontSize, fontWeight, lineHeight, letterSpacing, paragraphSpacing } = preset;
  const rules = [
    `html { font-size: ${fontSize}px !important; line-height: 1.5; }`,
    // A fallback for books that name no font. Some systems would pick one without vertical
    // metrics, and its characters overlap. `:where` lets every rule of the book win.
    `:where(html:lang(ja)) { font-family: ${MINCHO}; }`,
    // Leaves room for readings. With less, lines with and without them would be spaced unevenly.
    'html:lang(ja) { line-height: 1.75; }',
    // `over` is above horizontal lines and to the right of vertical ones.
    'ruby { ruby-position: over; }',
    'rt { font-size: 50%; line-height: 1; text-indent: 0; letter-spacing: 0; }',
  ];
  if (fontStack !== null) {
    rules.push(`html, body, body *:not(${FIXED_FONTS}) { font-family: ${fontStack} !important; }`);
  }
  // `publisher-css.ts` makes the styles of the book use these properties.
  if (fontWeight !== null) {
    rules.push(
      `html { --kanso-font-weight: ${fontWeight}; }`,
      `html, body { font-weight: ${fontWeight} !important; }`,
    );
  }
  if (preset.textAlign !== 'publisher') {
    // The side where lines start, which is not the left one in every language.
    const align = preset.textAlign === 'left' ? 'start' : 'justify';
    rules.push(
      `html { --kanso-text-align: ${align}; }`,
      `html, body, [align='left' i], [align='justify' i] { text-align: ${align} !important; }`,
      `:where(${HEADINGS}) { text-align: start; }`,
    );
  }
  if (lineHeight !== null) rules.push(`${TEXT} { line-height: ${lineHeight} !important; }`);
  if (letterSpacing !== 0) rules.push(`${TEXT} { letter-spacing: ${letterSpacing}em !important; }`);
  // The space between paragraphs is beside them in vertical text. Margins that meet are not added.
  if (paragraphSpacing !== null) {
    rules.push(`p { margin-block: ${paragraphSpacing}em !important; }`);
  }
  rules.push(
    `${TEXT} { hyphens: ${preset.hyphenation ? 'auto' : 'manual'} !important; }`,
    `${HEADINGS} { hyphens: manual !important; }`,
  );
  return rules.join('\n');
}

/**
 * Space on both sides of the text. Padding of the body is repeated on every page, because the pages
 * are columns of one long body.
 */
export function buildSideMarginCss(side: number): string {
  return `body { padding: 0 ${side}px !important; }`;
}

const FORMAT_HINTS: Readonly<Record<FontFormat, string>> = {
  ttf: 'truetype',
  otf: 'opentype',
  woff2: 'woff2',
};

/** Makes an imported font available. `url` must be absolute. */
export function buildFontFaceCss(font: CustomFont, url: string): string {
  return [
    '@font-face {',
    `  font-family: '${customFontFamily(font)}';`,
    `  src: url("${url}") format("${FORMAT_HINTS[font.format]}");`,
    // For other fonts, this would keep the browser from making bold text bold.
    ...(font.isVariable ? ['  font-weight: 100 900;'] : []),
    // Showing another font first would move the text twice.
    '  font-display: block;',
    '}',
  ].join('\n');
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
