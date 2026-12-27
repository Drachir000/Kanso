/*
 * Where an enlarged image is and how far it may go. At a scale of 1, the whole image fits on the
 * screen and is centred. All points are measured from the centre of the screen.
 */

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

/** The image is scaled around its centre first and then moved by `x` and `y` pixels. */
export interface Transform extends Point {
  scale: number;
}

export const FIT: Transform = { scale: 1, x: 0, y: 0 };
export const MAX_SCALE = 8;
export const DOUBLE_TAP_SCALE = 2.5;

/** While pinching, the image gets a little smaller than the screen to show what is about to happen. */
const MIN_PINCH_SCALE = 0.4;
const DISMISS_SCALE = 0.8;

/** A slow swipe has to cover this share of the screen. */
const DISMISS_SHARE = 0.15;
const FLICK_PX = 24;
const FLICK_PX_PER_MS = 0.5;

/** Pixels of the mouse wheel until the size has changed by a factor of e. */
const WHEEL_PX = 500;
/** Trackpads report pinching as a turn of the wheel, but with much smaller numbers. */
const TRACKPAD_PINCH_PX = 100;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export const clampScale = (scale: number): number => clamp(scale, 1, MAX_SCALE);

export const clampPinchScale = (scale: number): number => clamp(scale, MIN_PINCH_SCALE, MAX_SCALE);

/** The size of an image that is as large as possible without leaving the screen. */
export function fitInto(image: Size, screen: Size): Size {
  if (image.width <= 0 || image.height <= 0) return screen;
  const ratio = Math.min(screen.width / image.width, screen.height / image.height);
  return { width: image.width * ratio, height: image.height * ratio };
}

/**
 * Changes the scale so that whatever part of the image was at `from` is at `to` afterwards. Those
 * are the same point, unless two fingers also move while they zoom.
 */
export function zoomAround(before: Transform, scale: number, from: Point, to = from): Transform {
  const ratio = scale / before.scale;
  return {
    scale,
    x: to.x - (from.x - before.x) * ratio,
    y: to.y - (from.y - before.y) * ratio,
  };
}

/** Keeps the edges of the image outside of the screen, and centres a side that fits on it. */
export function clampPan(transform: Transform, fitted: Size, screen: Size): Transform {
  const { scale, x, y } = transform;
  const reach = (image: number, available: number) => Math.max(0, (image * scale - available) / 2);
  const maxX = reach(fitted.width, screen.width);
  const maxY = reach(fitted.height, screen.height);
  // Adding 0 turns -0 into 0.
  return { scale, x: clamp(x, -maxX, maxX) + 0, y: clamp(y, -maxY, maxY) + 0 };
}

/** Enlarges the image at `point`, or shows all of it again. */
export const toggleZoom = (before: Transform, point: Point): Transform =>
  before.scale > 1 ? FIT : zoomAround(before, DOUBLE_TAP_SCALE, point);

/** The scale after the wheel has turned by `delta` pixels. Down and towards the reader is out. */
export function scaleByWheel(scale: number, delta: number, isTrackpadPinch: boolean): number {
  return clampScale(scale * Math.exp(-delta / (isTrackpadPinch ? TRACKPAD_PINCH_PX : WHEEL_PX)));
}

/** Whether letting go now closes the image, because it was pinched well below the screen size. */
export const isPinchedAway = (scale: number): boolean => scale < DISMISS_SCALE;

/** Whether a finger that moved by `offset`, at last with `speed` pixels per ms, closes the image. */
export function isSwipedAway(offset: Point, speed: number, screenHeight: number): boolean {
  const { x, y } = offset;
  if (y <= Math.abs(x)) return false;
  return y >= screenHeight * DISMISS_SHARE || (y >= FLICK_PX && speed >= FLICK_PX_PER_MS);
}
