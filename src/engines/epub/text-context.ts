import {
  characterAt,
  findKanjiBefore,
  isKanjiChar,
  type SentenceContext,
} from '@/core/japanese-text';
import { findOrigin } from '@/core/chapter-text';
import { sentenceAround } from '@/core/sentence';
import { charOffsetOf, readChapterText } from './chapter-offsets';
import { wordOfReading } from './text-range';

/** A piece of text with its sentence. Neither contains the readings above kanji. */
export interface TextContext extends SentenceContext {
  chapterIndex: number;
  /** Where the sentence starts, in characters from the start of the chapter. */
  sentenceOffset: number;
}

/** What the reader may have meant with a tap. */
export interface TappedWord {
  /** Its target is a single character. */
  context: TextContext;
  /** False for a hiragana behind a kanji. Only the whole sentence tells if it belongs to it. */
  isKanji: boolean;
  /** The publisher already says how it is read, even if the reader has chosen to hide that. */
  isAnnotated: boolean;
}

interface TextCharacter {
  node: Text;
  offset: number;
  char: string;
}

/** Fingers are not that precise. Less than the distance between two lines. */
const NEARBY = [
  [0, -8],
  [0, 8],
  [-8, 0],
  [8, 0],
] as const;

/** The sentence around a selection. Null if that is in more than one paragraph. */
export function readContext(range: Range, chapterIndex: number): TextContext | null {
  const { endContainer, endOffset } = range;
  const doc = endContainer.ownerDocument;
  if (!doc || endContainer.nodeType !== Node.TEXT_NODE || endOffset === 0) return null;
  const last = doc.createRange();
  last.setStart(endContainer, endOffset - 1);
  return contextAt(doc, chapterIndex, charOffsetOf(range), charOffsetOf(last) + 1);
}

function contextAt(
  doc: Document,
  chapterIndex: number,
  start: number,
  end: number,
): TextContext | null {
  const paragraph = readChapterText(doc).paragraphs.findLast(
    ({ charOffset }) => charOffset <= start,
  );
  if (!paragraph || end - paragraph.charOffset > paragraph.text.length) return null;
  const from = start - paragraph.charOffset;
  const context = sentenceAround(paragraph.text, from, end - paragraph.charOffset);
  return { ...context, chapterIndex, sentenceOffset: start - context.offsetInSentence };
}

/**
 * The words with kanji at a point of a chapter, the most likely one first. If the first one is not
 * even a kanji, there may be another one close by.
 */
export function findTappedWords(
  doc: Document,
  chapterIndex: number,
  x: number,
  y: number,
): TappedWord[] {
  const wordAt = (atX: number, atY: number) => {
    const character = characterAtPoint(doc, atX, atY);
    return character && describe(doc, chapterIndex, character);
  };
  const tapped = wordAt(x, y);
  if (tapped?.isKanji) return [tapped];
  const words = tapped ? [tapped] : [];
  for (const [right, down] of NEARBY) {
    const word = wordAt(x + right, y + down);
    if (word?.isKanji) return [...words, word];
  }
  return words;
}

/** Null if it is neither a kanji nor a hiragana behind one. */
function describe(
  doc: Document,
  chapterIndex: number,
  { node, offset, char }: TextCharacter,
): TappedWord | null {
  if (char.trim() === '') return null;
  const range = doc.createRange();
  range.setStart(node, offset);
  range.setEnd(node, offset + char.length);
  // Tapping a reading means the word below it.
  const start = charOffsetOf(wordOfReading(range) ?? range);

  const context = contextAt(doc, chapterIndex, start, start + 1);
  if (!context) return null;
  const { sentence, offsetInSentence, sentenceOffset } = context;
  const target = characterAt(sentence, offsetInSentence)?.char ?? '';
  const isKanji = isKanjiChar(target);
  const kanji = isKanji ? offsetInSentence : findKanjiBefore(sentence, offsetInSentence);
  if (kanji === null) return null;
  const origin = findOrigin(readChapterText(doc).runs, sentenceOffset + kanji);
  return {
    context: { ...context, endInSentence: offsetInSentence + target.length },
    isKanji,
    isAnnotated: origin !== null && hasReading(origin.source),
  };
}

/** Publishers also put dots above words to stress them. Those are no letters. */
const hasReading = (node: Text): boolean =>
  [...(node.parentElement?.closest('ruby')?.querySelectorAll('rt') ?? [])].some(({ textContent }) =>
    /\p{L}/u.test(textContent),
  );

/** The character that is really at this point. Browsers look for the closest one instead. */
function characterAtPoint(doc: Document, x: number, y: number): TextCharacter | null {
  const caret = caretAt(doc, x, y);
  if (caret?.node.nodeType !== Node.TEXT_NODE) return null;
  const node = caret.node as Text;
  const range = doc.createRange();
  // The caret may be on either side of it.
  for (const offset of [caret.offset, caret.offset - 1]) {
    const found = characterAt(node.data, offset);
    if (!found) continue;
    range.setStart(node, found.start);
    range.setEnd(node, found.start + found.char.length);
    const isHit = [...range.getClientRects()].some(
      ({ left, top, right, bottom }) => x >= left && x <= right && y >= top && y <= bottom,
    );
    if (isHit) return { node, offset: found.start, char: found.char };
  }
  return null;
}

/** Older versions of Android's WebView only know the second way. */
function caretAt(doc: Document, x: number, y: number): { node: Node; offset: number } | null {
  const { caretPositionFromPoint } = doc as Partial<Document>;
  if (caretPositionFromPoint) {
    const position = caretPositionFromPoint.call(doc, x, y);
    return position && { node: position.offsetNode, offset: position.offset };
  }
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  const range = doc.caretRangeFromPoint(x, y);
  return range && { node: range.startContainer, offset: range.startOffset };
}
