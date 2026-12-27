import type { Point } from '@/core/lightbox-transform';
import { detectPinch } from '@/engines/pinch';

const MAX_DRIFT_PX = 10;
const MAX_PRESS_MS = 500;
/** From lifting the finger until it comes down again. Every single tap waits this long. */
const DOUBLE_TAP_MS = 200;
const DOUBLE_TAP_DISTANCE_PX = 48;

export interface ComicGestures {
  /** In viewport coordinates. */
  onTap: (point: Point) => void;
  /** A double tap, or two fingers that spread. */
  onZoom: (target: Element) => void;
  /** Whether a tap now would only stop the pages from moving. */
  isIgnored: () => boolean;
}

/**
 * Tells taps and double taps apart. Swiping is left to the browser, which reports it as a
 * cancelled press. Returns a function that detaches everything.
 */
export function detectComicGestures(
  area: HTMLElement,
  { onTap, onZoom, isIgnored }: ComicGestures,
): () => void {
  interface Press extends Point {
    id: number;
    time: number;
  }
  let press: Press | null = null;
  let waiting: { point: Point; timer: ReturnType<typeof setTimeout> } | null = null;

  /** Forgets the first tap, and says where it was. */
  const takeWaiting = (): Point | null => {
    if (!waiting) return null;
    clearTimeout(waiting.timer);
    const { point } = waiting;
    waiting = null;
    return point;
  };

  const onDown = (event: PointerEvent) => {
    if (waiting) clearTimeout(waiting.timer);
    // A second finger is no tap.
    if (!event.isPrimary || event.button !== 0 || isIgnored()) {
      press = null;
      takeWaiting();
      return;
    }
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp };
  };

  const onUp = (event: PointerEvent) => {
    const start = press;
    press = null;
    if (!start || start.id !== event.pointerId) return;
    const point = { x: event.clientX, y: event.clientY };
    const isTap =
      distance(start, point) <= MAX_DRIFT_PX && event.timeStamp - start.time <= MAX_PRESS_MS;
    const first = takeWaiting();
    if (!isTap) return;
    if (first && distance(first, point) <= DOUBLE_TAP_DISTANCE_PX) {
      onZoom(event.target as Element);
      return;
    }
    // Two quick taps at different places are two single ones.
    if (first) onTap(first);
    waiting = {
      point,
      timer: setTimeout(() => {
        waiting = null;
        onTap(point);
      }, DOUBLE_TAP_MS),
    };
  };

  const onCancel = () => {
    press = null;
    takeWaiting();
  };

  area.addEventListener('pointerdown', onDown);
  area.addEventListener('pointerup', onUp);
  area.addEventListener('pointercancel', onCancel);
  const stopPinch = detectPinch(
    area,
    (element) => (element as Element).closest('[data-page]'),
    (page) => {
      onCancel();
      onZoom(page);
    },
  );
  return () => {
    onCancel();
    area.removeEventListener('pointerdown', onDown);
    area.removeEventListener('pointerup', onUp);
    area.removeEventListener('pointercancel', onCancel);
    stopPinch();
  };
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
