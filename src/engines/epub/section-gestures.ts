/** A tap in viewport coordinates of the app, no matter which document it happened in. */
export interface ClientPoint {
  clientX: number;
  clientY: number;
}

/** Elements that react to taps themselves. */
const INTERACTIVE =
  'a[href], button, input, select, textarea, label, summary, audio, video, [role="button"]';
const MAX_DRIFT_PX = 10;
const MAX_PRESS_MS = 500;

/**
 * Reports plain taps and clicks, and which element they hit. Links, controls, drags, long presses
 * and anything that creates or dismisses a text selection are left alone.
 *
 * Chapters live in iframes, whose events never reach the app's own document. So this must be
 * attached to every chapter document as well as to the area around it. Returns a function that
 * detaches it again.
 */
export function detectTaps(
  target: Document | HTMLElement,
  onTap: (point: ClientPoint, element: EventTarget | null) => void,
): () => void {
  const doc = 'defaultView' in target ? target : target.ownerDocument;
  const hasSelection = () => doc.getSelection()?.type === 'Range';
  let press: { x: number; y: number; time: number; hadSelection: boolean } | null = null;

  const onPointerDown = (event: Event) => {
    const { clientX: x, clientY: y, timeStamp: time } = event as PointerEvent;
    press = { x, y, time, hadSelection: hasSelection() };
  };

  const onClick = (event: Event) => {
    const { clientX, clientY, button, detail, timeStamp } = event as MouseEvent;
    const start = press;
    press = null;
    const isOnImage = (event.target as Element | null)?.closest('img, svg');
    if (start?.hadSelection && isOnImage && detail === 1) {
      // Chromium only does this itself if text was tapped, so no tap would ever open the image.
      doc.getSelection()?.removeAllRanges();
      return;
    }
    if (event.defaultPrevented || button !== 0 || hasSelection()) return;
    if ((event.target as Element | null)?.closest(INTERACTIVE)) return;
    if (start) {
      const drift = Math.hypot(clientX - start.x, clientY - start.y);
      if (start.hadSelection || drift > MAX_DRIFT_PX) return;
      if (timeStamp - start.time > MAX_PRESS_MS) return;
    }
    onTap(toAppCoordinates(doc, clientX, clientY), event.target);
  };

  target.addEventListener('pointerdown', onPointerDown);
  target.addEventListener('click', onClick);
  return () => {
    target.removeEventListener('pointerdown', onPointerDown);
    target.removeEventListener('click', onClick);
  };
}

/** The iframe spans all pages of a chapter side by side, so its own coordinates are not enough. */
function toAppCoordinates(doc: Document, x: number, y: number): ClientPoint {
  const frame = doc.defaultView?.frameElement as HTMLElement | null | undefined;
  if (!frame) return { clientX: x, clientY: y };
  const { left, top, width } = frame.getBoundingClientRect();
  // Fixed-layout pages are scaled to fit the screen.
  const scale = frame.offsetWidth > 0 ? width / frame.offsetWidth : 1;
  return { clientX: left + x * scale, clientY: top + y * scale };
}

type TouchListeners = Record<
  'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  (event: TouchEvent) => void
>;

/**
 * Listens in the capture phase, before foliate-js does, and may keep the browser from scrolling.
 * Returns a function that stops listening.
 */
function listenToTouches(target: Document | HTMLElement, listeners: TouchListeners): () => void {
  const options = { capture: true, passive: false };
  for (const [type, listener] of Object.entries(listeners)) {
    target.addEventListener(type, listener as (event: Event) => void, options);
  }
  return () => {
    for (const [type, listener] of Object.entries(listeners)) {
      target.removeEventListener(type, listener as (event: Event) => void, options);
    }
  };
}

const MIN_SWIPE_PX = 40;

/**
 * Reports horizontal swipes and keeps the touch from everything else, as long as `isActive` says
 * so when the finger comes down. Otherwise foliate-js moves the page along with the finger, which
 * only works for pages that lie side by side in reading order.
 *
 * Has to be attached like `detectTaps`. Returns a function that detaches it again.
 */
export function detectSwipes(
  target: Document | HTMLElement,
  isActive: () => boolean,
  onSwipe: (fingerMovedTo: 'left' | 'right') => void,
): () => void {
  let start: { x: number; y: number } | null = null;
  let isOwn = false;

  return listenToTouches(target, {
    touchstart: (event) => {
      if (event.touches.length === 1) isOwn = isActive();
      if (!isOwn) return;
      event.stopPropagation();
      const [touch] = event.touches;
      // A second finger means zooming.
      start = touch && event.touches.length === 1 ? { x: touch.screenX, y: touch.screenY } : null;
    },
    touchmove: (event) => {
      if (!isOwn) return;
      event.stopPropagation();
      if (start && event.cancelable) event.preventDefault();
    },
    touchend: (event) => {
      if (!isOwn) return;
      event.stopPropagation();
      const [touch] = event.changedTouches;
      if (!start || !touch) return;
      const x = touch.screenX - start.x;
      const y = touch.screenY - start.y;
      start = null;
      if (Math.abs(x) >= MIN_SWIPE_PX && Math.abs(x) > Math.abs(y)) {
        onSwipe(x > 0 ? 'right' : 'left');
      }
    },
    touchcancel: () => {
      start = null;
    },
  });
}

const MIN_SPREAD_PX = 16;

/**
 * Reports when two fingers spread on an element for which `find` returns something. One finger is
 * enough to hit it.
 *
 * From then on, no movement reaches foliate-js until all fingers are gone, since the last one would
 * drag the page along. The end of the touch does reach it, so that it puts back a page that the
 * first finger has already moved a little.
 */
export function detectPinch<T>(
  target: Document,
  find: (element: EventTarget) => T | null,
  onPinch: (found: T) => void,
): () => void {
  let pinch: { found: T; distance: number; isReported: boolean } | null = null;
  const onEnd = (event: TouchEvent) => {
    if (event.touches.length === 0) pinch = null;
  };

  return listenToTouches(target, {
    touchstart: (event) => {
      const [first, second] = event.touches;
      if (pinch || !first || !second) return;
      const found = find(first.target) ?? find(second.target);
      if (found === null) return;
      pinch = { found, distance: distanceBetween(first, second), isReported: false };
      if (event.cancelable) event.preventDefault();
    },
    touchmove: (event) => {
      if (!pinch) return;
      event.stopPropagation();
      if (event.cancelable) event.preventDefault();
      const [first, second] = event.touches;
      if (pinch.isReported || !first || !second) return;
      if (distanceBetween(first, second) - pinch.distance < MIN_SPREAD_PX) return;
      pinch.isReported = true;
      onPinch(pinch.found);
    },
    touchend: onEnd,
    touchcancel: onEnd,
  });
}

const distanceBetween = (a: Touch, b: Touch) =>
  Math.hypot(a.screenX - b.screenX, a.screenY - b.screenY);
