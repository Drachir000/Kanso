import { describe, expect, it } from 'vitest';
import { boxesOverlap, placeMenu } from '@/core/menu-placement';

const bounds = { left: 10, top: 50, right: 410, bottom: 850 };
const menu = { width: 300, height: 60 };
const line = (left: number, top: number, width = 80) => ({
  left,
  top,
  right: left + width,
  bottom: top + 24,
});

describe('placing a menu', () => {
  it('centres it on the preferred side', () => {
    const anchor = line(170, 400);
    expect(placeMenu({ anchor, menu, bounds, prefer: 'above', gap: 8 })).toEqual({
      side: 'above',
      left: 60,
      top: 332,
    });
    expect(placeMenu({ anchor, menu, bounds, prefer: 'below', gap: 8 })).toEqual({
      side: 'below',
      left: 60,
      top: 432,
    });
  });

  it('changes sides where there is no room', () => {
    expect(
      placeMenu({ anchor: line(170, 60), menu, bounds, prefer: 'above', gap: 8 }),
    ).toMatchObject({ side: 'below', top: 92 });
    expect(
      placeMenu({ anchor: line(170, 820), menu, bounds, prefer: 'below', gap: 8 }),
    ).toMatchObject({ side: 'above', top: 752 });
  });

  it('never leaves the screen', () => {
    const left = placeMenu({ anchor: line(0, 400), menu, bounds, prefer: 'above', gap: 8 });
    const right = placeMenu({ anchor: line(390, 400), menu, bounds, prefer: 'above', gap: 8 });
    expect([left.left, right.left]).toEqual([10, 110]);

    // A whole page is selected, so the menu has to cover some of it.
    const page = { left: 10, top: 0, right: 410, bottom: 900 };
    expect(placeMenu({ anchor: page, menu, bounds, prefer: 'below', gap: 8 }).top).toBe(790);
    expect(placeMenu({ anchor: page, menu, bounds, prefer: 'above', gap: 8 }).top).toBe(50);
  });

  it('knows whether boxes overlap', () => {
    expect(boxesOverlap(bounds, line(170, 400))).toBe(true);
    expect(boxesOverlap(bounds, line(500, 400))).toBe(false);
    expect(boxesOverlap(bounds, line(170, 850))).toBe(false);
  });
});
