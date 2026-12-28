/** Edges in pixels, measured from the top left corner of the app. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export type MenuSide = 'above' | 'below' | 'left' | 'right';

const OPPOSITE = {
  above: 'below',
  below: 'above',
  left: 'right',
  right: 'left',
} as const satisfies Record<MenuSide, MenuSide>;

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
 * Places a menu next to a piece of text, centred and completely inside of `bounds`. If neither the
 * preferred side nor the opposite one has enough room, it covers a part of the text.
 */
export function placeMenu({ anchor, menu, bounds, prefer, gap }: MenuPlacement): {
  left: number;
  top: number;
  side: MenuSide;
} {
  const centred = {
    left: (anchor.left + anchor.right - menu.width) / 2,
    top: (anchor.top + anchor.bottom - menu.height) / 2,
  };
  const places = {
    above: { ...centred, top: anchor.top - gap - menu.height },
    below: { ...centred, top: anchor.bottom + gap },
    left: { ...centred, left: anchor.left - gap - menu.width },
    right: { ...centred, left: anchor.right + gap },
  };
  const fits = {
    above: places.above.top >= bounds.top,
    below: places.below.top + menu.height <= bounds.bottom,
    left: places.left.left >= bounds.left,
    right: places.right.left + menu.width <= bounds.right,
  };
  const other = OPPOSITE[prefer];
  const side = !fits[prefer] && fits[other] ? other : prefer;

  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
  return {
    side,
    left: clamp(places[side].left, bounds.left, bounds.right - menu.width),
    top: clamp(places[side].top, bounds.top, bounds.bottom - menu.height),
  };
}

export const boxesOverlap = (a: Box, b: Box): boolean =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
