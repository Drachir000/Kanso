import { ChapterTextBuilder, findOrigin, type ChapterText } from '@/core/chapter-text';
import type { Passage } from '@/core/navigation-history';

const ELEMENT = 1;
const TEXT = 3;
const CDATA = 4;

/** Taking a long chapter apart costs a few milliseconds, which is too much for every page turn. */
const known = new WeakMap<Document, ChapterText<Text>>();

/** The text of a chapter on the page. Has to give the same result as the indexer does. */
export function readChapterText(doc: Document): ChapterText<Text> {
  let text = known.get(doc);
  if (!text) {
    const builder = new ChapterTextBuilder<Text>();
    addNode(builder, doc.documentElement);
    text = builder.finish();
    known.set(doc, text);
  }
  return text;
}

function addNode(builder: ChapterTextBuilder<Text>, node: Node): void {
  if (node.nodeType === TEXT || node.nodeType === CDATA) {
    builder.addText((node as Text).data, node as Text);
  } else if (node.nodeType === ELEMENT) {
    const name = (node as Element).localName.toLowerCase();
    builder.openElement(name);
    for (const child of node.childNodes) addNode(builder, child);
    builder.closeElement(name);
  }
}

/** Position of the first character at or after the start of a range, not counting spaces. */
export function charOffsetOf(range: Range): number {
  const { startContainer, startOffset } = range;
  const doc = startContainer.ownerDocument ?? (startContainer as Document);
  const { runs } = readChapterText(doc);
  const start = range.cloneRange();
  start.collapse(true);

  let low = 0;
  let high = runs.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const run = runs[middle];
    const isBehind = run && start.comparePoint(run.source, run.position + run.length) > 0;
    if (isBehind) high = middle;
    else low = middle + 1;
  }
  const run = runs[low];
  if (!run) {
    const last = runs.at(-1);
    return last ? last.charOffset + last.length : 0;
  }
  const within = run.source === startContainer ? Math.max(startOffset - run.position, 0) : 0;
  // Selected words often come with the space before them.
  const text = run.source.data.slice(run.position + within, run.position + run.length);
  return run.charOffset + within + (text.length - text.trimStart().length);
}

/** Where a passage is in its chapter. Null if the chapter has no text. */
export function findPassage(
  doc: Document,
  { charOffset, length }: Pick<Passage, 'charOffset' | 'length'>,
): Range | null {
  const { runs } = readChapterText(doc);
  const start = findOrigin(runs, charOffset);
  const end = findOrigin(runs, charOffset + Math.max(length, 1) - 1);
  if (!start || !end) return null;
  const range = doc.createRange();
  range.setStart(start.source, start.position);
  range.setEnd(end.source, end.position + 1);
  return range;
}
