import type { FoliateBook, FoliateTarget } from 'foliate-js/view.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { ChapterTextBuilder, findOrigin, normalizeText, type Paragraph } from '@/core/chapter-text';
import { readMarkup } from '@/core/markup-tokens';
import { cutAfterSentence, extractContext, splitSentences } from '@/core/search-text';
import { parseBook } from '@/engines/epub/book-metadata';
import { charOffsetOf, findPassage, readChapterText } from '@/engines/epub/chapter-offsets';
import type { IndexedParagraph, OpenedBook } from '@/workers/indexer-messages';
import { IndexerHost } from '@/workers/indexer/indexer-host';
import {
  createSyntheticEpub,
  JAPANESE_BOOK,
  VERTICAL_BOOK,
  type SyntheticEpubOptions,
} from '../fixtures/synthetic-epub';
import { createZip } from '../fixtures/zip';
import { installDomParsing } from '../helpers/dom-parsing';

beforeAll(installDomParsing);

function read(body: string): Paragraph[] {
  const builder = new ChapterTextBuilder<null>();
  for (const token of readMarkup(
    `<html><head><title>No</title></head><body>${body}</body></html>`,
  )) {
    if (token.type === 'text') builder.addText(token.text, null);
    else if (token.type === 'close') builder.closeElement(token.name);
    else {
      builder.openElement(token.name);
      if (token.isEmpty) builder.closeElement(token.name);
    }
  }
  return builder.finish().paragraphs;
}

const texts = (body: string) => read(body).map(({ text }) => text);

