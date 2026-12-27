import { stepTowards, type PageDirection } from './reading-mode';
import type { ReadingFlow } from './types';

/**
 * Splits the reading area into three vertical bands. What a band does is data, so mirrored
 * (right-to-left) or user-defined layouts only need another `actions` record.
 */
export type TapZone = 'left' | 'center' | 'right';
export type TapAction =
  | 'previous-page'
  | 'next-page'
  /** Almost a screen up or down. There are no pages to turn while scrolling. */
  | 'scroll-back'
  | 'scroll-forward'
  | 'toggle-hud';

export interface TapZoneConfig {
  /** Share of the width that each side zone covers, from 0 to 0.5. */
  readonly sideFraction: number;
  readonly actions: Readonly<Record<TapZone, TapAction>>;
}

const SIDE_FRACTION = 0.3;

const STEPS = {
  paginated: { back: 'previous-page', forward: 'next-page' },
  scrolled: { back: 'scroll-back', forward: 'scroll-forward' },
} as const satisfies Record<ReadingFlow, Record<'back' | 'forward', TapAction>>;

/** The side that the next page comes from moves forward, the other one back. */
export function tapZonesFor(flow: ReadingFlow, direction: PageDirection): TapZoneConfig {
  const steps = STEPS[flow];
  return {
    sideFraction: SIDE_FRACTION,
    actions: {
      left: steps[stepTowards('left', direction)],
      center: 'toggle-hud',
      right: steps[stepTowards('right', direction)],
    },
  };
}

export const DEFAULT_TAP_ZONES: TapZoneConfig = tapZonesFor('paginated', 'ltr');

/** `x` is relative to the left edge of the reading area. Boundaries belong to the center. */
export function tapZoneAt(x: number, width: number, sideFraction: number): TapZone {
  const side = width * sideFraction;
  if (x < side) return 'left';
  if (x > width - side) return 'right';
  return 'center';
}

export function resolveTapAction(
  x: number,
  width: number,
  config: TapZoneConfig = DEFAULT_TAP_ZONES,
): TapAction {
  return config.actions[tapZoneAt(x, width, config.sideFraction)];
}
