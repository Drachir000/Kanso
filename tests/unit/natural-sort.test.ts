import { describe, expect, it } from 'vitest';
import { comparePaths, naturalCompare } from '@/core/natural-sort';

/** Sorts from several starting points, because a wrong comparison may work by accident. */
function expectOrder(expected: string[], compare: (a: string, b: string) => number) {
  const rotated = expected.map((_, index) => [
    ...expected.slice(index),
    ...expected.slice(0, index),
  ]);
  for (const names of [...rotated, expected.toReversed()]) {
    expect(names.sort(compare)).toEqual(expected);
  }
}

describe('naturalCompare', () => {
  it.each([
    ['numbers by their value', ['page1.png', 'page2.png', 'page10.png', 'page100.png']],
    ['volumes', ['Vol. 1', 'Vol. 2', 'Vol. 10']],
    ['Japanese chapters', ['第1話', '第2話', '第10話']],
    ['full-width digits', ['第１話', '第2話', '第１０話']],
    ['several numbers in one name', ['v1 p9', 'v1 p10', 'v2 p1', 'v10 p1']],
    ['numbers with leading zeros', ['001', '2', '003', '10', '0011']],
    ['names without regard to case', ['a1', 'B2', 'c3']],
    ['shorter names first', ['page', 'page1', 'page1a', 'page1b']],
    ['numbers before letters', ['1', '2', 'a', 'b']],
    [
      'very long numbers',
      ['20240101120000000001', '20240101120000000002', '120240101120000000001'],
    ],
  ])('sorts %s', (_, names) => {
    expectOrder(names, naturalCompare);
  });

  it('is never undecided about different names', () => {
    expectOrder(['Page1', 'page1', 'page01', 'page１'].sort(naturalCompare), naturalCompare);
    expect(naturalCompare('page1', 'page01')).not.toBe(0);
    expect(naturalCompare('page1', 'page1')).toBe(0);
  });

  it('gives opposite answers for swapped names', () => {
    const names = ['a', 'A', '1', '01', '第2話', 'ch1', 'ch1b', '', '10', 'é', '～'];
    for (const a of names) {
      for (const b of names) {
        expect(Math.sign(naturalCompare(a, b))).toBe(-Math.sign(naturalCompare(b, a)) + 0);
      }
    }
  });
});

describe('comparePaths', () => {
  it('finishes a chapter before it starts the next one', () => {
    expectOrder(
      ['ch2/p1.png', 'ch2/p10.png', 'ch10/p1.png', 'ch10/p2.png', 'ch10/p11.png'],
      comparePaths,
    );
    expectOrder(['ch01/002.jpg', 'ch01/010.jpg', 'ch02/001.jpg'], comparePaths);
  });

  it('puts loose files before folders', () => {
    expectOrder(['cover.png', 'z.png', 'ch1/1.png', 'ch1/z.png', 'ch1/extra/0.png'], comparePaths);
  });

  it('does not confuse a folder with a longer name', () => {
    // A slash comes after a space and a dash in Unicode, so plain sorting would mix these.
    expectOrder(['ch 1/1.png', 'ch 1/2.png', 'ch 1 - extra/1.png'], comparePaths);
  });
});