describe('the text of a chapter', () => {
  it.each([
    ['a word below its reading', '<p><ruby>転生<rt>てんせい</rt></ruby>したら</p>', ['転生したら']],
    [
      'readings with brackets for old readers',
      '<p>その<ruby>転<rp>(</rp><rt>てん</rt><rp>)</rp>生<rp>(</rp><rt>せい</rt><rp>)</rp></ruby>者</p>',
      ['その転生者'],
    ],
    [
      'readings whose closing tags are left out',
      '<p><ruby>転<rt>てん<rp>)<rb>生<rt>せい</ruby>したら</p>',
      ['転生したら'],
    ],
    [
      'grouped readings',
      '<p><ruby><rb>転</rb><rb>生</rb><rtc><rt>てん</rt><rt>せい</rt></rtc></ruby>した</p>',
      ['転生した'],
    ],
    ['formatted words', '<p>Vel<b>do</b><i>ra</i> slept.</p>', ['Veldora slept.']],
    ['spaces and line breaks', '<p>\n  One\t two\n  <b> three</b> </p>', ['One two three']],
    [
      'the wide space that starts Japanese paragraphs',
      '<p>　その村では　静かに</p>',
      ['その村では 静かに'],
    ],
    ['characters that nobody sees', '<p>Vel&shy;do&#8203;ra\ufeff</p>', ['Veldora']],
    [
      'named and numbered characters',
      '<p>&ldquo;Caf&eacute;&rdquo;&nbsp;&#8212;&#x4e00; &amp;amp; &unknown;</p>',
      ['“Café” —一 &amp; &unknown;'],
    ],
    ['unescaped sections', '<p><![CDATA[1 < 2 & 3]]></p>', ['1 < 2 & 3']],
    [
      'nothing hidden',
      '<style>p > a {}</style><p>One<!-- <p>two</p> --></p><script>if (a<b) "</p>";</script>',
      ['One'],
    ],
    [
      'headings, lists, quotes and tables',
      '<h1>A</h1><ul><li>B</li><li>C</li></ul><blockquote>D</blockquote><table><tr><td>E</td><td>F</td></tr></table>',
      ['A', 'B', 'C', 'D', 'E', 'F'],
    ],
    ['text next to paragraphs', '<div>A<p>B</p>C</div>D', ['A', 'B', 'C', 'D']],
    ['lines', '<p>A<br/>B<br>C</p><hr/>', ['A', 'B', 'C']],
    ['empty paragraphs', '<p>A</p><p/><p>  </p><p>&nbsp;</p><p>B</p>', ['A', 'B']],
    ['paragraphs that are never closed', '<p>A<p>B<div>C', ['A', 'B', 'C']],
    ['a file that is cut off', '<p>A</p><p>B <b class="', ['A', 'B']],
  ])('contains %s', (_name, body, expected) => expect(texts(body)).toEqual(expected));

  it('counts paragraphs and characters from the start of the chapter', () => {
    const paragraphs = read(
      '<h1>One</h1>\n<p> </p><p><ruby>転生<rt>てんせい</rt></ruby>した。</p><p>𠮷 end</p><p>x</p>',
    );
    expect(paragraphs).toMatchObject([
      { paragraphIndex: 0, charOffset: 0, text: 'One' },
      { paragraphIndex: 1, charOffset: 4, text: '転生した。' },
      { paragraphIndex: 2, charOffset: 10, text: '𠮷 end' },
      { paragraphIndex: 3, charOffset: 17, text: 'x' },
    ]);
    // An offset is a position in all paragraphs, joined by one line break.
    const all = paragraphs.map(({ text }) => text).join('\n');
    for (const { charOffset, text } of paragraphs)
      expect(all.startsWith(text, charOffset)).toBe(true);
  });

  it('treats a search term in the same way', () => {
    expect(normalizeText('  Vel\u00addora \n Tempest　')).toBe('Veldora Tempest');
    expect(normalizeText('a\n\nb')).toBe('a b');
    expect(normalizeText(' \u200b　')).toBe('');
  });

  it('reads a file that was made to be slow in no time', () => {
    const start = performance.now();
    texts('<p>'.repeat(20_000) + '<'.repeat(20_000));
    texts('<b a="'.repeat(20_000));
    texts('</script'.repeat(20_000) + '<script>'.repeat(20_000));
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it('knows where every character comes from', () => {
    expect(findOrigin([], 0)).toBeNull();
    const runs = [
      { source: 'a', position: 2, charOffset: 0, length: 3 },
      { source: 'b', position: 0, charOffset: 4, length: 2 },
    ];
    const at = (charOffset: number) => {
      const origin = findOrigin(runs, charOffset);
      return `${origin?.source}${origin?.position}`;
    };
    expect([0, 2, 3, 4, 5, 99].map(at)).toEqual(['a2', 'a4', 'a4', 'b0', 'b1', 'b1']);
  });
});

describe('sentences', () => {
  const split = (text: string) =>
    splitSentences(text).map(({ start, end }) => text.slice(start, end).trim());

  it.each([
    ['He left. She stayed! Why? Nobody knew', ['He left.', 'She stayed!', 'Why?', 'Nobody knew']],
    [
      '“Stop!” he said. “Now?” “Yes.” Silence.',
      ['“Stop!” he said.', '“Now?”', '“Yes.”', 'Silence.'],
    ],
    ['Mr. Smith and J. R. Doe paid 3.50. Good.', ['Mr. Smith and J. R. Doe paid 3.50.', 'Good.']],
    ['Wait... what? He was... Gone.', ['Wait... what?', 'He was...', 'Gone.']],
    ['村は静かだった。誰？　逃げろ！走れ', ['村は静かだった。', '誰？', '逃げろ！', '走れ']],
    [
      '「行くぞ。」と彼は言った。「待て！」「嫌だ」',
      ['「行くぞ。」と彼は言った。', '「待て！」', '「嫌だ」'],
    ],
    ['「転生」という言葉だ。……そうか。', ['「転生」という言葉だ。', '……そうか。']],
    ['え!?何だ。', ['え!?', '何だ。']],
    ['', []],
  ])('of "%s"', (text, expected) => {
    expect(split(text)).toEqual(expected);
    // Nothing gets lost in between.
    expect(
      splitSentences(text)
        .map(({ start, end }) => text.slice(start, end))
        .join(''),
    ).toBe(text);
  });

  it('end the text that the reader has seen', () => {
    const text = 'He met Al. Al was a spy. Al died.';
    expect(cutAfterSentence(text, 0)).toBe('He met Al.');
    expect(cutAfterSentence(text, 10)).toBe('He met Al.');
    expect(cutAfterSentence(text, 11)).toBe('He met Al. Al was a spy.');
    expect(cutAfterSentence(text, 99)).toBe(text);
    expect(cutAfterSentence(text, -1)).toBe('');
    expect(cutAfterSentence('彼は来た。彼は死んだ。', 2)).toBe('彼は来た。');
  });
});

describe('the context of a match', () => {
  /** The context of the text between two `|`, joined again. */
  function contextOf(...marked: string[]) {
    const index = marked.findIndex((text) => text.includes('|'));
    const [before = '', match = ''] = (marked[index] ?? '').split('|');
    const paragraphs = marked.map((text) => text.replaceAll('|', ''));
    const excerpt = extractContext(paragraphs, index, {
      start: before.length,
      length: match.length,
    });
    expect(excerpt.match).toBe(match);
    return `${excerpt.before}|${match}|${excerpt.after}`;
  }

  it('is the sentence before it, its own, and the one after it', () => {
    expect(contextOf('One. Two. Here is |Veldora| now. Four. Five.')).toBe(
      'Two. Here is |Veldora| now. Four.',
    );
    expect(contextOf('一。二。ここに|転生|した。四。五。')).toBe('二。ここに|転生|した。四。');
  });

  it('takes more from one side if the other one has nothing', () => {
    expect(contextOf('|Veldora| slept. Two. Three. Four.')).toBe('|Veldora| slept. Two. Three.');
    expect(contextOf('One. Two. Three. |Veldora|.')).toBe('Two. Three. |Veldora|.');
    expect(contextOf('Only |Veldora|.')).toBe('Only |Veldora|.');
  });

  it('continues in the paragraphs around it, which are often a single sentence', () => {
    expect(contextOf('一。二。', '「|転生|だ」', '三。四。')).toBe('二。\n「|転生|だ」\n三。');
    expect(contextOf('One.', 'Two.', 'Then |Veldora| came.')).toBe(
      'One.\nTwo.\nThen |Veldora| came.',
    );
  });

  it('covers a match that is longer than a sentence', () => {
    expect(contextOf('One. Two |a. B| three. Four. Five.')).toBe('One. Two |a. B| three. Four.');
  });

  it('never becomes a whole page', () => {
    const long = 'word '.repeat(200);
    const text = contextOf(`${long}|Veldora| ${long}`);
    expect(text.length).toBeLessThan(150);
    expect(text).toMatch(/^….*\|Veldora\|.*…$/);
    expect(contextOf(`${long}. |Veldora| slept. A ${long}.`)).toBe('|Veldora| slept.');
  });
});

/** Everything the indexer finds in a book, chapter by chapter. */
function indexBook(bytes: Uint8Array): IndexedParagraph[][] {
  const host = new IndexerHost();
  const ask = (request: Parameters<IndexerHost['answer']>[0]) => {
    const response = host.answer(request);
    if (!response.ok) throw new Error(response.message);
    return response.value;
  };
  const { chapterCount } = ask({ id: 1, type: 'openBook', bytes }) as OpenedBook;
  return Array.from(
    { length: chapterCount },
    (_, chapterIndex) => ask({ id: 2, type: 'readChapter', chapterIndex }) as IndexedParagraph[],
  );
}

/** The chapter as the reader shows it. Like foliate-js, reads broken files as HTML. */
async function openChapter(book: FoliateBook, index: number): Promise<Document> {
  const doc = await book.sections[index]?.createDocument?.();
  if (!doc) throw new Error(`Chapter ${index} is missing`);
  if (!doc.querySelector('parsererror')) return doc;
  const markup = await book.loadText?.((book.sections[index] as { id?: string }).id ?? '');
  return new DOMParser().parseFromString(markup ?? '', 'text/html');
}

const MIXED =
  'Some <b>bold</b> &amp; <i>nested <u>text</u></i><!-- no --> with\n  <br/> a break, 𠮷, ' +
  '<ruby>転生<rt>てんせい</rt></ruby>したら<![CDATA[ <raw> ]]>and an <img src="x.png" alt="no"/> image.';

describe('the indexer and the reader', () => {
  const books: [string, SyntheticEpubOptions][] = [
    ['an English book', {}],
    ['an EPUB 2 book', { version: 2 }],
    ['a Japanese book', JAPANESE_BOOK],
    ['a vertical book', VERTICAL_BOOK],
    ['mixed markup', { filler: MIXED, firstChapterExtra: '<div>Loose <p>inner</p> text</div>' }],
    ['Windows line breaks', { filler: 'One\r\n two\r\n\r\n three' }],
    ['names that XML does not know', { filler: 'Caf&eacute;&nbsp;&mdash; open' }],
    ['tags that are never closed', { filler: 'One<br>two <b>three</i> four' }],
  ];

  it.each(books)('agree about every position in %s', async (_name, options) => {
    const { bytes } = createSyntheticEpub({ chapters: 3, paragraphsPerChapter: 4, ...options });
    const chapters = indexBook(bytes);
    const book = await parseBook(bytes, 'a.epub');
    expect(chapters).toHaveLength(book.sections.length);

    for (const [index, paragraphs] of chapters.entries()) {
      const doc = await openChapter(book, index);
      const simplify = ({ paragraphIndex, charOffset, text }: Omit<Paragraph, 'origin'>) => ({
        paragraphIndex,
        charOffset,
        text,
      });
      expect(paragraphs.length).toBeGreaterThan(4);
      expect(paragraphs.map(simplify)).toEqual(readChapterText(doc).paragraphs.map(simplify));
    }
  });

  it('agree about the CFI of every paragraph', async () => {
    const { bytes } = createSyntheticEpub({
      chapters: 3,
      paragraphsPerChapter: 4,
      filler: MIXED,
      firstChapterExtra: '<div>Loose <p>inner</p> text</div>',
    });
    const book = (await parseBook(bytes, 'a.epub')) as FoliateBook & {
      resolveCFI: (cfi: string) => FoliateTarget;
    };
    for (const [chapterIndex, paragraphs] of indexBook(bytes).entries()) {
      const doc = await openChapter(book, chapterIndex);
      for (const { locationCfi, charOffset } of paragraphs) {
        const { index, anchor } = book.resolveCFI(locationCfi);
        expect(index).toBe(chapterIndex);
        const range = typeof anchor === 'function' ? anchor(doc) : null;
        expect(charOffsetOf(range as Range)).toBe(charOffset);
      }
    }
  });
});

describe('finding a passage on the page', () => {
  const parse = (body: string) =>
    new DOMParser().parseFromString(`<html><body>${body}</body></html>`, 'text/html');

  it('leads to exactly this text, even if it is spread over elements', () => {
    const doc = parse(
      '<h1>Title</h1><p>Vel<b>do</b>ra  and <ruby>転生<rt>てんせい</rt></ruby>した</p>',
    );
    const text = readChapterText(doc)
      .paragraphs.map((paragraph) => paragraph.text)
      .join('\n');
    expect(text).toBe('Title\nVeldora and 転生した');
    for (const word of ['Title', 'Veldora', 'and', '転生した', 'した']) {
      const range = findPassage(doc, { charOffset: text.indexOf(word), length: word.length });
      if (!range) throw new Error(`"${word}" was not found`);
      expect(range.toString().replace('てんせい', '')).toBe(word);
      expect(charOffsetOf(range)).toBe(text.indexOf(word));
    }
  });

  it('works backwards from any place', () => {
    const doc = parse('<p>One</p> <p id="two">Two <b>words</b></p><p></p>');
    const at = (node: Node | null | undefined, offset: number) => {
      const range = doc.createRange();
      if (node) range.setStart(node, offset);
      return charOffsetOf(range);
    };
    const two = doc.getElementById('two');
    expect(at(doc.body, 0)).toBe(0);
    expect(at(doc.body.firstChild?.firstChild, 2)).toBe(2);
    // Between paragraphs, the next one counts.
    expect(at(doc.body.firstChild?.firstChild, 3)).toBe(4);
    expect(at(two, 0)).toBe(4);
    expect(at(two?.lastChild, 0)).toBe(8);
    expect(at(doc.body, 4)).toBe(13);
  });

  it('gives up if there is no text', () => {
    const doc = parse('<img src="a.png">');
    expect(findPassage(doc, { charOffset: 0, length: 3 })).toBeNull();
    const range = doc.createRange();
    range.selectNode(doc.body);
    expect(charOffsetOf(range)).toBe(0);
  });
});

describe('the chapters of a book', () => {
  const page = (body: string) => `<html><head/><body>${body}</body></html>`;

  function createBook(parts: {
    manifest: string;
    spine: string;
    files: Record<string, string>;
    guide?: string;
  }): Uint8Array {
    const { manifest, spine, files, guide = '' } = parts;
    return createZip([
      {
        name: 'META-INF/container.xml',
        data: '<container><rootfiles><rootfile full-path="O/p.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
      },
      {
        name: 'O/p.opf',
        data: `<opf:package><opf:metadata/><opf:manifest>${manifest}</opf:manifest><opf:spine toc="ncx">${spine}</opf:spine>${guide}</opf:package>`,
      },
      ...Object.entries(files).map(([name, data]) => ({ name: `O/${name}`, data })),
    ]);
  }

  it('are counted without entries that lead nowhere', () => {
    const chapters = indexBook(
      createBook({
        manifest: '<opf:item id="a" href="a%20b.xhtml"/><opf:item id="b" href="./x/../b.xhtml"/>',
        spine: '<opf:itemref idref="missing"/><opf:itemref idref="a"/><opf:itemref idref="b"/>',
        files: { 'a b.xhtml': page('<p>First</p>'), 'b.xhtml': page('<p>Second</p>') },
      }),
    );
    expect(chapters).toMatchObject([
      [{ text: 'First', locationCfi: 'epubcfi(/6/4!/4/2/1:0)' }],
      [{ text: 'Second', locationCfi: 'epubcfi(/6/6!/4/2/1:0)' }],
    ]);
  });

  it('are still found if one of them is missing or broken', () => {
    const chapters = indexBook(
      createBook({
        manifest: '<item id="a" href="a.xhtml"/><item id="b" href="b.xhtml"/>',
        spine: '<itemref idref="a"/><itemref idref="b"/>',
        files: { 'b.xhtml': page('<p>Second</p>') },
      }),
    );
    expect(chapters).toMatchObject([[], [{ text: 'Second' }]]);
  });

  it('have the titles from the table of contents', () => {
    const { bytes } = createSyntheticEpub({ chapters: 4, paragraphsPerChapter: 22 });
    const [first, , , fourth] = indexBook(bytes);
    const titleOf = (marker: string) =>
      first?.find(({ text }) => text.startsWith(marker))?.chapterTitle;
    expect(titleOf('[1.1]')).toBe('Chapter 1');
    expect(titleOf('[1.19]')).toBe('Chapter 1');
    expect(titleOf('[1.20]')).toBe('The Letter');
    expect(fourth?.[0]?.chapterTitle).toBe('Chapter 4');
    const old = createSyntheticEpub({ version: 2, chapters: 2, paragraphsPerChapter: 1 });
    expect(indexBook(old.bytes)[1]?.[0]?.chapterTitle).toBe('Chapter 2');
  });

  it('keep the last title if they have none, and show it without readings', () => {
    const chapters = indexBook(
      createBook({
        manifest:
          '<item id="nav" properties="nav" href="nav.xhtml"/><item id="a" href="a.xhtml"/><item id="b" href="b.xhtml"/><item id="c" href="c.xhtml"/>',
        spine: '<itemref idref="a"/><itemref idref="b"/><itemref idref="c"/>',
        files: {
          'nav.xhtml': page(
            '<nav epub:type="toc"><ol><li><a href="b.xhtml"><ruby>旅<rt>たび</rt></ruby>の始まり</a></li></ol></nav>',
          ),
          'a.xhtml': page('<p>A</p>'),
          'b.xhtml': page('<p>B</p>'),
          'c.xhtml': page('<p>C</p>'),
        },
      }),
    );
    expect(chapters.map(([paragraph]) => paragraph?.chapterTitle)).toEqual([
      '',
      '旅の始まり',
      '旅の始まり',
    ]);
  });

  it('do not give away what later chapters are called', () => {
    const contents = page(
      '<h1>Contents</h1><p><a href="b.xhtml">The Death of Al</a> 12</p><p>A story that <a href="b.xhtml">begins</a> on this very page.</p>',
    );
    const parts = {
      manifest: '<item id="a" href="a.xhtml"/><item id="b" href="b.xhtml"/>',
      spine: '<itemref idref="a"/><itemref idref="b"/>',
      files: { 'a.xhtml': contents, 'b.xhtml': page('<p>See <a href="a.xhtml">there</a></p>') },
    };
    const guide = '<guide><reference type="toc" href="a.xhtml#top"/></guide>';
    const textsOf = (bytes: Uint8Array) =>
      indexBook(bytes).map((chapter) => chapter.map(({ text }) => text));
    expect(textsOf(createBook({ ...parts, guide }))).toEqual([
      ['Contents', 'A story that begins on this very page.'],
      ['See there'],
    ]);
    // Nothing else may disappear only because it contains links.
    expect(textsOf(createBook(parts))[0]).toHaveLength(3);
  });

  it('are refused if the file is no EPUB', () => {
    expect(() => indexBook(new Uint8Array(40))).toThrow('no EPUB');
    expect(() => indexBook(createZip([{ name: 'a.txt', data: 'a' }]))).toThrow('no EPUB');
  });
});
