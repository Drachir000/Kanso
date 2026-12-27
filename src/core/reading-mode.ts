import type { ReadingFlow, WritingMode } from './types';

/** How lines and pages run, once `auto` has been resolved. */
export type TextLayout = Exclude<WritingMode, 'auto'>;

/** The side of the screen that the next page comes from: `ltr` means right, `rtl` means left. */
export type PageDirection = 'ltr' | 'rtl';

export interface ReadingPreferences {
  /** Flow for books with horizontal text. */
  flow: ReadingFlow;
  /** Flow for books with vertical text. */
  verticalFlow: ReadingFlow;
  /** The reader's choice for this one book. */
  writingMode: WritingMode;
}

/** Changes to a book's own styles. Null leaves that part as the publisher made it. */
export interface ForcedLayout {
  readonly lines: 'horizontal' | 'vertical' | null;
  /** Direction of the text within a line. Vertical text is `ltr`, which means top to bottom. */
  readonly direction: PageDirection | null;
}

export interface ReadingLayout {
  readonly flow: ReadingFlow;
  /** What `auto` means for this book. */
  readonly detected: TextLayout;
  /** What the book should look like: the reader's choice, or else what was detected. */
  readonly chosen: TextLayout;
  /** What is on screen. Differs from `chosen` only while a vertical book is being scrolled. */
  readonly shown: TextLayout;
  readonly direction: PageDirection;
  readonly forced: ForcedLayout;
  /** Pages with a fixed design, such as picture books, cannot be scrolled or restyled. */
  readonly fixedPages: boolean;
}

/**
 * Continuous scrolling always goes down and shows horizontal lines. Vertical lines would need
 * sideways scrolling. So a vertical book gets horizontal lines while it is scrolled, and its own
 * ones back as soon as it has pages again.
 */
export function resolveReadingLayout(
  { flow, verticalFlow, writingMode }: ReadingPreferences,
  detected: TextLayout,
  fixedPages = false,
): ReadingLayout {
  const chosen = writingMode === 'auto' ? detected : writingMode;
  const usedFlow = fixedPages ? 'paginated' : chosen === 'vertical-rl' ? verticalFlow : flow;
  const isScrolled = usedFlow === 'scrolled';
  const isTurned = isScrolled && chosen === 'vertical-rl';
  const shown = isTurned ? 'ltr' : chosen;
  const isOverridden = !fixedPages && (writingMode !== 'auto' || isTurned);

  return {
    flow: usedFlow,
    detected,
    chosen,
    shown,
    direction: shown === 'ltr' ? 'ltr' : 'rtl',
    forced: {
      // Single chapters may be vertical in a book that is not, so scrolling never leaves it open.
      lines: isScrolled
        ? 'horizontal'
        : isOverridden
          ? shown === 'vertical-rl'
            ? 'vertical'
            : 'horizontal'
          : null,
      direction: isOverridden ? (shown === 'rtl' ? 'rtl' : 'ltr') : null,
    },
    fixedPages,
  };
}

/** Whether the pages must be built again to get from one layout to the other. */
export function needsNewPages(from: ReadingLayout, to: ReadingLayout): boolean {
  return (
    from.flow !== to.flow ||
    from.forced.lines !== to.forced.lines ||
    from.forced.direction !== to.forced.direction
  );
}

/** Decides what a tap, key or swipe towards one side of the screen does. */
export function stepTowards(side: 'left' | 'right', direction: PageDirection): 'forward' | 'back' {
  return (side === 'right') === (direction === 'ltr') ? 'forward' : 'back';
}

/** How the text of one chapter runs. */
export interface ChapterLayout {
  isVertical: boolean;
  isRtl: boolean;
}

/**
 * Combines what the package of a book declares with the look of its main chapter. Vertical text
 * always counts, because some books have it without declaring any direction. Right-to-left text
 * only counts if nothing is declared: pages may run the other way on purpose.
 */
export function detectTextLayout(declared: WritingMode, main: ChapterLayout): TextLayout {
  if (declared === 'vertical-rl' || main.isVertical) return 'vertical-rl';
  return declared === 'rtl' || (declared === 'auto' && main.isRtl) ? 'rtl' : 'ltr';
}

export interface WritingModeRule {
  selector: string;
  isVertical: boolean;
}

const COMMENT = /\/\*[\s\S]*?\*\//g;
const RULE = /([^{}]+)\{([^{}]*)\}/g;
/** Older Japanese books only use the prefixed forms, and `tb-rl` is the value before CSS 3. */
const WRITING_MODE = /(?:^|[;\s])(?:-(?:epub|webkit)-)?writing-mode\s*:\s*([a-z-]+)/gi;
const IMPORT = /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)/gi;

/**
 * Finds the rules that set a writing mode, in the order of the style sheet. Common templates for
 * Japanese books contain rules for both directions, so the caller has to check the selectors.
 */
export function findWritingModeRules(css: string): WritingModeRule[] {
  const rules: WritingModeRule[] = [];
  for (const [, prelude = '', body = ''] of css.replace(COMMENT, '').matchAll(RULE)) {
    const value = [...body.matchAll(WRITING_MODE)].at(-1)?.[1]?.toLowerCase();
    if (!value) continue;
    const isVertical = value.startsWith('vertical') || value === 'tb-rl';
    // `@charset` and `@import` have no block of their own and end up in front of the selector.
    const selectors = prelude.slice(prelude.lastIndexOf(';') + 1);
    for (const selector of selectors.split(',')) {
      if (selector.trim()) rules.push({ selector: selector.trim(), isVertical });
    }
  }
  return rules;
}

/** Addresses of the style sheets that a style sheet imports. */
export function findImportedStyles(css: string): string[] {
  return [...css.replace(COMMENT, '').matchAll(IMPORT)].flatMap(([, address]) => address ?? []);
}
