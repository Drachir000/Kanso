/*
 * Changing the brightness with a finger that moves up or down along the left side of the page.
 * Everything is in CSS pixels, which are the same as dp in Android's WebView.
 */

/** Never quite dark, or nobody would find the way back. */
export const MIN_BRIGHTNESS = 0.02;

/** What `getScreenBrightness()` says as long as nobody has changed it. */
export const SYSTEM_BRIGHTNESS = -1;

export const clampBrightness = (value: number): number =>
  Number.isFinite(value) ? Math.min(1, Math.max(MIN_BRIGHTNESS, value)) : 1;

/**
 * Android goes back when a finger moves inwards from the edge. The strip starts behind the widest
 * setting for that, so the two never compete for the same finger.
 */
const BACK_GESTURE_PX = 32;

const STRIP_FRACTION = 0.15;
const MIN_STRIP_END_PX = 64;
/** On a wide screen, more would only take away space from the text. */
const MAX_STRIP_END_PX = 96;

/** Whether a drag that starts at `x` can change the brightness. */
export function isInBrightnessStrip(
  x: number,
  {
    width,
    insetLeft,
    isMouse,
  }: {
    /** Of the window. */
    width: number;
    /** What the camera covers on that side. */
    insetLeft: number;
    /** There is no gesture for going back with a mouse. */
    isMouse: boolean;
  },
): boolean {
  const start = isMouse ? 0 : insetLeft + BACK_GESTURE_PX;
  const end =
    insetLeft + Math.min(MAX_STRIP_END_PX, Math.max(MIN_STRIP_END_PX, width * STRIP_FRACTION));
  return x >= start && x <= end;
}

/** Browsers wait about this long, too, before they take a touch for more than a tap. */
const DEAD_ZONE_PX = 8;
const VERTICAL_DOMINANCE = 1.5;

/**
 * What a drag is, once it is clear. `other` is final: a swipe to the next page does not turn into
 * something else halfway.
 */
export function judgeDrag(deltaX: number, deltaY: number): 'undecided' | 'vertical' | 'other' {
  if (Math.hypot(deltaX, deltaY) < DEAD_ZONE_PX) return 'undecided';
  return Math.abs(deltaY) > Math.abs(deltaX) * VERTICAL_DOMINANCE ? 'vertical' : 'other';
}

/** Share of the height that leads from one end to the other. */
const FULL_RANGE = 0.8;

/** `movedUp` is how far the finger is above the place where it started. */
export function draggedBrightness(start: number, movedUp: number, height: number): number {
  if (height <= 0) return clampBrightness(start);
  return clampBrightness(start + movedUp / (height * FULL_RANGE));
}
