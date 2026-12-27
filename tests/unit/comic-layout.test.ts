import { describe, expect, it } from 'vitest';
import {
  isTwoUp,
  layOutComic,
  leftToRight,
  offsetOf,
  pairPages,
  percentAt,
  positionAt,
  stepFrom,
  visiblePages,
  type ComicLayoutOptions,
} from '@/core/comic-layout';

const TALL = { width: 600, height: 900 };
const WIDE = { width: 1600, height: 900 };
const PHONE = { width: 400, height: 800 };
const DESKTOP = { width: 1600, height: 900 };

const layOut = (options: Partial<ComicLayoutOptions> = {}) =>
  layOutComic({
    mode: 'comic-ltr',
    sizes: Array.from({ length: 6 }, () => TALL),
    screen: PHONE,
    fitMode: 'fit-screen',
    wideSpreadBehavior: 'fit-height-pan',
    twoUp: false,
    coverSolo: true,
    ...options,
  });

describe('pairPages', () => {
  const pages = (kinds: string) => Array.from(kinds, (kind) => (kind === 'W' ? WIDE : TALL));

  it.each([
    ['a cover and pairs', 'TTTTT', true, [[0], [1, 2], [3, 4]]],
    [
      'pairs from the start',
      'TTTT',
      false,
      [
        [0, 1],
        [2, 3],
      ],
    ],
    ['a page left over at the end', 'TTTT', true, [[0], [1, 2], [3]]],
    ['a wide page alone, and pairs behind it', 'TTTWTT', true, [[0], [1, 2], [3], [4, 5]]],
    ['a page alone in front of a wide one', 'TTWTT', true, [[0], [1], [2], [3, 4]]],
    ['a wide cover', 'WTT', false, [[0], [1, 2]]],
    ['two wide pages in a row', 'TWWT', false, [[0], [1], [2], [3]]],
    ['a single page', 'T', false, [[0]]],
  ])('makes %s', (_, kinds, coverSolo, groups) => {
    expect(pairPages(pages(kinds), { twoUp: true, coverSolo })).toEqual(groups);
  });

  it('never pairs without a wide screen', () => {
    expect(pairPages(pages('TTT'), { twoUp: false, coverSolo: false })).toEqual([[0], [1], [2]]);
  });

  it('treats pages of unknown size as normal ones', () => {
    expect(pairPages([null, null], { twoUp: true, coverSolo: false })).toEqual([[0, 1]]);
  });

  it('puts the first page of a pair on the right in a manga and on the left in a comic', () => {
    expect(leftToRight([1, 2], 'rtl')).toEqual([2, 1]);
    expect(leftToRight([1, 2], 'ltr')).toEqual([1, 2]);
  });
});

describe('isTwoUp', () => {
  it.each([
    ['manga-rtl', DESKTOP, true],
    ['comic-ltr', DESKTOP, true],
    ['comic-ltr', PHONE, false],
    ['comic-ltr', { width: 900, height: 900 }, false],
    ['vertical-paginated', DESKTOP, false],
    ['webtoon', DESKTOP, false],
  ] as const)('%s on %o: %s', (mode, screen, expected) => {
    expect(isTwoUp(mode, true, screen)).toBe(expected);
    expect(isTwoUp(mode, false, screen)).toBe(false);
  });
});

