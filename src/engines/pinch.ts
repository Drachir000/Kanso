type TouchListeners = Record<
  'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  (event: TouchEvent) => void
>;

/**
 * Listens in the capture phase, before foliate-js does, and may keep the browser from scrolling.
 * Returns a function that stops listening.
 */
export function listenToTouches(
  target: Document | HTMLElement,
  listeners: TouchListeners,
): () => void {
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

const MIN_SPREAD_PX = 16;

/**
 * Reports when two fingers spread on an element for which `find` returns something. One finger is
 * enough to hit it.
 *
 * From then on, no movement reaches anything else until all fingers are gone, since the last one
 * would drag the page along. The end of the touch does get through, so that foliate-js puts back a
 * page that the first finger has already moved a little.
 */
export function detectPinch<T>(
  target: Document | HTMLElement,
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
