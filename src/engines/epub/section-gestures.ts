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
 * Reports plain taps and clicks. Links, controls, drags, long presses and anything that creates
 * or dismisses a text selection are left alone.
 *
 * Chapters live in iframes, whose events never reach the app's own document. So this must be
 * attached to every chapter document as well as to the area around it. Returns a function that
 * detaches it again.
 */
export function detectTaps(
  target: Document | HTMLElement,
  onTap: (point: ClientPoint) => void,
): () => void {
  const doc = 'defaultView' in target ? target : target.ownerDocument;
  const hasSelection = () => doc.getSelection()?.type === 'Range';
  let press: { x: number; y: number; time: number; hadSelection: boolean } | null = null;

  const onPointerDown = (event: Event) => {
    const { clientX: x, clientY: y, timeStamp: time } = event as PointerEvent;
    press = { x, y, time, hadSelection: hasSelection() };
  };

  const onClick = (event: Event) => {
    const { clientX, clientY, button, timeStamp } = event as MouseEvent;
    const start = press;
    press = null;
    if (event.defaultPrevented || button !== 0 || hasSelection()) return;
    if ((event.target as Element | null)?.closest(INTERACTIVE)) return;
    if (start) {
      const drift = Math.hypot(clientX - start.x, clientY - start.y);
      if (start.hadSelection || drift > MAX_DRIFT_PX) return;
      if (timeStamp - start.time > MAX_PRESS_MS) return;
    }
    onTap(toAppCoordinates(doc, clientX, clientY));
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
