// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { findTappedWords, readContext } from '@/engines/epub/text-context';

/** Every character is a square of this size, in one endless line. There is no layout in jsdom. */
const SIZE = 20;

/** Kept apart, because the text of a chapter is only read once. */
function chapterOf(markup: string): Document {
  const doc = document.implementation.createHTMLDocument('Chapter 1');
  doc.body.innerHTML = markup;
  return doc;
}

const textNodes = (doc: Document): Text[] => {
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  return nodes;
};

/** Lets the document answer where its text is. Readings are in the same line, for simplicity. */
function layOut(doc: Document): void {
  const nodes = textNodes(doc);
  const startOf = (node: Text) =>
    nodes.slice(0, nodes.indexOf(node)).reduce((sum, { length }) => sum + length, 0);
  Object.assign(doc, {
    // Like in a browser, the closest one if there is none at this point.
    caretPositionFromPoint: (x: number) => {
      const at = Math.max(0, Math.round(x / SIZE));
      const node = nodes.find((candidate) => at <= startOf(candidate) + candidate.length);
      const offsetNode = node ?? nodes.at(-1);
      if (!offsetNode) return null;
      return { offsetNode, offset: Math.min(at - startOf(offsetNode), offsetNode.length) };
    },
  });
  Range.prototype.getClientRects = function (this: Range) {
    const start = startOf(this.startContainer as Text);
    const left = (start + this.startOffset) * SIZE;
    const right = (start + this.endOffset) * SIZE;
    return [{ left, right, top: 0, bottom: SIZE }] as unknown as DOMRectList;
  };
}

/** Taps a character, by default in its middle. */
function tap(markup: string, target: string, { x = SIZE / 2, y = SIZE / 2 } = {}) {
  const doc = chapterOf(markup);
  layOut(doc);
  const at = textNodes(doc)
    .map(({ data }) => data)
    .join('')
    .indexOf(target);
  return findTappedWords(doc, 4, at * SIZE + x, y);
}

/** What was tapped, in brackets. */
const show = ({
  context: { sentence, offsetInSentence, endInSentence },
  isKanji,
  isAnnotated,
}: ReturnType<typeof findTappedWords>[number]) =>
  sentence.slice(0, offsetInSentence) +
  `[${sentence.slice(offsetInSentence, endInSentence)}]` +
  sentence.slice(endInSentence) +
  (isKanji ? '' : ' maybe') +
  (isAnnotated ? ' annotated' : '');

const RUBY = '<p>朝。<ruby>転生<rt>てんせい</rt></ruby>して<b>行</b>く。式を行う。</p>';

describe('the sentence around a selection', () => {
  function select(markup: string, first: string, last = first) {
    const doc = chapterOf(markup);
    const nodes = textNodes(doc);
    const start = nodes.find(({ data }) => data.includes(first));
    const end = nodes.find((node, at) => {
      return start && at >= nodes.indexOf(start) && node.data.includes(last);
    });
    if (!start || !end) throw new Error('Not in the text');
    const range = doc.createRange();
    range.setStart(start, start.data.indexOf(first));
    range.setEnd(end, end.data.indexOf(last) + last.length);
    return readContext(range, 4);
  }

  it('has no readings in it', () => {
    expect(select(RUBY, '行')).toEqual({
      sentence: '転生して行く。',
      offsetInSentence: 4,
      endInSentence: 5,
      chapterIndex: 4,
      sentenceOffset: 2,
    });
    // From inside of a word with a reading to the text behind it.
    expect(select(RUBY, '転生', '行')).toMatchObject({
      sentence: '転生して行く。',
      offsetInSentence: 0,
      endInSentence: 5,
    });
  });

  it('counts from the start of the chapter', () => {
    const context = select(`<h1>一</h1>\n ${RUBY}`, '式');
    expect(context).toMatchObject({ sentence: '式を行う。', sentenceOffset: 11 });
  });

  it('is only known for a single paragraph', () => {
    const two = '<p>学校へ行く。</p><p>式を行う。</p>';
    expect(select(two, '行く。', '式')).toBeNull();
    expect(select(two, '行く。', '行く。')).toMatchObject({ endInSentence: 6 });
    expect(select(two, '式')).toMatchObject({ sentence: '式を行う。', sentenceOffset: 7 });
  });
});

describe('a tap', () => {
  it.each([
    ['a kanji', RUBY, '行', ['転生して[行]く。']],
    ['its ending', RUBY, 'く', ['転生して行[く]。 maybe']],
    ['a word with a reading', RUBY, '生', ['転[生]して行く。 annotated']],
    ['the reading', RUBY, 'せ', ['[転]生して行く。 annotated']],
    ['the ending of such a word', RUBY, 'て行', ['転生し[て]行く。 maybe annotated']],
    ['kana without any kanji before it', '<p>これは本</p>', 'れ', []],
    ['katakana', '<p>生ビール</p>', 'ー', []],
    ['punctuation', RUBY, '。式', []],
    ['another language', '<p>Kanji</p>', 'n', []],
    [
      'a word with dots that stress it',
      '<p><ruby>行<rt>﹅</rt></ruby>く。</p>',
      '行',
      ['[行]く。'],
    ],
    ['an empty reading', '<p><ruby>行<rt></rt></ruby>く。</p>', '行', ['[行]く。']],
    ['a rare kanji', '<p>𠮟る。</p>', '𠮟', ['[𠮟]る。']],
  ])('on %s', (_, markup, target, expected) => {
    expect(tap(markup, target).map(show)).toEqual(expected);
  });

  it('may miss the kanji by a little', () => {
    const text = '<p>「行く」</p>';
    expect(tap(text, '「', { x: 13 }).map(show)).toEqual(['[行]く']);
    expect(tap(text, '「', { x: 11 }).map(show)).toEqual([]);
    expect(tap(text, '行', { y: -6 }).map(show)).toEqual(['[行]く']);
    expect(tap(text, '行', { y: SIZE + 6 }).map(show)).toEqual(['[行]く']);
    expect(tap(text, '行', { y: SIZE + 9 }).map(show)).toEqual([]);
  });

  it('close to a kanji may still mean the word before it', () => {
    expect(tap('<p>学校へ行く。</p>', 'へ', { x: 15 }).map(show)).toEqual([
      '学校[へ]行く。 maybe',
      '学校へ[行]く。',
    ]);
  });

  it('works without the newer way to find text', () => {
    const doc = chapterOf(RUBY);
    layOut(doc);
    const caretPositionFromPoint = doc.caretPositionFromPoint.bind(doc);
    Object.assign(doc, {
      caretPositionFromPoint: undefined,
      caretRangeFromPoint: (x: number, y: number) => {
        const caret = caretPositionFromPoint(x, y);
        return caret && { startContainer: caret.offsetNode, startOffset: caret.offset };
      },
    });
    const at = '朝。転生てんせいして'.length;
    expect(findTappedWords(doc, 4, (at + 0.5) * SIZE, 10).map(show)).toEqual(['転生して[行]く。']);
  });

  it('hits nothing outside of the text', () => {
    const doc = chapterOf('');
    layOut(doc);
    expect(findTappedWords(doc, 4, 10, 10)).toEqual([]);
    Object.assign(doc, { caretPositionFromPoint: () => null });
    expect(findTappedWords(doc, 4, 10, 10)).toEqual([]);
  });
});
