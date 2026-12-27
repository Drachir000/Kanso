import { describe, expect, it } from 'vitest';
import {
  describeVisiblePart,
  planScrollWindow,
  type StackedChapter,
  type VisibleArea,
} from '@/core/scroll-window';

const SCREEN = 1000;

/** Stacks chapters of the given heights, starting with chapter `from`. */
function stack(heights: readonly number[], from = 0): StackedChapter[] {
  let top = 0;
  return heights.map((height, position) => {
    const chapter = { index: from + position, top, height };
    top += height;
    return chapter;
  });
}

const view = (top: number): VisibleArea => ({ top, height: SCREEN });
const both = { before: true, after: true };

describe('planning which chapters stay on the page', () => {
  it('asks for the next chapter first, then for the previous one', () => {
    const middle = view(5000);
    expect(planScrollWindow(stack([10_000], 5), middle, both, false).load).toBe('after');
    expect(planScrollWindow(stack([10_000, 9000], 5), middle, both, false).load).toBe('before');
    const three = stack([9000, 10_000, 9000], 4);
    expect(planScrollWindow(three, view(14_000), both, false)).toEqual({ load: null, drop: [] });
  });

  it('asks for nothing beyond the ends of the book', () => {
    const none = { before: false, after: false };
    expect(planScrollWindow(stack([500]), view(0), none, false)).toEqual({ load: null, drop: [] });
    expect(planScrollWindow([], view(0), both, false)).toEqual({ load: null, drop: [] });
  });

  it('collects short chapters until two screens are ready', () => {
    const short = stack([5000, 600, 600, 600], 3);
    expect(planScrollWindow(short, view(4000), both, false).load).toBe('after');
    const enough = stack([5000, 600, 600, 600, 600], 3);
    expect(planScrollWindow(enough, view(4000), { before: false, after: true }, false).load).toBe(
      null,
    );
  });

  it('changes nothing above the reader while the text moves, unless it runs out', () => {
    const chapters = stack([9000, 9000], 4);
    expect(planScrollWindow(chapters, view(1500), both, true).load).toBe(null);
    expect(planScrollWindow(chapters, view(1500), both, false).load).toBe('before');
    expect(planScrollWindow(chapters, view(900), both, true).load).toBe('before');

    const long = stack([9000, 9000, 9000, 9000], 4);
    const reading = view(20_000);
    expect(planScrollWindow(long, reading, both, true).drop).toEqual([]);
    expect(planScrollWindow(long, reading, both, false).drop).toEqual([4]);
  });

  it('keeps the neighbours of a visible chapter and drops what lies beyond', () => {
    const chapters = stack(Array.from({ length: 7 }, () => 9000));
    expect(planScrollWindow(chapters, view(30_000), both, false).drop).toEqual([6, 5, 0, 1]);
  });

  it('stays small and settles in a book with 60 chapters, wherever the reader goes', () => {
    // Long chapters, title pages of one screen, and very short ones, all mixed.
    const pattern = [12_000, 900, 5000, 150, 30_000];
    const book = Array.from({ length: 60 }, (_, index) => pattern[index % 5] ?? 0);
    const show = (from: number, to: number) => stack(book.slice(from, to + 1), from);
    const topOf = (chapters: StackedChapter[], index: number) =>
      chapters.find((chapter) => chapter.index === index)?.top ?? NaN;

    let range = { first: 0, last: 0 };
    let top = 0;
    let most = 0;
    const settle = () => {
      for (let round = 0; round < 60; round += 1) {
        const chapters = show(range.first, range.last);
        most = Math.max(most, chapters.length);
        const more = { before: range.first > 0, after: range.last < book.length - 1 };
        const { load, drop } = planScrollWindow(chapters, view(top), more, false);
        if (!load && drop.length === 0) return;

        const visible =
          chapters.find((chapter) => chapter.top + chapter.height > top)?.index ?? NaN;
        range = {
          first: range.first + drop.filter((i) => i < visible).length - (load === 'before' ? 1 : 0),
          last: range.last - drop.filter((i) => i > visible).length + (load === 'after' ? 1 : 0),
        };
        // Keep the reader at the same text.
        top += topOf(show(range.first, range.last), visible) - topOf(chapters, visible);
      }
      throw new Error(`Never settles around ${top}`);
    };

    settle();
    for (const step of [700, -700]) {
      for (let i = 0; i < 1000; i += 1) {
        const height = book.slice(range.first, range.last + 1).reduce((sum, h) => sum + h, 0);
        top = Math.min(Math.max(0, top + step), height - SCREEN);
        settle();
      }
      expect(step > 0 ? range.last : range.first).toBe(step > 0 ? 59 : 0);
    }
    expect(most).toBeLessThanOrEqual(9);
  });
});

describe('describing the visible part', () => {
  const sameLength = () => 100;

  it('measures within one chapter', () => {
    const chapters = stack([4000, 4000]);
    expect(describeVisiblePart(chapters, view(1000), 0, sameLength)).toEqual({
      fraction: 0.25,
      size: 0.25,
    });
  });

  it('counts the visible start of the next chapter by its length in the file', () => {
    const chapters = stack([4000, 2000]);
    const lengths = [100, 50];
    const part = describeVisiblePart(chapters, view(3500), 0, (index) => lengths[index] ?? 0);
    expect(part.fraction).toBe(0.875);
    // The rest of chapter 1, and a quarter of chapter 2, which is half as long.
    expect(part.size).toBeCloseTo(0.125 + 0.25 * 0.5);
  });

  it('reaches the end of the book even if the last chapters are short', () => {
    const chapters = stack([4000, 300, 200], 7);
    const { fraction, size } = describeVisiblePart(chapters, view(3500), 7, sameLength);
    // Two more chapters of the same length.
    expect(fraction + size).toBeCloseTo(3);
  });

  it('starts at 0 if only the margin before the chapter is above the edge', () => {
    const chapters = stack([4000, 4000]);
    expect(describeVisiblePart(chapters, view(3990), 1, sameLength).fraction).toBe(0);
  });

  it('copes with chapters that do not count, and with unknown ones', () => {
    const chapters = stack([4000, 4000]);
    expect(describeVisiblePart(chapters, view(3500), 0, () => 0)).toEqual({
      fraction: 0.875,
      size: 0.125,
    });
    expect(describeVisiblePart(chapters, view(0), 9, sameLength)).toEqual({ fraction: 0, size: 0 });
  });
});
