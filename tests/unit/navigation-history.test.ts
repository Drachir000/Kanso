import { describe, expect, it } from 'vitest';
import {
  chapterLabel,
  MAX_RETURN_SPOTS,
  pageLabel,
  popReturnSpot,
  pushReturnSpot,
  storyPlaceLabel,
  type ReturnSpot,
  type ReturnStack,
} from '@/core/navigation-history';

const ebookSpot = (chapter: number, extra: Partial<ReturnSpot> = {}): ReturnSpot => ({
  bookId: 'novel',
  bookTitle: 'A Novel',
  format: 'epub',
  locationCfi: `epubcfi(/6/${chapter * 2}!/4/2/1:0)`,
  scrollFraction: chapter / 100,
  label: `Ch. ${chapter}`,
  ...extra,
});

const comicSpot = (pageIndex: number, scrollFraction = 0): ReturnSpot => ({
  bookId: 'manga',
  bookTitle: 'A Manga',
  format: 'cbz',
  pageIndex,
  scrollFraction,
  label: pageLabel(pageIndex),
});

const push = (...spots: ReturnSpot[]) => spots.reduce<ReturnStack>(pushReturnSpot, []);

describe('return spots', () => {
  it('come back in reverse order', () => {
    const stack = push(ebookSpot(1), ebookSpot(5));
    const first = popReturnSpot(stack);
    expect(first.spot).toEqual(ebookSpot(5));
    const second = popReturnSpot(first.stack);
    expect(second.spot).toEqual(ebookSpot(1));
    expect(popReturnSpot(second.stack)).toEqual({ spot: null, stack: [] });
    // The stack that was passed in stays as it was.
    expect(stack).toHaveLength(2);
  });

  it('count jumps from the same place once', () => {
    expect(push(ebookSpot(3), ebookSpot(3))).toHaveLength(1);
    // Another CFI for almost the same place, such as after another font size.
    const nearby = ebookSpot(3, { locationCfi: 'epubcfi(/6/6!/4/2/1:7)', scrollFraction: 0.0301 });
    expect(push(ebookSpot(3), nearby)).toEqual([nearby]);
    expect(push(comicSpot(4, 0.1), comicSpot(4, 0.6))).toEqual([comicSpot(4, 0.6)]);
  });

  it('stay separate if they are only visited again', () => {
    expect(push(ebookSpot(3), ebookSpot(5), ebookSpot(3))).toHaveLength(3);
    expect(push(comicSpot(4), comicSpot(5))).toHaveLength(2);
  });

  it('may belong to different books', () => {
    const sequel = ebookSpot(3, { bookId: 'sequel' });
    const stack = push(ebookSpot(3), sequel, comicSpot(41, 0.25));
    expect(stack.map(({ bookId, label }) => [bookId, label])).toEqual([
      ['novel', 'Ch. 3'],
      ['sequel', 'Ch. 3'],
      ['manga', 'Page 42'],
    ]);
  });

  it('are forgotten when there are too many', () => {
    const stack = push(...Array.from({ length: MAX_RETURN_SPOTS + 5 }, (_, i) => ebookSpot(i + 1)));
    expect(stack).toHaveLength(MAX_RETURN_SPOTS);
    expect(stack[0]).toEqual(ebookSpot(6));
  });
});

describe('labels', () => {
  it('name a place in a series', () => {
    const place = { seriesIndex: 2, chapterIndex: 5, chapterTitle: 'Chapter 4: The Village' };
    expect(storyPlaceLabel(place)).toBe('Vol. 2, Ch. 4');
    expect(storyPlaceLabel({ ...place, seriesIndex: 4.5 })).toBe('Vol. 4.5, Ch. 4');
    expect(storyPlaceLabel({ ...place, seriesIndex: null })).toBe('Ch. 4');
    expect(storyPlaceLabel({ ...place, seriesIndex: 0, chapterTitle: 'Prologue' })).toBe(
      'Vol. 0, Prologue',
    );
    expect(storyPlaceLabel({ ...place, chapterTitle: ' ' })).toBe('Vol. 2, Section 6');
  });

  it.each([
    ['Chapter 3', 'Ch. 3'],
    ['Chapter 12: The Storm', 'Ch. 12'],
    ['CHAPTER 007 – Return', 'Ch. 7'],
    ['Ch. 4', 'Ch. 4'],
    ['5', 'Ch. 5'],
    ['Chapter One', 'Chapter One'],
    ['Interlude 2', 'Interlude 2'],
    ['第三章　灯台', '第三章　灯台'],
    ['The very long title of a chapter', 'The very long title of…'],
    ['  ', '41%'],
  ])('%j becomes %j', (title, label) => expect(chapterLabel(title, 41.9)).toBe(label));
});
