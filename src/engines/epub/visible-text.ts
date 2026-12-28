const IMAGES = ['img', 'image', 'svg', 'video'];
/**
 * Elements whose text is not part of the line. Readings start above the line they belong to, and
 * must never become a position.
 */
export const IGNORED = 'script, style, rt, rp, template';
/** Positions on the screen are rounded to its pixels. */
export const TOLERANCE_PX = 1;

/**
 * Finds the text at the top edge of the screen: the first character of the first line that is not
 * cut off by `edge`, or an image of which more than half is still visible. `edge` is measured from
 * the start of the chapter, whose lines must be horizontal. Null if nothing follows.
 */
export function findFirstVisible(doc: Document, edge: number): Range | null {
  // Skipping everything inside of boxes above the edge is much faster, but text can also stick
  // out of its box.
  return search(doc, edge, true) ?? search(doc, edge, false);
}

function search(doc: Document, edge: number, skipBoxes: boolean): Range | null {
  const walker = doc.createTreeWalker(
    doc.body,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    (node) => {
      if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      const element = node as Element;
      if (element.matches(IGNORED)) return NodeFilter.FILTER_REJECT;
      if (IMAGES.includes(element.localName)) return NodeFilter.FILTER_ACCEPT;
      const isAbove = skipBoxes && element.getBoundingClientRect().bottom <= edge;
      return isAbove ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
    },
  );
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const found =
      node.nodeType === Node.TEXT_NODE
        ? findInText(doc, node as Text, edge)
        : findImage(doc, node as Element, edge);
    if (found) return found;
  }
  return null;
}

function findImage(doc: Document, image: Element, edge: number): Range | null {
  const { top, bottom, height } = image.getBoundingClientRect();
  if (height === 0 || (top < edge - TOLERANCE_PX && bottom - edge < height / 2)) return null;
  const range = doc.createRange();
  range.selectNode(image);
  return range;
}

function findInText(doc: Document, text: Text, edge: number): Range | null {
  if (!text.data.trim()) return null;
  const range = doc.createRange();
  const isLineVisible = ({ top, height }: DOMRect) => height > 0 && top >= edge - TOLERANCE_PX;
  range.selectNodeContents(text);
  if (![...range.getClientRects()].some(isLineVisible)) return null;

  /** Position of the first character from `offset` on that is rendered. Collapsed spaces are not. */
  const nextRendered = (offset: number): { offset: number; isVisible: boolean } | null => {
    for (let at = offset; at < text.length; at += 1) {
      range.setStart(text, at);
      range.setEnd(text, at + 1);
      const rect = [...range.getClientRects()].find(({ height }) => height > 0);
      if (rect) return { offset: at, isVisible: isLineVisible(rect) };
    }
    return null;
  };

  // Characters are in reading order, so all of those above the edge come first.
  let low = 0;
  let high = text.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const next = nextRendered(middle);
    if (!next || next.isVisible) high = middle;
    else low = next.offset + 1;
  }
  const first = nextRendered(low);
  if (!first?.isVisible) return null;
  range.setStart(text, first.offset);
  range.setEnd(text, first.offset + 1);
  return range;
}

/** Distance of a piece of text from the start of its chapter. */
export function topOf(target: Range | Element): number {
  const visible = (rects: DOMRectList) => [...rects].find(({ height }) => height > 0) ?? rects[0];
  const rect = visible(expand(target).getClientRects());
  if (rect) return rect.top;
  // Link targets are often empty elements, which take up no space.
  const element = 'startContainer' in target ? target.startContainer : target;
  const parent = element.parentElement;
  return parent?.getBoundingClientRect().top ?? 0;
}

/** Browsers may not report where an empty range is, so this widens it a little. */
export function expand(target: Range | Element): Range | Element {
  if (!('startContainer' in target) || !target.collapsed) return target;
  const { startContainer, startOffset } = target;
  if (startContainer.nodeType === Node.ELEMENT_NODE) {
    const child = startContainer.childNodes[startOffset];
    return child?.nodeType === Node.ELEMENT_NODE ? (child as Element) : (startContainer as Element);
  }
  const { length } = startContainer as Text;
  if (length === 0) return target;
  const wide = target.cloneRange();
  const start = Math.min(startOffset, length - 1);
  wide.setStart(startContainer, start);
  wide.setEnd(startContainer, start + 1);
  return wide;
}
