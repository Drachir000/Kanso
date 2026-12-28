import { judgeDrag } from '@/core/brightness-gesture';
import { listenToTouches } from './pinch';

/** Follows a finger, or the mouse, that moves up or down along the side of the page. */
export interface EdgeDragHandler {
  /** Whether a drag may start here. `x` is in viewport coordinates of the app. */
  accepts: (x: number, isMouse: boolean) => boolean;
  onStart: () => void;
  /** How far it is above the place where it started, in pixels. */
  onMove: (movedUp: number) => void;
  onEnd: () => void;
}

/** After that, the finger selects text. */
const LONG_PRESS_MS = 400;

interface Press {
  x: number;
  y: number;
  time: number;
}

/**
 * Only takes a drag over once it clearly goes up or down. Taps, swipes and selections stay what they
 * are, which an element on top of the page could not do.
 *
 * Chapters live in iframes, so this has to be attached to each of their documents as well as to the
 * area around them. It has to come before everything else that watches touches there. Returns a
 * function that detaches it again.
 */
export function detectEdgeDrag(
  target: Document | HTMLElement,
  {
    handler: readHandler,
    toAppX = (x) => x,
    allowsMouse = () => true,
  }: {
    handler: () => EdgeDragHandler | null;
    /** For documents with coordinates of their own. */
    toAppX?: (x: number) => number;
    /** False where the mouse has something else to do, such as selecting text. */
    allowsMouse?: (element: EventTarget | null) => boolean;
  },
): () => void {
  const doc = 'defaultView' in target ? target : target.ownerDocument;
  let press: Press | null = null;
  /** Set while the drag belongs to this handler. */
  let active: { handler: EdgeDragHandler; startY: number } | null = null;

  const begin = (clientX: number, at: Press, isMouse: boolean) => {
    const hasSelection = doc.getSelection()?.type === 'Range';
    press = !hasSelection && readHandler()?.accepts(toAppX(clientX), isMouse) ? at : null;
  };

  /** Whether the event is used up. */
  const move = ({ x, y, time }: Press, canTakeOver: boolean, isMouse: boolean): boolean => {
    if (active) {
      active.handler.onMove(active.startY - y);
      return true;
    }
    if (!press) return false;
    const verdict = judgeDrag(x - press.x, y - press.y);
    if (verdict === 'undecided') return false;
    const isLate = !isMouse && time - press.time > LONG_PRESS_MS;
    press = null;
    const handler = readHandler();
    if (verdict === 'other' || isLate || !canTakeOver || !handler) return false;
    // Counts from here, or the brightness would jump by the distance that it took to be sure.
    active = { handler, startY: y };
    handler.onStart();
    return true;
  };

  const end = () => {
    press = null;
    const ended = active;
    active = null;
    ended?.handler.onEnd();
  };

  const stopTouches = listenToTouches(target, {
    touchstart: (event) => {
      const [touch] = event.touches;
      if (!touch || event.touches.length > 1) {
        end();
        return;
      }
      const at = { x: touch.screenX, y: touch.screenY, time: event.timeStamp };
      begin(touch.clientX, at, false);
    },
    touchmove: (event) => {
      const [touch] = event.touches;
      if (!touch) return;
      const at = { x: touch.screenX, y: touch.screenY, time: event.timeStamp };
      // Once the browser scrolls, it cannot be stopped any more.
      if (!move(at, event.cancelable, false)) return;
      event.stopImmediatePropagation();
      if (event.cancelable) event.preventDefault();
    },
    // Gets through, so that foliate-js puts back a page that has already moved a little.
    touchend: end,
    touchcancel: end,
  });

  const onMouseDown = (event: Event) => {
    const { button, clientX, screenX: x, screenY: y, timeStamp: time } = event as MouseEvent;
    press = null;
    if (button === 0 && allowsMouse(event.target)) begin(clientX, { x, y, time }, true);
  };
  const onMouseMove = (event: Event) => {
    if (!press && !active) return;
    const { buttons, screenX: x, screenY: y, timeStamp: time } = event as MouseEvent;
    if (buttons !== 1) {
      end();
      return;
    }
    const wasActive = active !== null;
    if (!move({ x, y, time }, true, true)) return;
    // Pressing the button has already started a selection, and this keeps it from growing.
    event.preventDefault();
    if (!wasActive) doc.getSelection()?.removeAllRanges();
  };
  // The button may be released anywhere.
  const mouseArea = doc.defaultView ?? target;
  target.addEventListener('mousedown', onMouseDown);
  mouseArea.addEventListener('mousemove', onMouseMove);
  mouseArea.addEventListener('mouseup', end);

  return () => {
    end();
    stopTouches();
    target.removeEventListener('mousedown', onMouseDown);
    mouseArea.removeEventListener('mousemove', onMouseMove);
    mouseArea.removeEventListener('mouseup', end);
  };
}
