import type { Box } from '@/core/menu-placement';
import { IGNORED } from './visible-text';

/** A piece of one text node. */
interface TextPart {
  node: Text;
  start: number;
  end: number;
}

const isText = (node: Node): node is Text => node.nodeType === Node.TEXT_NODE;

const isInline = (display: string) => /^(inline|ruby|contents)/.test(display);

/** All text inside of `range` in reading order, without the readings above kanji. */
function* textParts(range: Range): Generator<TextPart> {
  const { commonAncestorContainer: root, startContainer } = range;
  const doc = root.ownerDocument ?? (root as Document);
  const isIgnored = (node: Node) =>
    Boolean((isText(node) ? node.parentElement : (node as Partial<Element>))?.closest?.(IGNORED));
  if (isIgnored(root)) return;

  const walker = doc.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    (node) => {
      if (isText(node)) return NodeFilter.FILTER_ACCEPT;
      const isSkipped = (node as Element).matches(IGNORED);
      return isSkipped ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
    },
  );
  let node: Node | null;
  if (isText(startContainer) && !isIgnored(startContainer)) {
    // Saves walking through everything before it, which adds up with many highlights.
    walker.currentNode = startContainer;
    node = startContainer;
  } else {
    node = walker.nextNode();
  }
  for (; node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) {
      if (range.comparePoint(node, 0) > 0) return;
      continue;
    }
    const text = node as Text;
    const start = text === startContainer ? range.startOffset : 0;
    const end = text === range.endContainer ? range.endOffset : text.length;
    if (start < end) yield { node: text, start, end };
  }
}

/** The closest element that starts a new line. */
function blockOf(node: Text): Element | null {
  const view = node.ownerDocument.defaultView;
  let element = node.parentElement;
  while (element?.parentElement && view && isInline(view.getComputedStyle(element).display)) {
    element = element.parentElement;
  }
  return element;
}

/**
 * The text of a range as people read it: without readings above kanji, and with a line break
 * between paragraphs. `maxLength` only stops the search early, so the result may be longer.
 */
export function readText(range: Range, maxLength = Infinity): string {
  let text = '';
  let block: Element | null = null;
  for (const { node, start, end } of textParts(range)) {
    const part = node.data.slice(start, end).replace(/\s+/g, ' ');
    const partBlock = blockOf(node);
    // Files usually have a line break between paragraphs, which means nothing.
    if (part === ' ' && partBlock !== block) continue;
    const isNewLine =
      block !== null &&
      (partBlock !== block || node.previousSibling?.nodeName.toLowerCase() === 'br');
    text = isNewLine ? `${text.trimEnd()}\n${part.trimStart()}` : text + part;
    block = partBlock;
    if (text.length >= maxLength) break;
  }
  return text.replace(/ {2,}/g, ' ').trim();
}

/** The range without spaces at its ends and without half-selected elements. Null if it is empty. */
export function trimToText(range: Range): Range | null {
  const trimmed = range.cloneRange();
  let isEmpty = true;
  for (const { node, start, end } of textParts(range)) {
    const part = node.data.slice(start, end);
    const text = part.trim();
    if (text === '') continue;
    const from = start + part.indexOf(text);
    if (isEmpty) trimmed.setStart(node, from);
    trimmed.setEnd(node, from + text.length);
    isEmpty = false;
  }
  return isEmpty ? null : trimmed;
}

/**
 * The word below a reading, if nothing but (a part of) the reading is selected. That happens easily
 * with a finger, since readings are small and close to their word. Null in all other cases.
 */
export function wordOfReading(range: Range): Range | null {
  const { commonAncestorContainer: root } = range;
  const element = isText(root) ? root.parentElement : (root as Partial<Element>);
  const ruby = element?.closest?.('rt, rp, rtc')?.closest('ruby');
  if (!ruby) return null;
  const word = ruby.ownerDocument.createRange();
  word.selectNodeContents(ruby);
  return trimToText(word);
}

/**
 * Where the text of a range is, line by line. `Range.getClientRects()` cannot be used for that:
 * it also contains the whole box of every paragraph that is completely inside of the range.
 */
export function textRects(range: Range): DOMRect[] {
  const doc = range.startContainer.ownerDocument;
  if (!doc) return [];
  const part = doc.createRange();
  const rects: DOMRect[] = [];
  for (const { node, start, end } of textParts(range)) {
    part.setStart(node, start);
    part.setEnd(node, end);
    for (const rect of part.getClientRects()) {
      if (rect.width > 0 && rect.height > 0) rects.push(rect);
    }
  }
  return rects;
}

/** The smallest box around all parts of `boxes` that lie inside of `bounds`. Null if none do. */
export function visibleBox(boxes: readonly Box[], bounds: Box): Box | null {
  let result: Box | null = null;
  for (const box of boxes) {
    const left = Math.max(box.left, bounds.left);
    const top = Math.max(box.top, bounds.top);
    const right = Math.min(box.right, bounds.right);
    const bottom = Math.min(box.bottom, bounds.bottom);
    // Less than a pixel is only a rounding error at the edge of the page.
    if (right - left < 1 || bottom - top < 1) continue;
    result = result
      ? {
          left: Math.min(result.left, left),
          top: Math.min(result.top, top),
          right: Math.max(result.right, right),
          bottom: Math.max(result.bottom, bottom),
        }
      : { left, top, right, bottom };
  }
  return result;
}

/**
 * The visible part of a text that comes first. Of a word that is split between two lines, that is
 * its beginning, while a box around both parts would be as wide as the page.
 */
export function firstVisibleLine(
  boxes: readonly Box[],
  bounds: Box,
  isVertical: boolean,
): Box | null {
  const parts = boxes.map((box) => visibleBox([box], bounds)).filter((box) => box !== null);
  const [first] = parts;
  if (!first) return null;
  const line = parts.filter((box) =>
    isVertical
      ? box.left < first.right && box.right > first.left
      : box.top < first.bottom && box.bottom > first.top,
  );
  return visibleBox(line, bounds);
}
