import { describe, expect, it } from 'vitest';
import {
  MAX_LIVE_PAGES,
  MAX_LIVE_PAGES_TWO_UP,
  planPreload,
  type VisiblePages,
} from '@/core/preload-window';

const at = (page: number): VisiblePages => ({ first: page, last: page });
const COUNT = 12;

describe('planPreload', () => {
  it('wants the current page, two ahead and one behind, in this order', () => {
    expect(planPreload(at(5), COUNT, []).wanted).toEqual([5, 6, 7, 4]);
  });

  it.each([
    ['the first page', 0, [0, 1, 2]],
    ['the last page', 11, [11, 10]],
    ['the last but one', 10, [10, 11, 9]],
  ])('stays inside of the comic at %s', (_, page, wanted) => {
    expect(planPreload(at(page), COUNT, []).wanted).toEqual(wanted);
  });

  it('knows a comic with one page', () => {
    expect(planPreload(at(0), 1, [0])).toEqual({ wanted: [0], evict: [] });
  });

  it.each([
    ['one page forward', 5, 6, [4]],
    ['one page back', 5, 4, [7]],
    ['a jump', 0, 9, [0, 1, 2]],
    ['a short jump back', 9, 7, [10, 11]],
    ['staying', 5, 5, []],
  ])('names exactly the pages to evict after %s', (_, from, to, evicted) => {
    const live = planPreload(at(from), COUNT, []).wanted;
    expect(planPreload(at(to), COUNT, live).evict.toSorted((a, b) => a - b)).toEqual(evicted);
  });

  it('never keeps more than four pages, wherever the reader goes', () => {
    let live: number[] = [];
    const visits = [...Array(COUNT).keys(), ...[...Array(COUNT).keys()].reverse(), 0, 9, 3, 11, 0];
    for (const page of visits) {
      const { wanted, evict } = planPreload(at(page), COUNT, live);
      const kept = live.filter((index) => !evict.includes(index));
      live = [...new Set([...kept, ...wanted])];
      expect(live.length).toBeLessThanOrEqual(MAX_LIVE_PAGES);
      expect(new Set(live)).toEqual(new Set(wanted));
    }
  });

  describe('in a strip with several pages on the screen', () => {
    it.each([
      [2, [4, 5, 6, 3]],
      [3, [4, 5, 6, 3]],
      [4, [4, 5, 6, 7]],
    ])('still keeps four pages if it shows %i', (shown, wanted) => {
      const visible = { first: 4, last: 3 + shown };
      expect(planPreload(visible, COUNT, []).wanted).toEqual(wanted);
    });

    it('keeps exactly what is visible if that is more', () => {
      expect(planPreload({ first: 2, last: 7 }, COUNT, [1, 2, 8])).toEqual({
        wanted: [2, 3, 4, 5, 6, 7],
        evict: [1, 8],
      });
    });
  });

  describe('with two pages side by side', () => {
    it('keeps the pairs before and after the current one', () => {
      const { wanted } = planPreload({ first: 5, last: 6 }, COUNT, [], { isTwoUp: true });
      expect(wanted).toEqual([5, 6, 7, 8, 3, 4]);
      expect(wanted).toHaveLength(MAX_LIVE_PAGES_TWO_UP);
    });

    it('does the same around a single page', () => {
      const plan = planPreload(at(0), COUNT, [3, 4], { isTwoUp: true });
      expect(plan).toEqual({ wanted: [0, 1, 2], evict: [3, 4] });
    });
  });
});