describe('the size of pages', () => {
  const only = (options: Partial<ComicLayoutOptions>) => {
    const slot = layOut({ sizes: [TALL], ...options }).slots[0];
    const page = slot?.pages[0];
    return { page: [page?.width, page?.height], length: slot?.length, breadth: slot?.breadth };
  };

  it.each([
    ['fit-screen', { page: [400, 600], length: 400, breadth: 600 }],
    ['fit-width', { page: [400, 600], length: 400, breadth: 600 }],
    ['fit-height', { page: [800 * (2 / 3), 800], length: 800 * (2 / 3), breadth: 800 }],
  ] as const)('%s on a phone', (fitMode, expected) => {
    expect(only({ fitMode })).toEqual(expected);
  });

  it.each([
    ['fit-screen', { page: [600, 900], length: 1600, breadth: 900 }],
    ['fit-width', { page: [1600, 2400], length: 1600, breadth: 2400 }],
    ['fit-height', { page: [600, 900], length: 1600, breadth: 900 }],
  ] as const)('%s on a monitor', (fitMode, expected) => {
    expect(only({ fitMode, screen: DESKTOP })).toEqual(expected);
  });

  it('shows a wide page in full height on a phone, no matter how other pages fit', () => {
    const expected = { page: [800 * (16 / 9), 800], length: 800 * (16 / 9), breadth: 800 };
    expect(only({ sizes: [WIDE] })).toEqual(expected);
    expect(only({ sizes: [WIDE], fitMode: 'fit-width' })).toEqual(expected);
  });

  it('or as a whole, if the reader prefers that', () => {
    expect(only({ sizes: [WIDE], wideSpreadBehavior: 'fit-screen' })).toEqual({
      page: [400, 225],
      length: 400,
      breadth: 225,
    });
  });

  it('gives both pages of a pair the same height, and fits them as one', () => {
    const [, pair] = layOut({
      sizes: [TALL, TALL, { width: 450, height: 900 }],
      screen: { width: 1000, height: 900 },
      twoUp: true,
    }).slots;
    const height = 1000 / (2 / 3 + 1 / 2);
    expect(pair?.pages.map((page) => page.height)).toEqual([height, height]);
    expect(pair?.pages.map((page) => page.width)).toEqual([height * (2 / 3), height / 2]);
    expect(pair?.length).toBe(1000);
  });

  it('fits a cover that stands alone like the pages in pairs', () => {
    const layout = layOut({ screen: DESKTOP, twoUp: true, fitMode: 'fit-width' });
    expect(layout.slots[0]?.pages[0]?.width).toBe(800);
    expect(layout.slots[1]?.pages[0]?.width).toBe(800);
  });

  it('assumes a usual size until the real one is known', () => {
    expect(only({ sizes: [null] }).page).toEqual([400, 600]);
  });

  it('puts the pages of a strip next to each other in whole pixels, at most 800 wide', () => {
    const sizes = [TALL, { width: 333, height: 1000 }, null];
    const phone = layOut({ mode: 'webtoon', sizes, screen: { width: 411.4, height: 800 } });
    expect(phone.slots.map(({ offset, length }) => [offset, length])).toEqual([
      [0, 617],
      [617, 1235],
      [1852, 617],
    ]);
    expect(phone.totalLength).toBe(2469);
    const monitor = layOut({ mode: 'webtoon', sizes, screen: DESKTOP });
    expect(monitor.slots[0]?.pages[0]).toEqual({ index: 0, width: 800, height: 1200 });
  });
});

const wideThird = [TALL, TALL, WIDE, TALL];

describe('positions', () => {
  it.each([
    ['comic-ltr', { pageIndex: 3, fraction: 0 }],
    ['manga-rtl', { pageIndex: 2, fraction: 0.4 }],
    ['vertical-paginated', { pageIndex: 1, fraction: 0 }],
    ['webtoon', { pageIndex: 1, fraction: 0.37 }],
  ] as const)('%s: an offset leads back to where it came from', (mode, position) => {
    const layout = layOut({ mode, sizes: [...wideThird, TALL, TALL] });
    const found = positionAt(layout, offsetOf(layout, position));
    expect(found.pageIndex).toBe(position.pageIndex);
    expect(found.fraction).toBeCloseTo(position.fraction);
  });

  it('finds the same page on another screen and in another mode', () => {
    const position = { pageIndex: 4, fraction: 0 };
    const pairs = layOut({ screen: DESKTOP, twoUp: true });
    // The page is the second one of its pair.
    expect(visiblePages(pairs, offsetOf(pairs, position))).toEqual({ first: 3, last: 4 });
    const strip = layOut({ mode: 'webtoon' });
    expect(visiblePages(strip, offsetOf(strip, position)).first).toBe(4);
  });

  it('counts the page in the middle of the screen while it turns', () => {
    const layout = layOut();
    expect(visiblePages(layout, 190)).toEqual({ first: 0, last: 0 });
    expect(visiblePages(layout, 210)).toEqual({ first: 1, last: 1 });
  });

  it('knows every page of a strip that is on the screen', () => {
    const layout = layOut({ mode: 'webtoon' });
    expect(visiblePages(layout, 0)).toEqual({ first: 0, last: 1 });
    expect(visiblePages(layout, 600)).toEqual({ first: 1, last: 2 });
    expect(visiblePages(layout, 599)).toEqual({ first: 0, last: 2 });
  });

  it('remembers the end of a strip, even if its last page never reaches the top', () => {
    const sizes = [TALL, { width: 400, height: 50 }];
    const layout = layOut({ mode: 'webtoon', sizes, screen: { width: 400, height: 300 } });
    const end = layout.totalLength - 300;
    expect(positionAt(layout, end)).toEqual({ pageIndex: 1, fraction: 1 });
    expect(offsetOf(layout, { pageIndex: 1, fraction: 1 })).toBe(end);
  });

  it('survives positions outside of the comic, and a comic that fits on the screen', () => {
    const layout = layOut();
    expect(offsetOf(layout, { pageIndex: 99, fraction: 0 })).toBe(5 * 400);
    expect(offsetOf(layout, { pageIndex: -1, fraction: 7 })).toBe(0);
    const short = layOut({ mode: 'webtoon', sizes: [{ width: 400, height: 100 }] });
    expect(positionAt(short, 0)).toEqual({ pageIndex: 0, fraction: 0 });
    expect(percentAt(short, 0)).toBe(100);
  });
});

