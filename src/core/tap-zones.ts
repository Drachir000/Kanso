/**
 * Splits the reading area into three vertical bands. What a band does is data, so mirrored
 * (right-to-left) or user-defined layouts only need another `actions` record.
 */
export type TapZone = 'left' | 'center' | 'right';
export type TapAction = 'previous-page' | 'toggle-hud' | 'next-page';

export interface TapZoneConfig {
  /** Share of the width that each side zone covers, from 0 to 0.5. */
  readonly sideFraction: number;
  readonly actions: Readonly<Record<TapZone, TapAction>>;
}

export const DEFAULT_TAP_ZONES: TapZoneConfig = {
  sideFraction: 0.3,
  actions: { left: 'previous-page', center: 'toggle-hud', right: 'next-page' },
};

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
