import { normalizeText } from './chapter-text';

/** The full-text index only knows pieces of three characters, so it cannot find anything shorter. */
export const MIN_INDEXED_LENGTH = 3;

const MAX_CONTEXT_LENGTH = 700;
const SNIPPET_LENGTH_BEFORE = 40;
const SNIPPET_LENGTH_AFTER = 90;

/**
 * Letters and digits of scripts that put spaces between words. Korean does, but also adds endings
 * to names, so a name of two letters is rarely a word of its own.
 */
const SPACED_LETTER =
  /^(?!\p{scx=Han}|\p{scx=Hiragana}|\p{scx=Katakana}|\p{scx=Hangul}|\p{scx=Thai}|\p{scx=Lao}|\p{scx=Khmer}|\p{scx=Myanmar})[\p{L}\p{M}\p{N}]$/u;
const JAPANESE = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]/u;

/** Keyboards type the first one, most books print the second. */
const APOSTROPHES = /['’]/g;

export interface TextMatch {
  /** Position in the text that was searched. */
  start: number;
  length: number;
}

/** A piece of text around a match, ready to be shown with the match in bold. */
export interface Excerpt {
  before: string;
  match: string;
  after: string;
}

/** Treats what somebody typed or selected like the text of a book. Empty if nothing is left. */
export const normalizeQuery = (query: string): string => normalizeText(query);

/** Longer than any name. Nobody looks up a whole sentence. */
const MAX_SELECTED_TERM = 60;

/**
 * What to look up for selected text, and where it starts within the selection. Quotation marks and
 * commas are easily selected by accident. Null if the text is too long, or no term at all.
 */
export function termFromSelection(selected: string): { term: string; offset: number } | null {
  if (selected.trim().includes('\n')) return null;
  const text = normalizeText(selected);
  const [term] = /[\p{L}\p{N}](?:.*[\p{L}\p{M}\p{N}])?/u.exec(text) ?? [];
  if (term === undefined || countCharacters(term) > MAX_SELECTED_TERM) return null;
  return { term, offset: text.indexOf(term) };
}

/** Characters as people count them. `length` counts rare kanji twice. */
export const countCharacters = (text: string): number => Array.from(text).length;

export const isTooShortForIndex = (query: string): boolean =>
  countCharacters(query) < MIN_INDEXED_LENGTH;

const withApostrophe = (query: string, apostrophe: string) =>
  query.replace(APOSTROPHES, apostrophe);

/** All ways to write a term that count as the same. */
const spellings = (query: string): string[] => [
  ...new Set([withApostrophe(query, "'"), withApostrophe(query, '’')]),
];

/** For FTS5 `MATCH`. In double quotes, words like `AND` and characters like `*` mean nothing. */
export const toFtsQuery = (query: string): string =>
  spellings(query)
    .map((spelling) => `"${spelling.replaceAll('"', '""')}"`)
    .join(' OR ');

/**
 * For terms that the index cannot find. SQLite ignores case only for the letters A to Z, so all
 * others have to be searched in every form. Those are at most eight, since the terms are short.
 */
export const toPlainTerms = (query: string): string[] => [
  ...new Set(
    spellings(query).flatMap((term) =>
      Array.from(term).reduce<string[]>(
        (starts, char) =>
          (char <= '\u007f' ? [char] : [char.toLowerCase(), char.toUpperCase()]).flatMap((form) =>
            starts.map((start) => start + form),
          ),
        [''],
      ),
    ),
  ),
];

const escapeRegExp = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');

function toPattern(query: string): RegExp {
  const pattern = query.split(APOSTROPHES).map(escapeRegExp).join("['’]");
  return new RegExp(pattern, 'giu');
}

const isSpacedLetter = (char: string | undefined) => char !== undefined && SPACED_LETTER.test(char);

/** Whether two characters next to each other belong to the same word. */
const isInsideWord = (before: string | undefined, after: string | undefined) =>
  isSpacedLetter(before) && isSpacedLetter(after);

const lastCharacter = (text: string) => Array.from(text.slice(-2)).at(-1);
const firstCharacter = (text: string) => Array.from(text.slice(0, 2))[0];

/**
 * All places where a normalized term occurs, whatever its case.
 *
 * With `asName`, a match has to begin where a word begins, and short terms have to be complete
 * words. So "Al" finds "Al's" but neither "also" nor "half". Japanese has no spaces that could
 * tell where a word begins, so there every match counts.
 */
export function findMatches(
  text: string,
  query: string,
  { asName = false }: { asName?: boolean } = {},
): TextMatch[] {
  if (query === '') return [];
  const matches = Array.from(text.matchAll(toPattern(query)), ({ 0: match, index }) => ({
    start: index,
    length: match.length,
  }));
  if (!asName) return matches;
  const isShort = isTooShortForIndex(query);
  return matches.filter(({ start, length }) => {
    const match = text.slice(start, start + length);
    const before = lastCharacter(text.slice(Math.max(start - 2, 0), start));
    if (isInsideWord(before, firstCharacter(match))) return false;
    const after = firstCharacter(text.slice(start + length, start + length + 2));
    return !isShort || !isInsideWord(lastCharacter(match), after);
  });
}

interface Sentence {
  start: number;
  end: number;
}

const CLOSING = '"\'”’»)\\]」』）】〉》';
/** Punctuation that may end a sentence, with everything that closes together with it. */
const SENTENCE_END = new RegExp(`[.!?…]+[${CLOSING}]*|[。！？]+[${CLOSING}]*|[」』]+`, 'g');
const ABBREVIATION =
  /(?:^|[\s("“‘])(?:Mr|Mrs|Ms|Dr|Prof|St|Sr|Jr|Lt|Col|Gen|Sgt|Capt|vs|etc|No|Vol|Ch|\p{Lu})\.$/u;

/** Where the sentences of a paragraph are, without gaps. Spaces belong to the one before them. */
export function splitSentences(text: string): Sentence[] {
  const sentences: Sentence[] = [];
  let start = 0;
  for (const { 0: mark, index } of text.matchAll(SENTENCE_END)) {
    const markEnd = index + mark.length;
    const rest = text.slice(markEnd);
    if (rest.trim() === '') break;
    if (!endsSentence(text.slice(Math.max(index - 8, start), markEnd), mark, rest)) continue;
    const end = markEnd + (rest.length - rest.trimStart().length);
    sentences.push({ start, end });
    start = end;
  }
  if (start < text.length) sentences.push({ start, end: text.length });
  return sentences;
}

function endsSentence(textBefore: string, mark: string, rest: string): boolean {
  const next = firstCharacter(rest.trimStart()) ?? '';
  if (/[。！？」』]/.test(mark)) {
    // 「…」と言った goes on after the quote.
    const isQuote = /[」』]$/.test(mark);
    return !isQuote || /[\s「『（]/u.test(firstCharacter(rest) ?? '');
  }
  // Not in "3.5". Japanese has no spaces, but uses dots only for pauses.
  if (!/^\s/.test(rest) && !(/[!?]/.test(mark) && JAPANESE.test(next))) return false;
  // Not in "Wait!" he said.
  return !/\p{Ll}/u.test(next) && !ABBREVIATION.test(textBefore);
}

/** Cuts a paragraph after the sentence that contains `position`. */
export function cutAfterSentence(text: string, position: number): string {
  if (position < 0) return '';
  const sentence = splitSentences(text).find(({ end }) => position < end);
  return sentence ? text.slice(0, sentence.end).trimEnd() : text;
}

/**
 * The sentence with the match, the one before and the one after it. At the start or end of the
 * text, two from the other side make up for the missing one. Paragraphs are separated by line
 * breaks.
 */
export function extractContext(
  paragraphs: readonly string[],
  paragraphIndex: number,
  match: TextMatch,
): Excerpt {
  const sentences = paragraphs.flatMap((text, paragraph) =>
    splitSentences(text).map((sentence) => ({ ...sentence, paragraph })),
  );
  const matchEnd = match.start + match.length;
  const isMatched = ({ paragraph, start, end }: (typeof sentences)[number]) =>
    paragraph === paragraphIndex && start < matchEnd && end > match.start;
  let first = sentences.findIndex(isMatched);
  let last = sentences.findLastIndex(isMatched);
  const text = paragraphs[paragraphIndex] ?? '';
  if (first < 0) return cutOut(text, match, 0, text.length);

  const lengthOf = (index: number) => {
    const { start, end } = sentences[index] ?? { start: 0, end: 0 };
    return end - start;
  };
  let length = 0;
  for (let index = first; index <= last; index += 1) length += lengthOf(index);
  // Nobody wants to read a page without a full stop.
  if (length > MAX_CONTEXT_LENGTH) return extractSnippet(text, match);
  const addBefore = () => {
    if (first === 0 || length + lengthOf(first - 1) > MAX_CONTEXT_LENGTH) return false;
    first -= 1;
    length += lengthOf(first);
    return true;
  };
  const addAfter = () => {
    const next = last + 1;
    if (next >= sentences.length || length + lengthOf(next) > MAX_CONTEXT_LENGTH) return false;
    last = next;
    length += lengthOf(last);
    return true;
  };
  const hasBefore = addBefore();
  const hasAfter = addAfter();
  if (!hasBefore) addAfter();
  if (!hasAfter) addBefore();

  /** Everything between two places, which may be in different paragraphs. */
  const join = (from: { paragraph: number; start: number }, to: typeof from) => {
    const pieces: string[] = [];
    for (let index = from.paragraph; index <= to.paragraph; index += 1) {
      const paragraph = paragraphs[index] ?? '';
      const start = index === from.paragraph ? from.start : 0;
      const end = index === to.paragraph ? to.start : paragraph.length;
      pieces.push(paragraph.slice(start, end));
    }
    return pieces.join('\n');
  };
  const from = sentences[first];
  const to = sentences[last];
  if (!from || !to) return cutOut(text, match, 0, text.length);
  return {
    before: join(from, { paragraph: paragraphIndex, start: match.start }).trimStart(),
    match: text.slice(match.start, matchEnd),
    after: join(
      { paragraph: paragraphIndex, start: matchEnd },
      { paragraph: to.paragraph, start: to.end },
    ).trimEnd(),
  };
}

const cutOut = (text: string, { start, length }: TextMatch, from: number, to: number): Excerpt => ({
  before: text.slice(from, start),
  match: text.slice(start, start + length),
  after: text.slice(start + length, to),
});

/** Only the sentence with the match, as a first draft of what to remember about it. */
export function matchedSentence({ before, match, after }: Excerpt): string {
  const lineStart = before.lastIndexOf('\n') + 1;
  const [restOfLine = ''] = after.split('\n');
  const line = before.slice(lineStart) + match + restOfLine;
  const position = before.length - lineStart;
  const sentence = splitSentences(line).find(({ end }) => position < end);
  return sentence ? line.slice(sentence.start, sentence.end).trim() : line;
}

/** A short piece of one paragraph around a match, for a list. */
export function extractSnippet(text: string, match: TextMatch): Excerpt {
  const matchEnd = match.start + match.length;
  const from = wordEdge(text, match.start - SNIPPET_LENGTH_BEFORE, 1, match.start);
  const to = wordEdge(text, matchEnd + SNIPPET_LENGTH_AFTER, -1, matchEnd);
  const { before, match: found, after } = cutOut(text, match, from, to);
  return {
    before: from > 0 ? `…${before.trimStart()}` : before,
    match: found,
    after: to < text.length ? `${after.trimEnd()}…` : after,
  };
}

/** Moves a cut towards the match until it splits neither a word nor a character. */
function wordEdge(text: string, wanted: number, step: 1 | -1, limit: number): number {
  if (wanted <= 0) return 0;
  if (wanted >= text.length) return text.length;
  const isPast = (at: number) => (step === 1 ? at >= limit : at <= limit);
  for (let at = wanted; !isPast(at); at += step) {
    const before = lastCharacter(text.slice(Math.max(at - 2, 0), at));
    const after = firstCharacter(text.slice(at, at + 2));
    const splitsPair =
      /[\udc00-\udfff]/.test(text[at] ?? '') && /[\ud800-\udbff]/.test(text[at - 1] ?? '');
    if (!splitsPair && !isInsideWord(before, after)) return at;
  }
  return limit;
}
