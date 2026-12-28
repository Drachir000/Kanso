import type { Box } from '@/core/menu-placement';
import { toAppCoordinates } from './section-gestures';

/** A box from a chapter in viewport coordinates of the app. */
export function toAppBox(doc: Document, { left, top, right, bottom }: Box): Box {
  const start = toAppCoordinates(doc, left, top);
  const end = toAppCoordinates(doc, right, bottom);
  return { left: start.clientX, top: start.clientY, right: end.clientX, bottom: end.clientY };
}

/**
 * The part of the screen in which a chapter can be seen, in viewport coordinates of the app. Its
 * iframe is much larger, and the elements around it cut off the rest.
 */
export function visibleAreaOf(doc: Document): Box {
  let area: Box = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  const parentOf = (element: Element) =>
    element.parentElement ?? (element.getRootNode() as Partial<ShadowRoot>).host ?? null;

  const frame = doc.defaultView?.frameElement;
  for (let element = frame && parentOf(frame); element; element = parentOf(element)) {
    if (window.getComputedStyle(element).overflowX === 'visible') continue;
    const box = element.getBoundingClientRect();
    area = {
      left: Math.max(area.left, box.left),
      top: Math.max(area.top, box.top),
      right: Math.min(area.right, box.right),
      bottom: Math.min(area.bottom, box.bottom),
    };
  }
  return area;
}
