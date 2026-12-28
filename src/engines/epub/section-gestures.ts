import { listenToTouches } from '@/engines/pinch';

/** A tap in viewport coordinates of the app, no matter which document it happened in. */
export interface ClientPoint {
  clientX: number;
  clientY: number;
}

/** What was tapped, in the document that it belongs to. */
export interface TapHit {
  element: EventTarget | null;
  x: number;
  y: number;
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
  onTap: (point: ClientPoint, hit: TapHit) => void,
): () => void {
  const doc = 'defaultView' in target ? target : target.ownerDocument;
  const hasSelection = () => doc.getSelection()?.type === 'Range';
  let press: { x: number; y: number; time: number; hadSelection: boolean } | null = null;

  const onPointerDown = (event: Event) => {
    // The page may still be moving under a finger that is not. Only the screen stays in place.
    const { screenX: x, screenY: y, timeStamp: time } = event as PointerEvent;
    press = { x, y, time, hadSelection: hasSelection() };
  };

  const onClick = (event: Event) => {
    const { clientX, clientY, screenX, screenY, button, detail, timeStamp } = event as MouseEvent;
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
      const drift = Math.hypot(screenX - start.x, screenY - start.y);
      if (start.hadSelection || drift > MAX_DRIFT_PX) return;
      if (timeStamp - start.time > MAX_PRESS_MS) return;
    }
    const hit = { element: event.target, x: clientX, y: clientY };
    onTap(toAppCoordinates(doc, clientX, clientY), hit);
  };

  target.addEventListener('pointerdown', onPointerDown);
  target.addEventListener('click', onClick);
  return () => {
    target.removeEventListener('pointerdown', onPointerDown);
    target.removeEventListener('click', onClick);
  };
}

/** The iframe spans all pages of a chapter side by side, so its own coordinates are not enough. */
export function toAppCoordinates(doc: Document, x: number, y: number): ClientPoint {
  const frame = doc.defaultView?.frameElement as HTMLElement | null | undefined;
  if (!frame) return { clientX: x, clientY: y };
  const { left, top, width } = frame.getBoundingClientRect();
  // Fixed-layout pages are scaled to fit the screen.
  const scale = frame.offsetWidth > 0 ? width / frame.offsetWidth : 1;
  return { clientX: left + x * scale, clientY: top + y * scale };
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