describe('percentAt', () => {
  it('follows the pages, and counts both of a pair', () => {
    const single = layOut();
    expect(percentAt(single, 0)).toBeCloseTo(100 / 6);
    expect(percentAt(single, 5 * 400)).toBe(100);
    const pairs = layOut({ screen: DESKTOP, twoUp: true, coverSolo: false });
    expect(percentAt(pairs, 2 * 1600)).toBe(100);
  });

  it('grows smoothly in a strip and ends at 100', () => {
    const layout = layOut({ mode: 'webtoon' });
    const end = layout.totalLength - 800;
    const seen = [0, 100, 600, 1500, end].map((offset) => percentAt(layout, offset));
    expect(seen).toEqual(seen.toSorted((a, b) => a - b));
    expect(seen[0]).toBeCloseTo((800 / 3600) * 100);
    expect(seen.at(-1)).toBe(100);
  });
});

describe('stepFrom', () => {
  it('goes from page to page, and stops at both ends', () => {
    const layout = layOut();
    expect(stepFrom(layout, 0, 'forward')).toBe(400);
    expect(stepFrom(layout, 400, 'back')).toBe(0);
    expect(stepFrom(layout, 0, 'back')).toBeNull();
    expect(stepFrom(layout, 5 * 400, 'forward')).toBeNull();
  });

  /** Every offset from the first page to the last one, or back again. */
  const walk = (layout: ReturnType<typeof layOut>, step: 'forward' | 'back') => {
    const offsets = [step === 'forward' ? 0 : layout.totalLength - layout.screenLength];
    for (let count = 0; count < 20; count += 1) {
      const next = stepFrom(layout, offsets.at(-1) ?? 0, step);
      if (next === null) break;
      offsets.push(next);
    }
    return offsets;
  };

  it('shows all of a wide page before it turns, and the same way back', () => {
    // Two pages of 2:3 next to each other, so 1066.7 pixels on a screen of 400.
    const spread = { width: 1200, height: 900 };
    const layout = layOut({ mode: 'manga-rtl', sizes: [TALL, spread, TALL] });
    const length = 800 * (4 / 3);
    const middle = 400 + (length - 400) / 2;
    const expected = [0, 400, middle, 400 + length - 400, 400 + length];
    const forward = walk(layout, 'forward');
    expect(forward).toHaveLength(expected.length);
    forward.forEach((offset, index) => expect(offset).toBeCloseTo(expected[index] ?? NaN));
    const back = walk(layout, 'back').toReversed();
    back.forEach((offset, index) => expect(offset).toBeCloseTo(expected[index] ?? NaN));
  });

  it('never skips a part of a very wide page', () => {
    const layout = layOut({ sizes: [{ width: 5000, height: 900 }] });
    const offsets = walk(layout, 'forward');
    offsets.slice(1).forEach((offset, index) => {
      expect(offset - (offsets[index] ?? 0)).toBeLessThanOrEqual(400);
    });
    expect(offsets.at(-1)).toBeCloseTo(layout.totalLength - 400);
  });

  it('goes on from wherever a wide page was panned to', () => {
    const layout = layOut({ sizes: wideThird });
    const start = 800;
    const end = start + 800 * (16 / 9) - 400;
    expect(stepFrom(layout, start + 1, 'back')).toBe(400);
    expect(stepFrom(layout, end - 1, 'forward')).toBeCloseTo(end + 400);
    const next = stepFrom(layout, start + 100, 'forward') ?? 0;
    expect(next).toBeGreaterThan(start + 100);
    expect(next).toBeLessThan(end);
  });

  it('moves a strip by almost one screen', () => {
    const layout = layOut({ mode: 'webtoon' });
    expect(stepFrom(layout, 0, 'forward')).toBe(720);
    expect(stepFrom(layout, 300, 'back')).toBe(0);
    expect(stepFrom(layout, 0, 'back')).toBeNull();
    expect(stepFrom(layout, layout.totalLength - 800, 'forward')).toBeNull();
  });
});
