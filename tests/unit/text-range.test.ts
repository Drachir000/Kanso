// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  firstVisibleLine,
  readText,
  trimToText,
  visibleBox,
  wordOfReading,
} from '@/engines/epub/text-range';
import { watchSelection } from '@/engines/epub/text-selection';

function show(markup: string): void {
  document.body.innerHTML = markup;
}

/** Selects from the first `|` in the text to the second one. */
function rangeIn(markup: string): Range {
  show(markup);
  const range = document.createRange();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let isStart = true;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    for (let at = node.data.indexOf('|'); at >= 0; at = node.data.indexOf('|')) {
      node.deleteData(at, 1);
      if (isStart) range.setStart(node, at);
      else range.setEnd(node, at);
      isStart = false;
    }
  }
  return range;
}

describe('selected text', () => {
  it.each([
    ['a part of a line', '<p>One |two three| four</p>', 'two three'],
    ['formatted text', '<p>One |two <b>three</b> <i>fo|ur</i></p>', 'two three fo'],
    ['several paragraphs', '<p>On|e</p>\n  <p>Two\n  lines</p>\n<p>Th|ree</p>', 'e\nTwo lines\nTh'],
    ['line breaks', '<p>|One<br/>two<br/>\n three|</p>', 'One\ntwo\nthree'],
    [
      'kanji without their readings',
      '<p>|その<ruby>転生<rt>てんせい</rt></ruby>した<ruby>者<rp>(</rp><rt>もの</rt><rp>)</rp></ruby>|の</p>',
      'その転生した者',
    ],
    ['nothing hidden', '<p>|One<style>p {}</style> two|</p>', 'One two'],
    ['nothing at all', '<p>|One</p><p>|Two</p>', 'One'],
  ])('is %s', (_name, markup, text) => expect(readText(rangeIn(markup))).toBe(text));

  it('does not have to be read completely', () => {
    const paragraphs = Array.from({ length: 100 }, (_, index) => `<p>Paragraph ${index}</p>`);
    const range = rangeIn(`<p>|Start</p>${paragraphs.join('')}<p>End|</p>`);
    expect(readText(range, 20)).toBe('Start\nParagraph 0\nParagraph 1');
  });

  it('is found if only elements are given', () => {
    show('<p>One</p><p>Two</p><p>Three</p>');
    const range = document.createRange();
    range.setStart(document.body, 1);
    range.setEnd(document.body, 2);
    expect(readText(range)).toBe('Two');
  });
});

describe('trimming a range', () => {
  it('leaves out spaces and what is only touched', () => {
    // What browsers select with a triple click: up to the start of the next paragraph.
    const range = rangeIn('<p>One | two three |</p><p>Four</p>');
    range.setEnd(document.querySelectorAll('p')[1] ?? document.body, 0);
    const trimmed = trimToText(range);
    expect(trimmed?.toString()).toBe('two three');
    expect(trimmed?.startContainer.nodeType).toBe(Node.TEXT_NODE);
    expect(trimmed?.endContainer.nodeType).toBe(Node.TEXT_NODE);
    // The original stays as it is.
    expect(range.toString()).not.toBe('two three');
  });

  it('never starts or ends in a reading', () => {
    const range = rangeIn(
      '<p><ruby>転生<rt>てん|せい</rt></ruby>した<ruby>者<rt>も|の</rt></ruby></p>',
    );
    const trimmed = trimToText(range);
    expect(trimmed && readText(trimmed)).toBe('した者');
  });

  it('gives nothing if there is no text', () => {
    expect(trimToText(rangeIn('<p>One| |two</p>'))).toBeNull();
    expect(trimToText(rangeIn('<ruby>者<rt>|もの|</rt></ruby>'))).toBeNull();
  });
});

describe('a selected reading', () => {
  it.each([
    ['all of it', '<p>その<ruby>転生<rt>|てんせい|</rt></ruby>した</p>', '転生'],
    ['a part of it', '<p><ruby>転生<rp>(</rp><rt>て|ん|せい</rt><rp>)</rp></ruby></p>', '転生'],
    ['one of several', '<p><ruby>東<rt>とう</rt>京<rt>|きょう|</rt></ruby>へ</p>', '東京'],
  ])('stands for its word: %s', (_name, markup, word) => {
    const range = wordOfReading(rangeIn(markup));
    expect(range && readText(range)).toBe(word);
    // Selecting that must not lead here again.
    expect(range && wordOfReading(range)).toBeNull();
  });

  it.each([
    '<p>|その|</p>',
    '<p><ruby>|転|生<rt>てんせい</rt></ruby></p>',
    '<p><ruby>転|生<rt>てん|せい</rt></ruby></p>',
    '<p><ruby> <rt>|てんせい|</rt></ruby></p>',
  ])('is nothing else: %s', (markup) => expect(wordOfReading(rangeIn(markup))).toBeNull());
});

