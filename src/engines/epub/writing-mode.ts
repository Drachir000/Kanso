import type { FoliateBook, FoliateSection } from 'foliate-js/view.js';
import { pickLanguage } from '@/core/book-text';
import {
  detectTextLayout,
  findImportedStyles,
  findWritingModeRules,
  type ChapterLayout,
  type TextLayout,
} from '@/core/reading-mode';
import { readDeclaredWritingMode } from './book-metadata';

/** Style sheets may import each other in circles. */
const MAX_IMPORT_DEPTH = 4;

/** Finds out how a book is meant to be read, before any of it is shown. */
export async function detectBookLayout(book: FoliateBook): Promise<TextLayout> {
  const main = await predictLayout(book).catch((error: unknown) => {
    // Says nothing about the direction. If the chapter really is broken, showing it will fail.
    console.info('Could not check the styles of the book', error);
    return { isVertical: false, isRtl: false };
  });
  return detectTextLayout(readDeclaredWritingMode(book), main);
}

/**
 * Reads the layout again from a chapter on the screen, which is always right. Null for all but
 * the main chapter, since the others may differ from the book.
 */
export function detectShownLayout(
  book: FoliateBook,
  { index, doc }: { index: number; doc: Document },
): TextLayout | null {
  if (book.sections[index] !== findMainSection(book)) return null;
  return detectTextLayout(readDeclaredWritingMode(book), readChapterLayout(doc));
}

/** How a chapter on the screen is laid out. */
export function readChapterLayout(doc: Document): ChapterLayout {
  const style = doc.defaultView?.getComputedStyle(doc.body);
  return {
    isVertical: style?.writingMode.startsWith('vertical') ?? false,
    // The same signs that foliate-js goes by when it puts the pages in order.
    isRtl:
      style?.direction === 'rtl' || doc.body.dir === 'rtl' || doc.documentElement.dir === 'rtl',
  };
}

/**
 * The longest chapter stands for the whole book. Covers and title pages are often horizontal in
 * vertical books, but they are short.
 */
function findMainSection(book: FoliateBook): FoliateSection | null {
  let main: FoliateSection | null = null;
  for (const section of book.sections) {
    if (section.linear !== 'no' && (section.size ?? 0) > (main?.size ?? -1)) main = section;
  }
  return main;
}

/** The layout that a chapter will have, judging by its markup and style sheets. */
async function predictLayout(book: FoliateBook): Promise<ChapterLayout> {
  const section = findMainSection(book);
  const doc = await section?.createDocument?.();
  const root = doc?.documentElement;
  if (!section || !doc || !root) return { isVertical: false, isRtl: false };

  const roots = [root, doc.querySelector('body')].filter((element) => element !== null);
  const sheets = await Promise.all(
    [...doc.querySelectorAll('style, link[rel~="stylesheet"][href]')].map(async (element) => {
      const href = element.getAttribute('href');
      if (href === null) return element.textContent;
      return loadStyles(book, section.resolveHref?.(href) ?? href);
    }),
  );
  const inline = roots.map((element) => {
    return `${element.localName} { ${element.getAttribute('style') ?? ''} }`;
  });

  // Like in a browser, the last rule that applies wins.
  const rule = findWritingModeRules([...sheets, ...inline].join('\n')).findLast(({ selector }) =>
    roots.some((element) => matches(element, selector)),
  );
  const directions = roots.map((element) => element.getAttribute('dir')?.toLowerCase());
  return {
    isVertical: rule?.isVertical ?? false,
    isRtl: directions.includes('rtl') || (!directions[0] && hasRtlLanguage(book)),
  };
}

/** foliate-js goes by the language of a book if its chapters name no direction. */
function hasRtlLanguage(book: FoliateBook): boolean {
  try {
    // Browsers offer the same information in two ways, and TypeScript knows neither.
    const locale = new Intl.Locale(pickLanguage(book.metadata?.language)) as Intl.Locale & {
      getTextInfo?: () => { direction: string };
      textInfo?: { direction: string };
    };
    return (locale.getTextInfo?.() ?? locale.textInfo)?.direction === 'rtl';
  } catch {
    // Not a valid language tag.
    return false;
  }
}

/** Text of a style sheet with everything that it imports in front. */
async function loadStyles(book: FoliateBook, path: string, depth = 0): Promise<string> {
  const css = (await book.loadText?.(path)) ?? '';
  if (depth >= MAX_IMPORT_DEPTH) return css;
  const imported = await Promise.all(
    findImportedStyles(css).map((address) => loadStyles(book, resolve(address, path), depth + 1)),
  );
  return [...imported, css].join('\n');
}

/** Paths in a book are relative to the file that contains them. */
function resolve(address: string, base: string): string {
  const { pathname } = new URL(address, new URL(base, 'https://book.invalid/'));
  return decodeURI(pathname.slice(1));
}

function matches(element: Element, selector: string): boolean {
  try {
    return element.matches(selector);
  } catch {
    // Books contain selectors that no browser understands.
    return false;
  }
}
