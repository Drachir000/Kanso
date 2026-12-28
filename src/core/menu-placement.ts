/** Edges in pixels, measured from the top left corner of the app. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export type MenuSide = 'above' | 'below';

interface MenuPlacement {
  /** What the menu belongs to. */
  anchor: Box;
  menu: { width: number; height: number };
  /** Where the menu may be. */
  bounds: Box;
  prefer: MenuSide;
  /** Space between the anchor and the menu. */
  gap: number;
}

/**
 * Places a menu next to selected text, centred and completely inside of `bounds`. If neither side
 * has enough room, it covers a part of the text.
 */
export function placeMenu({ anchor, menu, bounds, prefer, gap }: MenuPlacement): {
  left: number;
  top: number;
  side: MenuSide;
} {
  const tops = { above: anchor.top - gap - menu.height, below: anchor.bottom + gap };
  const fits = {
    above: tops.above >= bounds.top,
    below: tops.below + menu.height <= bounds.bottom,
  };
  const other = prefer === 'above' ? 'below' : 'above';
  const side = !fits[prefer] && fits[other] ? other : prefer;

  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
  return {
    side,
    left: clamp(
      (anchor.left + anchor.right - menu.width) / 2,
      bounds.left,
      bounds.right - menu.width,
    ),
    top: clamp(tops[side], bounds.top, bounds.bottom - menu.height),
  };
}

export const boxesOverlap = (a: Box, b: Box): boolean =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
