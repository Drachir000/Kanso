import { shorten } from './book-text';
import { formatPercent } from './reading-progress';
import type { BookFormat } from './types';

/** A piece of text in an ebook, such as one that the search has found. */
export interface Passage {
  /** Counted from 0. */
  chapterIndex: number;
  /** Characters from the start of the chapter, as described in `chapter-text.ts`. */
  charOffset: number;
  length: number;
}

/** A place in an ebook: a passage, a CFI, or an `href` from the table of contents. */
export type JumpTarget = string | Passage;

/** Where the reader was before a jump. Belongs to a book, so a jump may also lead to another one. */
export interface ReturnSpot {
  readonly bookId: string;
  readonly bookTitle: string;
  readonly format: BookFormat;
  /** Ebooks only. */
  readonly locationCfi?: string;
  /** Comics only. */
  readonly pageIndex?: number;
  /** How far into the page for comics, and into the whole book for ebooks. */
  readonly scrollFraction: number;
  /** What the button says, such as "Ch. 12" or "Page 42". */
  readonly label: string;
}

/** The newest spot is the last one. */
export type ReturnStack = readonly ReturnSpot[];

export const MAX_RETURN_SPOTS = 20;

/** Far less than a page, even in a very long book. */
const SAME_PLACE = 0.0005;

/** Whether going from one spot to the other would not be noticeable. */
export function isSameSpot(a: ReturnSpot, b: ReturnSpot): boolean {
  if (a.bookId !== b.bookId) return false;
  if (a.pageIndex !== undefined || b.pageIndex !== undefined) return a.pageIndex === b.pageIndex;
  if (a.locationCfi !== undefined && a.locationCfi === b.locationCfi) return true;
  return Math.abs(a.scrollFraction - b.scrollFraction) < SAME_PLACE;
}

/** Repeated jumps from the same place count once. The oldest spots are forgotten first. */
export function pushReturnSpot(stack: ReturnStack, spot: ReturnSpot): ReturnStack {
  const last = stack.at(-1);
  const earlier = last && isSameSpot(last, spot) ? stack.slice(0, -1) : stack;
  return [...earlier, spot].slice(-MAX_RETURN_SPOTS);
}

export function popReturnSpot(stack: ReturnStack): {
  spot: ReturnSpot | null;
  stack: ReturnStack;
} {
  return { spot: stack.at(-1) ?? null, stack: stack.slice(0, -1) };
}

const NUMBERED_CHAPTER = /^(?:chapter|ch\.?)?\s*(\d{1,4})\s*(?:[:.\-–—].*)?$/i;
const MAX_LABEL_LENGTH = 24;

/** `Ch. 3`, the shortened title, or the percentage if the chapter has none. */
export function chapterLabel(chapterTitle: string, percent: number): string {
  const title = chapterTitle.trim();
  const number = NUMBERED_CHAPTER.exec(title)?.[1];
  if (number) return `Ch. ${Number(number)}`;
  return title ? shorten(title, MAX_LABEL_LENGTH) : formatPercent(percent);
}

/** Such as "Vol. 2, Ch. 4", as far as that is known. */
export function storyPlaceLabel(place: {
  seriesIndex: number | null;
  chapterIndex: number;
  chapterTitle: string;
}): string {
  const { seriesIndex, chapterIndex, chapterTitle } = place;
  const chapter =
    chapterTitle.trim() === '' ? `Section ${chapterIndex + 1}` : chapterLabel(chapterTitle, 0);
  return seriesIndex === null ? chapter : `Vol. ${seriesIndex}, ${chapter}`;
}

export const pageLabel = (pageIndex: number): string => `Page ${pageIndex + 1}`;
