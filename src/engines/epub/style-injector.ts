import type { ReadingLayout } from '@/core/reading-mode';
import {
  buildLayoutStyles,
  buildPaintCss,
  buildSideMarginCss,
  buildTypographyCss,
} from '@/core/reader-css';
import type { ResolvedTheme } from '@/core/themes';
import type { FuriganaMode } from '@/core/types';
import type { TypographyPreset } from '@/core/typography';

/** Space around the text, in CSS pixels. */
export interface PageMargins {
  readonly top: number;
  readonly bottom: number;
  /** Left and right. */
  readonly side: number;
}

/** How the pages of a book look. Each part is changed in the cheapest way that works for it. */
export interface BookStyles {
  /** Colours and visibility. Must not move any text, because nobody checks where it went. */
  readonly paint: string;
  /** Everything else, such as fonts and spacing. Breaks the text into other pages. */
  readonly layout: string;
  readonly margins: PageMargins;
  /** `@font-face` rules with absolute addresses. */
  readonly fontFaces: string;
  /** For pages with a fixed design, which no style sheet reaches. `paint` has it for all others. */
  readonly imageFilter: string | null;
}

export const DEFAULT_BOOK_STYLES: BookStyles = {
  paint: '',
  layout: '',
  margins: { top: 0, bottom: 0, side: 28 },
  fontFaces: '',
  imageFilter: null,
};

export function buildBookStyles(look: {
  theme: ResolvedTheme;
  furigana: FuriganaMode;
  preset: TypographyPreset;
  /** Null for the publisher's fonts. */
  fontStack: string | null;
  /** Dims pictures. Null leaves them as they are. */
  imageFilter?: string | null;
}): Omit<BookStyles, 'fontFaces'> {
  const { theme, furigana, preset, fontStack, imageFilter = null } = look;
  return {
    imageFilter,
    paint: buildPaintCss(theme, furigana, imageFilter),
    layout: buildTypographyCss(preset, fontStack),
    margins: { top: preset.marginTop, bottom: preset.marginBottom, side: preset.marginSide },
  };
}

/** What the style sheet of the chapters and the element around them have to contribute. */
export interface PlacedStyles {
  css: string;
  /** Padding of the element that holds the pages. */
  padding: string;
}

/**
 * Splits the margins between the chapters and the element around them. Only space along the lines
 * can be part of a chapter, where it is repeated on every page. The advantage is that horizontal
 * pages then slide across the whole screen instead of being cut off at the margin.
 */
export function placeStyles(styles: BookStyles, layout: ReadingLayout): PlacedStyles {
  if (layout.fixedPages) return { css: '', padding: '0' };
  const { top, bottom, side } = styles.margins;
  const isVertical = layout.shown === 'vertical-rl';
  return {
    css: [
      styles.layout,
      buildSideMarginCss(isVertical ? 0 : side),
      buildLayoutStyles(layout.forced),
      styles.paint,
    ].join('\n'),
    padding: `${top}px ${isVertical ? side : 0}px ${bottom}px`,
  };
}

/**
 * Puts `@font-face` rules into every chapter. Fonts of the app do not exist there, because each
 * chapter is a document of its own.
 *
 * They have their own `<style>` element. Whenever the text of a style sheet changes, the browser
 * loads all fonts in it again. With everything in one, the text would flicker at each step of a slider.
 */
export class FontFaceInjector {
  private css = '';
  private readonly sheets = new Set<HTMLStyleElement>();

  /** Call this for every chapter that has loaded. */
  addTo(doc: Document): void {
    const sheet = doc.createElement('style');
    sheet.textContent = this.css;
    // Chapters may also be plain SVG images, which have no head.
    (doc.querySelector('head') ?? doc.documentElement).append(sheet);
    this.forgetClosed();
    this.sheets.add(sheet);
  }

  update(css: string): void {
    if (css === this.css) return;
    this.css = css;
    this.forgetClosed();
    for (const sheet of this.sheets) sheet.textContent = css;
  }

  /** A document without a window belongs to a chapter that is not on the page any more. */
  private forgetClosed(): void {
    for (const sheet of this.sheets) {
      if (!sheet.ownerDocument.defaultView) this.sheets.delete(sheet);
    }
  }
}
