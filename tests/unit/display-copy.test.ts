import { describe, expect, it } from 'vitest';
import { placeColumns, planDisplayCopy } from '@/core/display-copy';

const MAX = 4096;
const plan = (width: number, height: number, allowColumns = true) =>
  planDisplayCopy({ width, height }, MAX, { allowColumns });

describe('planDisplayCopy', () => {
  it.each([
    [800, 1200],
    [4096, 4096],
  ])('leaves %i x %i pixels alone', (width, height) => {
    expect(plan(width, height)).toBeNull();
  });

  it('makes a scan smaller', () => {
    expect(plan(2900, 4200)).toMatchObject({ width: 2828, height: 4096, columnCount: 1 });
    expect(plan(9000, 1000)).toMatchObject({ width: 4096, height: 455, columnCount: 1 });
  });

  it('cuts a strip into columns instead of making it too narrow to read', () => {
    const copy = plan(800, 18_000);
    expect(copy).toMatchObject({ scale: 1, columnCount: 5, columnWidth: 800, stripHeight: 18_000 });
    expect(plan(800, 18_000, false)).toMatchObject({ columnCount: 1, width: 182 });
  });

  it.each([
    [800, 18_000],
    [800, 20_000],
    [1600, 20_000],
    [400, 9000],
    [720, 60_000],
    [1080, 8192],
    [2, 1_000_000],
  ])('never exceeds the limit, but beats a plain copy, for %i x %i', (width, height) => {
    const copy = plan(width, height);
    expect(copy?.width).toBeLessThanOrEqual(MAX);
    expect(copy?.height).toBeLessThanOrEqual(MAX);
    expect(copy?.scale).toBeGreaterThan(MAX / height);
    const { columnCount = 0, columnHeight = 0, stripHeight = 0 } = copy ?? {};
    expect(columnCount * columnHeight).toBeGreaterThanOrEqual(stripHeight);
    expect((columnCount - 1) * columnHeight).toBeLessThan(stripHeight);
  });
});

describe('placeColumns', () => {
  it('covers the page from top to bottom without a gap', () => {
    const copy = plan(800, 18_000);
    if (!copy) throw new Error('This needs a copy');
    const boxes = placeColumns(copy, 400);

    expect(boxes).toHaveLength(5);
    boxes.slice(1).forEach((box, index) => {
      const { top = 0, height = 0 } = boxes[index] ?? {};
      expect(top + height).toBeGreaterThan(box.top);
    });
    const last = boxes.at(-1);
    expect((last?.top ?? 0) + (last?.height ?? 0)).toBeCloseTo(9000);
    // The second piece starts behind the first one and the space around both.
    expect(boxes[1]).toMatchObject({ top: 1800, imageLeft: -(816 + 8) / 2, imageTop: -4 });
    expect(boxes[1]).toMatchObject({ imageWidth: copy.width / 2, imageHeight: copy.height / 2 });
  });
});
