import { describe, expect, it } from 'vitest';
import {
  isWithinSpoilerBoundary,
  rankFirstMentions,
  type StoryPosition,
} from '@/core/spoiler-guard';

const at = (changes: Partial<StoryPosition> = {}): StoryPosition => ({
  bookId: 'vol2',
  seriesId: 'jura',
  seriesIndex: 2,
  chapterIndex: 2,
  charOffset: 200,
  ...changes,
});
const volume = (seriesIndex: number | null, changes: Partial<StoryPosition> = {}) =>
  at({ bookId: `vol${seriesIndex}`, seriesIndex, ...changes });

/** Somewhere in the second volume. */
const cursor = at();

describe('in a series, the reader may see', () => {
  it.each([
    ['the start of an earlier volume', volume(1, { chapterIndex: 0, charOffset: 0 })],
    ['the end of an earlier volume', volume(1, { chapterIndex: 99, charOffset: 99_999 })],
    ['a side story between two volumes', volume(1.5, { chapterIndex: 7 })],
    ['a prologue with the number 0', volume(0, { chapterIndex: 7 })],
    ['a volume with a negative number', volume(-1, { chapterIndex: 7 })],
    ['an earlier chapter of this volume', at({ chapterIndex: 1, charOffset: 99_999 })],
    ['an earlier place in this chapter', at({ charOffset: 50 })],
    ['the very place where they are', at()],
  ])('%s', (_name, candidate) => expect(isWithinSpoilerBoundary(candidate, cursor)).toBe(true));
});

describe('in a series, the reader never sees', () => {
  it.each([
    ['a later volume', volume(3, { chapterIndex: 0, charOffset: 0 })],
    ['a side story after this volume', volume(2.5, { chapterIndex: 0, charOffset: 0 })],
    ['another book with the same number', at({ bookId: 'x', chapterIndex: 0, charOffset: 0 })],
    ['a later chapter of this volume', at({ chapterIndex: 4, charOffset: 0 })],
    ['the next chapter of this volume', at({ chapterIndex: 3, charOffset: 0 })],
    ['a later place in this chapter', at({ charOffset: 500 })],
    ['the very next character', at({ charOffset: 201 })],
    ['a book without a number', volume(null, { chapterIndex: 0, charOffset: 0 })],
    ['another series', volume(1, { seriesId: 'other' })],
    ['a book that belongs to no series', volume(1, { seriesId: null })],
  ])('%s', (_name, candidate) => expect(isWithinSpoilerBoundary(candidate, cursor)).toBe(false));
});

describe('in a book of a series whose number is unknown', () => {
  const unnumbered = volume(null);

  it('the reader sees what they have read of this book', () => {
    expect(isWithinSpoilerBoundary({ ...unnumbered, charOffset: 200 }, unnumbered)).toBe(true);
    expect(isWithinSpoilerBoundary({ ...unnumbered, charOffset: 201 }, unnumbered)).toBe(false);
    expect(isWithinSpoilerBoundary({ ...unnumbered, chapterIndex: 3 }, unnumbered)).toBe(false);
  });

  it.each([-1, 0, 1, 3])('nothing of volume %s, since nobody knows which comes first', (number) => {
    expect(isWithinSpoilerBoundary(volume(number, { chapterIndex: 0 }), unnumbered)).toBe(false);
  });

  it('nothing of another book without a number', () => {
    const other = { ...unnumbered, bookId: 'other', chapterIndex: 0, charOffset: 0 };
    expect(isWithinSpoilerBoundary(other, unnumbered)).toBe(false);
  });
});

describe('in a book without a series', () => {
  const alone = at({ bookId: 'alone', seriesId: null, seriesIndex: null });

  it.each([
    [{ chapterIndex: 1, charOffset: 999 }, true],
    [{ charOffset: 199 }, true],
    [{ charOffset: 200 }, true],
    [{ charOffset: 201 }, false],
    [{ chapterIndex: 3, charOffset: 0 }, false],
    [{ bookId: 'other', chapterIndex: 0, charOffset: 0 }, false],
    [{ bookId: 'other', seriesIndex: 1, chapterIndex: 0, charOffset: 0 }, false],
  ])('%o is visible: %s', (changes, isVisible) => {
    expect(isWithinSpoilerBoundary({ ...alone, ...changes }, alone)).toBe(isVisible);
    // A number without a series means nothing.
    const numbered = { ...alone, seriesIndex: 2 };
    expect(isWithinSpoilerBoundary({ ...alone, ...changes }, numbered)).toBe(isVisible);
  });
});

describe('ranking mentions', () => {
  const mentions = [
    at({ charOffset: 200 }),
    at({ chapterIndex: 4 }),
    volume(3, { chapterIndex: 0 }),
    at({ chapterIndex: 0, charOffset: 80 }),
    volume(1, { chapterIndex: 10, charOffset: 5 }),
    volume(1, { chapterIndex: 2, charOffset: 700 }),
    volume(1, { chapterIndex: 2, charOffset: 90 }),
    at({ charOffset: 10 }),
    volume(null, { chapterIndex: 0, charOffset: 0 }),
    volume(1.5, { chapterIndex: 0, charOffset: 0 }),
    at({ charOffset: 201 }),
  ];

  it('follows the story and leaves out everything that comes later', () => {
    const { earliest, firstFive } = rankFirstMentions(mentions, cursor);
    expect(earliest).toBe(mentions[6]);
    expect(firstFive).toEqual([6, 5, 4, 9, 3].map((index) => mentions[index]));
  });

  it('finds nothing if everything comes later', () => {
    expect(rankFirstMentions([volume(3), at({ charOffset: 201 })], cursor)).toEqual({
      earliest: null,
      firstFive: [],
    });
    expect(rankFirstMentions([], cursor).earliest).toBeNull();
  });

  it('keeps the list as it is', () => {
    const before = [...mentions];
    rankFirstMentions(mentions, cursor);
    expect(mentions).toEqual(before);
  });
});
