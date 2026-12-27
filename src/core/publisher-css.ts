/** The size of text in a browser, which books take for granted when they use absolute sizes. */
const BASE_FONT_PX = 16;
const PX_PER_PT = 96 / 72;

const ABSOLUTE_SIZE = /((?:^|[;{\s/])(?:font-size|line-height)\s*:\s*)(\d*\.?\d+)(px|pt)\b/gi;
const NORMAL_WEIGHT = /((?:^|[;{\s/])font-weight\s*:\s*)(normal|400)\b/gi;
const PLAIN_ALIGNMENT = /((?:^|[;{\s/])text-align\s*:\s*)(left|justify|start)\b/gi;

/**
 * Changes the style sheet of a book so that the reader's typography can work with it:
 *
 * - Absolute text sizes become relative to the size that the reader chose.
 * - Normal weight and plain alignment can be replaced through a custom property. Without one, they
 *   stay what they were. Overriding them for all paragraphs instead would also flatten bold text and
 *   centred titles, which books often build from plain paragraphs.
 */
export function adaptPublisherCss(css: string): string {
  return css
    .replace(ABSOLUTE_SIZE, (_, property: string, size: string, unit: string) => {
      const pixels = parseFloat(size) * (unit.toLowerCase() === 'pt' ? PX_PER_PT : 1);
      return `${property}${Number((pixels / BASE_FONT_PX).toFixed(4))}rem`;
    })
    .replace(NORMAL_WEIGHT, '$1var(--kanso-font-weight, $2)')
    .replace(PLAIN_ALIGNMENT, '$1var(--kanso-text-align, $2)');
}

const STYLE_ELEMENT = /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi;
/** Quotes and angle brackets inside of the value are escaped, because a serializer wrote it. */
const STYLE_ATTRIBUTE = /(<[^<>]*?\sstyle=")([^"]*)(")/gi;

/** The same for the styles inside of a chapter. Its text stays untouched. */
export function adaptPublisherMarkup(markup: string): string {
  const adapt = (_: string, before: string, css: string, after: string) =>
    before + adaptPublisherCss(css) + after;
  return markup.replace(STYLE_ELEMENT, adapt).replace(STYLE_ATTRIBUTE, adapt);
}
