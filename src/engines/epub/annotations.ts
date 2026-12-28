import type { Overlayer } from 'foliate-js/overlayer.js';
import type { FoliateChapter, View } from 'foliate-js/view.js';
import type { Passage } from '@/core/navigation-history';
import type { Highlight } from '@/core/types';
import { findPassage } from './chapter-offsets';
import { textRects } from './text-range';

/** What the engine has to know about a highlight. */
export type HighlightMark = Pick<Highlight, 'id' | 'cfiRange' | 'chapterIndex' | 'color'>;

const SVG = 'http://www.w3.org/2000/svg';
/** No highlight has this id. */
const FOUND = 'found-passage';

/** Lines are often far apart, and nobody aims at a single letter. */
const TOUCH_OFFSETS = [
  [0, 0],
  [0, -8],
  [0, 8],
  [-8, 0],
  [8, 0],
] as const;

/**
 * Draws the highlights of a book on whatever chapters are on the page, and the passage that the
 * reader has just jumped to.
 *
 * Both renderers offer a transparent SVG image on top of each chapter and redraw it when the text
 * moves. They create a new one whenever a chapter appears, so the highlights themselves are kept
 * here. Nothing is ever added to the chapter itself, whose scripts are blocked and whose elements
 * all positions depend on.
 */
export class AnnotationLayer {
  private readonly marks = new Map<string, HighlightMark>();
  private found: Passage | null = null;
  private view: View | null = null;

  /** Has to run after `view.open()`, so that the image is there when this hears about it. */
  connect(view: View): void {
    this.view = view;
    view.renderer.addEventListener('create-overlayer', (event) => {
      const { index, doc } = (event as CustomEvent<{ index: number; doc: Document }>).detail;
      // The renderer only lists a chapter once it is completely there.
      const { overlayer } = this.findChapter(index) ?? {};
      if (!overlayer) return;
      // The colours follow the theme on their own, since they are variables of the page.
      overlayer.element.style.mixBlendMode = 'var(--kanso-highlight-blend)';
      // A font that arrives late can move words without changing the height of the chapter.
      (doc.fonts as FontFaceSet | undefined)?.addEventListener('loadingdone', () =>
        overlayer.redraw(),
      );
      for (const mark of this.marks.values()) {
        if (mark.chapterIndex === index) this.draw(mark);
      }
      if (this.found?.chapterIndex === index) this.drawFound(this.found);
    });
  }

  disconnect(): void {
    this.view = null;
  }

  /** Replaces all highlights. */
  set(marks: readonly HighlightMark[]): void {
    this.clear();
    marks.forEach((mark) => this.add(mark));
  }

  /** Also changes the highlight with the same id, if there is one. */
  add(mark: HighlightMark): void {
    this.remove(mark.id);
    this.marks.set(mark.id, mark);
    this.draw(mark);
  }

  remove(id: string): void {
    const mark = this.marks.get(id);
    if (!mark) return;
    this.marks.delete(id);
    this.findChapter(mark.chapterIndex)?.overlayer?.remove(id);
  }

  clear(): void {
    for (const id of [...this.marks.keys()]) this.remove(id);
  }

  /** Marks a passage until this is called again. Null removes the mark. */
  setFound(passage: Passage | null): void {
    if (this.found) this.findChapter(this.found.chapterIndex)?.overlayer?.remove(FOUND);
    this.found = passage;
    if (passage) this.drawFound(passage);
  }

  /** The marked passage, if its chapter is on the page. Null if nothing is marked. */
  locateFound(): { doc: Document; range: Range } | null {
    const doc = this.found && this.findChapter(this.found.chapterIndex)?.doc;
    const range = this.found && doc ? findPassage(doc, this.found) : null;
    return doc && range ? { doc, range } : null;
  }

  get hasFound(): boolean {
    return this.found !== null;
  }

  /** The highlight at a point of a chapter, in coordinates of its document. The newest one wins. */
  hitTest(chapterIndex: number, x: number, y: number): string | null {
    const overlayer = this.findChapter(chapterIndex)?.overlayer;
    if (!overlayer) return null;
    for (const [dx, dy] of TOUCH_OFFSETS) {
      const [id] = overlayer.hitTest({ x: x + dx, y: y + dy });
      if (id !== undefined && this.marks.has(id)) return id;
    }
    return null;
  }

  /** The text of a highlight, if its chapter is on the page. */
  locate(id: string): { doc: Document; range: Range } | null {
    const mark = this.marks.get(id);
    const doc = mark && this.findChapter(mark.chapterIndex)?.doc;
    const range = doc && this.findRange(mark.cfiRange, doc);
    return range ? { doc, range } : null;
  }

  private findChapter(index: number): FoliateChapter | undefined {
    return this.view?.renderer.getContents().find((chapter) => chapter.index === index);
  }

  private draw({ id, cfiRange, chapterIndex, color }: HighlightMark): void {
    const { overlayer, doc } = this.findChapter(chapterIndex) ?? {};
    const range = overlayer && doc && this.findRange(cfiRange, doc);
    if (!range) return;
    drawLines(overlayer, id, range, (group) => {
      group.dataset.highlight = id;
      group.dataset.color = color;
      group.style.fill = `var(--kanso-highlight-${color})`;
    });
  }

  /** A frame, which looks different from all highlights and leaves the text as it is. */
  private drawFound(passage: Passage): void {
    const { overlayer, doc } = this.findChapter(passage.chapterIndex) ?? {};
    const range = overlayer && doc && findPassage(doc, passage);
    if (!range) return;
    drawLines(overlayer, FOUND, range, (group) => {
      group.dataset.found = '';
      Object.assign(group.style, {
        fill: 'none',
        stroke: 'var(--kanso-accent)',
        strokeWidth: '2px',
      });
    });
  }

  /** Null if the text is not there any more. The highlight still is, in the notebook. */
  private findRange(cfi: string, doc: Document): Range | null {
    try {
      const { anchor } = this.view?.resolveNavigation(cfi) ?? {};
      const range = typeof anchor === 'function' ? anchor(doc) : null;
      return range && typeof range === 'object' && 'startContainer' in range ? range : null;
    } catch (error) {
      console.info(`The text of a highlight is missing: ${cfi}`, error);
      return null;
    }
  }
}

/** Draws a box for every line of a text. `decorate` gives them their look. */
function drawLines(
  overlayer: Overlayer,
  key: string,
  range: Range,
  decorate: (group: SVGGElement) => void,
): void {
  overlayer.add(key, { getClientRects: () => textRects(range) }, (rects) => {
    const group = document.createElementNS(SVG, 'g');
    decorate(group);
    for (const { left, top, width, height } of rects) {
      const line = document.createElementNS(SVG, 'rect');
      line.setAttribute('x', String(left));
      line.setAttribute('y', String(top));
      line.setAttribute('width', String(width));
      line.setAttribute('height', String(height));
      group.append(line);
    }
    return group;
  });
}
