import { ChapterTextBuilder, type Paragraph, type TextRun } from '@/core/chapter-text';
import type { EpubChapter } from '@/core/epub-package';
import { readAttributes, readMarkup } from '@/core/markup-tokens';
import type { IndexedParagraph } from '@/workers/indexer-messages';

/** HTML does not close these. */
const EMPTY = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/;

/** An element that is not closed yet. */
interface OpenElement {
  name: string;
  /** Leads to it from the root element, such as `/4/2`. */
  path: string;
  /** Child elements so far. */
  children: number;
  /** Characters since the last child element. */
  textLength: number;
  isLink: boolean;
}

/** Where a piece of text is. */
interface TextSource {
  path: string;
  offset: number;
  chapterTitle: string;
  isLink: boolean;
}

/** The paragraphs of a chapter, with what the search has to know about each of them. */
export function readChapter(markup: string, chapter: EpubChapter): IndexedParagraph[] {
  const builder = new ChapterTextBuilder<TextSource>();
  const open: OpenElement[] = [];
  let chapterTitle = chapter.title;

  for (const token of readMarkup(markup)) {
    const parent = open.at(-1);
    if (token.type === 'text') {
      if (!parent) continue;
      const { path, children, textLength, isLink } = parent;
      const source = {
        path: `${path}/${children * 2 + 1}`,
        offset: textLength,
        chapterTitle,
        isLink,
      };
      builder.addText(token.text, source);
      parent.textLength += token.text.length;
      continue;
    }
    const { name } = token;
    if (token.type === 'close') {
      const depth = open.findLastIndex((element) => element.name === name);
      if (depth >= 0) open.length = depth;
      builder.closeElement(name);
      continue;
    }

    const attributes =
      chapter.titlesById.size > 0 || name === 'a' ? readAttributes(token.tag) : null;
    const id = attributes?.get('id') ?? attributes?.get('name') ?? '';
    chapterTitle = chapter.titlesById.get(id) ?? chapterTitle;
    builder.openElement(name);
    let path = '';
    if (parent) {
      parent.children += 1;
      parent.textLength = 0;
      path = `${parent.path}/${parent.children * 2}`;
    }
    if (token.isEmpty) {
      builder.closeElement(name);
    } else if (!EMPTY.test(name)) {
      const isLink = parent?.isLink === true || name === 'nav' || attributes?.has('href') === true;
      open.push({ name, path, children: 0, textLength: 0, isLink });
    }
  }

  const { paragraphs, runs } = builder.finish();
  const wanted = chapter.hasContents
    ? paragraphs.filter((paragraph) => !isMostlyLinks(paragraph, runs))
    : paragraphs;
  return wanted.map(({ paragraphIndex, charOffset, text, origin: { source, position } }) => ({
    paragraphIndex,
    charOffset,
    chapterTitle: source.chapterTitle,
    locationCfi: `epubcfi(${chapter.cfiBase}!${source.path}:${source.offset + position})`,
    text,
  }));
}

/** An entry of a table of contents often has a page number next to its link. */
function isMostlyLinks(
  { charOffset, text }: Paragraph<TextSource>,
  runs: readonly TextRun<TextSource>[],
): boolean {
  const end = charOffset + text.length;
  const linked = runs
    .filter((run) => run.source.isLink && run.charOffset >= charOffset && run.charOffset < end)
    .reduce((total, run) => total + run.length, 0);
  return linked * 2 >= text.length;
}
