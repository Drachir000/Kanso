// @vitest-environment jsdom
import * as CFI from 'foliate-js/epubcfi.js';
import { Overlayer } from 'foliate-js/overlayer.js';
import type { FoliateChapter, View } from 'foliate-js/view.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HIGHLIGHT_COLORS } from '@/core/highlight-colors';
import { AnnotationLayer, type HighlightMark } from '@/engines/epub/annotations';

const LINE = 20;

/** Every paragraph is one line, and every character 10 pixels wide. jsdom has no layout. */
function layOut(): void {
  Range.prototype.getClientRects = function (this: Range) {
    const paragraph = this.startContainer.parentElement?.closest('p');
    if (!paragraph) return [] as unknown as DOMRectList;
    const top = Number(paragraph.dataset.line) * LINE;
    const width = (this.endOffset - this.startOffset) * 10;
    const rect = new DOMRect(this.startOffset * 10, top, width, LINE);
    return [rect] as unknown as DOMRectList;
  };
}

/** Shows chapters like the renderers of the engine: with a new layer for each of them. */
class FakeRenderer extends EventTarget {
  chapters: FoliateChapter[] = [];

  getContents(): FoliateChapter[] {
    return this.chapters;
  }

  show(index: number): FoliateChapter {
    const doc = document.implementation.createHTMLDocument();
    doc.body.innerHTML = Array.from(
      { length: 5 },
      (_, line) => `<p data-line="${line}">Chapter ${index}, line ${line}</p>`,
    ).join('');
    const chapter: FoliateChapter = { index, doc, overlayer: new Overlayer() };
    this.chapters.push(chapter);
    this.dispatchEvent(new CustomEvent('create-overlayer', { detail: { index, doc } }));
    return chapter;
  }

  hide(index: number): void {
    this.chapters = this.chapters.filter((chapter) => chapter.index !== index);
  }
}

const cfi = (chapterIndex: number, line: number, start = 0, end = 7) => {
  const path = `/${(line + 1) * 2}/1`;
  return `epubcfi(/6/${(chapterIndex + 1) * 2}!/4,${path}:${start},${path}:${end})`;
};

const mark = (id: string, chapterIndex: number, line: number): HighlightMark => ({
  id,
  chapterIndex,
  cfiRange: cfi(chapterIndex, line),
  color: 'amber',
});

describe('highlights on the page', () => {
  let renderer: FakeRenderer;
  let layer: AnnotationLayer;

  /** Only the two members that the layer needs, with real CFIs. */
  function openView(): void {
    renderer = new FakeRenderer();
    const resolveNavigation = (target: string) => {
      const path = CFI.parse(target);
      // Leads through the package file, where every chapter counts twice.
      const chapter = (path.parent ?? path).shift()?.at(-1)?.index ?? 0;
      return { index: chapter / 2 - 1, anchor: (doc: Document) => CFI.toRange(doc, path) };
    };
    layer.connect({ renderer, resolveNavigation } as unknown as View);
  }

  beforeEach(() => {
    layOut();
    layer = new AnnotationLayer();
    openView();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(Range.prototype, 'getClientRects');
  });

  const drawn = ({ overlayer }: FoliateChapter) =>
    [...(overlayer?.element.querySelectorAll('g') ?? [])].map((group) => group.dataset.highlight);

  it('are drawn where their text is, in the colour of the theme', () => {
    const chapter = renderer.show(1);
    layer.add({ id: 'a', chapterIndex: 1, cfiRange: cfi(1, 2, 3, 9), color: 'green' });
    const group = chapter.overlayer?.element.querySelector('g');
    expect(group?.dataset.color).toBe('green');
    expect(group?.style.fill).toBe('var(--kanso-highlight-green)');
    const lines = [...(group?.querySelectorAll('rect') ?? [])].map((line) =>
      ['x', 'y', 'width', 'height'].map((name) => line.getAttribute(name)),
    );
    expect(lines).toEqual([['30', '40', '60', '20']]);
    // The chapter itself stays exactly as it was, or positions would no longer fit.
    expect(chapter.doc.body.querySelectorAll('*')).toHaveLength(5);
  });

  it('have one variable for each colour', () => {
    const chapter = renderer.show(0);
    layer.set(HIGHLIGHT_COLORS.map((color, line) => ({ ...mark(color, 0, line), color })));
    const fills = [...(chapter.overlayer?.element.querySelectorAll('g') ?? [])].map(
      (group) => group.style.fill,
    );
    expect(fills).toEqual(HIGHLIGHT_COLORS.map((color) => `var(--kanso-highlight-${color})`));
  });

  it('appear with their chapter, whenever that is', () => {
    layer.set([mark('a', 0, 1), mark('b', 1, 1), mark('c', 1, 3)]);
    expect(drawn(renderer.show(0))).toEqual(['a']);
    expect(drawn(renderer.show(1))).toEqual(['b', 'c']);
    renderer.hide(1);
    layer.add(mark('d', 1, 2));
    expect(drawn(renderer.show(1))).toEqual(['b', 'c', 'd']);
  });

  it('survive a change of the reading mode, which builds all pages again', () => {
    layer.set([mark('a', 0, 1)]);
    renderer.show(0);
    layer.disconnect();
    layer.add(mark('b', 0, 2));
    openView();
    expect(drawn(renderer.show(0))).toEqual(['a', 'b']);
  });

  it('change without leaving anything behind', () => {
    const chapter = renderer.show(0);
    layer.add(mark('a', 0, 1));
    layer.add(mark('b', 0, 2));
    layer.add({ ...mark('a', 0, 1), color: 'pink' });
    expect(drawn(chapter)).toEqual(['b', 'a']);
    layer.remove('b');
    layer.remove('unknown');
    expect(drawn(chapter)).toEqual(['a']);
    layer.clear();
    expect(chapter.overlayer?.element.childElementCount).toBe(0);
    expect(drawn(renderer.show(1))).toEqual([]);
  });

  it('add listeners once per book view, however many there are', () => {
    const listen = vi.spyOn(renderer, 'addEventListener');
    renderer.show(0);
    for (let round = 0; round < 10; round += 1) layer.add(mark(`h${round}`, 0, 1));
    layer.clear();
    expect(listen).not.toHaveBeenCalled();
  });

  it('are found by a tap on them or right next to them', () => {
    renderer.show(1);
    layer.set([mark('a', 1, 1), mark('b', 1, 1), mark('c', 1, 4)]);
    // Line 1 reaches from 20 to 40. The newest highlight lies on top.
    expect(layer.hitTest(1, 35, 30)).toBe('b');
    expect(layer.hitTest(1, 35, 45)).toBe('b');
    expect(layer.hitTest(1, 35, 60)).toBeNull();
    expect(layer.hitTest(1, 200, 30)).toBeNull();
    expect(layer.hitTest(0, 35, 30)).toBeNull();
    expect(layer.locate('c')?.range.toString()).toBe('Chapter');
    expect(layer.locate('unknown')).toBeNull();
  });

  it('are left out if their text is gone', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const chapter = renderer.show(0);
    layer.set([{ ...mark('gone', 0, 1), cfiRange: cfi(0, 80) }, mark('a', 0, 1)]);
    expect(drawn(chapter)).toEqual(['a']);
    expect(info).toHaveBeenCalledTimes(1);
  });
});