it('the visible box of a selection ends at the page', () => {
  const page = { left: 0, top: 0, right: 400, bottom: 800 };
  const box = (left: number, top: number, right: number, bottom: number) => ({
    left,
    top,
    right,
    bottom,
  });
  expect(visibleBox([box(300, 760, 380, 780), box(420, 20, 500, 40)], page)).toEqual(
    box(300, 760, 380, 780),
  );
  expect(visibleBox([box(10, 700, 380, 720), box(10, 790, 200, 810)], page)).toEqual(
    box(10, 700, 380, 800),
  );
  expect(visibleBox([box(399.5, 10, 480, 30)], page)).toBeNull();
  expect(visibleBox([], page)).toBeNull();
});

describe('watching the selection', () => {
  const onChange = vi.fn<(range: Range | null) => void>();
  let stop: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    onChange.mockReset();
    document.getSelection()?.removeAllRanges();
    show('<p>One two three</p>');
    stop = watchSelection(document, onChange);
  });

  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  /** jsdom sends `selectionchange` late, if at all. */
  function select(start: number, end: number): void {
    const text = document.querySelector('p')?.firstChild;
    const selection = document.getSelection();
    if (!text || !selection) throw new Error('No text');
    selection.setBaseAndExtent(text, start, text, end);
    document.dispatchEvent(new Event('selectionchange'));
  }
  const pointer = (type: string, pointerType: string) =>
    document.dispatchEvent(Object.assign(new Event(type), { pointerType }));
  const reported = () => onChange.mock.calls.map(([range]) => range?.toString() ?? null);

  it('waits until the mouse button is released', () => {
    pointer('pointerdown', 'mouse');
    select(0, 3);
    vi.advanceTimersByTime(5000);
    expect(reported()).toEqual([]);
    select(0, 7);
    pointer('pointerup', 'mouse');
    vi.runAllTimers();
    expect(reported()).toEqual(['One two']);
  });

  it('waits for a pause while a finger moves the handles', () => {
    // A long press ends the touch before the finger is lifted.
    pointer('pointerdown', 'touch');
    pointer('pointercancel', 'touch');
    for (const end of [3, 5, 7]) {
      select(0, end);
      vi.advanceTimersByTime(100);
    }
    expect(reported()).toEqual([]);
    vi.runAllTimers();
    expect(reported()).toEqual(['One two']);
    select(4, 13);
    vi.runAllTimers();
    expect(reported()).toEqual(['One two', 'two three']);
  });

  it('reports at once when the selection is gone, but only if there was one', () => {
    select(2, 2);
    expect(reported()).toEqual([]);
    select(0, 3);
    vi.runAllTimers();
    select(2, 2);
    select(3, 3);
    expect(reported()).toEqual(['One', null]);
  });

  it('says nothing after it was stopped', () => {
    select(0, 3);
    stop();
    vi.runAllTimers();
    select(0, 7);
    vi.runAllTimers();
    expect(reported()).toEqual([]);
  });
});

describe('the first line of a text', () => {
  const screen = { left: 0, top: 0, right: 400, bottom: 800 };
  const box = (left: number, top: number, width: number, height: number) => ({
    left,
    top,
    right: left + width,
    bottom: top + height,
  });

  it('contains all parts of a word, but not its rest on the next line', () => {
    const parts = [box(340, 100, 20, 24), box(360, 98, 20, 26), box(10, 140, 40, 24)];
    expect(firstVisibleLine(parts, screen, false)).toEqual(box(340, 98, 40, 26));
  });

  it('is a column in vertical text', () => {
    const parts = [box(300, 740, 24, 20), box(300, 760, 24, 20), box(260, 10, 24, 40)];
    expect(firstVisibleLine(parts, screen, true)).toEqual(box(300, 740, 24, 40));
  });

  it('skips what is on another page', () => {
    const parts = [box(-60, 700, 40, 24), box(10, 20, 40, 24)];
    expect(firstVisibleLine(parts, screen, false)).toEqual(box(10, 20, 40, 24));
    expect(firstVisibleLine(parts.slice(0, 1), screen, false)).toBeNull();
  });
});
