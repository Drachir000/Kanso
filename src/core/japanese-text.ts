/**
 * Readings of Japanese words. The analyzer splits a sentence into tokens; everything here is about
 * giving it the right sentence, and finding the word that the reader meant in its answer.
 */

import { mainLanguage } from './library-filter';

/** A piece of a sentence, as the analyzer sees it. Verbs are split from most of their endings. */
export interface JapaneseToken {
  surface: string;
  /** In katakana. Null if the word is not in the dictionary. */
  reading: string | null;
  /** The form in a dictionary, such as `食べる` for `食べ`. */
  basicForm: string;
  /** Part of speech, in Japanese: `名詞`, `動詞`, … */
  pos: string;
  /** Its first subdivision, such as `接尾`. `*` if there is none. */
  posDetail: string;
  /** Where it starts in the sentence. */
  wordPosition: number;
}

/** A word together with what is needed to read it correctly. */
export interface SentenceContext {
  sentence: string;
  offsetInSentence: number;
  endInSentence: number;
}

/** What the analyzer says about a piece of a sentence. */
export interface WordAnalysis {
  /** Whole tokens, so it may be longer than what was asked for: `行く` for `行`. */
  surface: string;
  /** Null if it contains kanji that the dictionary does not know. */
  readingHiragana: string | null;
  /** For looking the word up: `食べる` for `食べられなかった`. */
  baseForm: string;
  /** Part of speech of the first token. */
  pos: string;
  startInSentence: number;
  endInSentence: number;
  tokens: JapaneseToken[];
}

export type KanjiHint = Omit<WordAnalysis, 'readingHiragana' | 'tokens'> & {
  readingHiragana: string;
};

/** A part of a word that is written in kanji, or in kana with `reading: null`. */
export interface ReadingPart {
  text: string;
  reading: string | null;
}

/** Languages as in ISO 639, which books may name in several ways. */
const JAPANESE = ['ja', 'jpn'];
const CHINESE = ['zh', 'zho', 'chi', 'cmn', 'yue'];
const UNKNOWN = ['', 'und', 'unknown'];

/** Whether kanji in a book have Japanese readings, as far as anybody can tell. */
export const canBeJapanese = (language: string): boolean =>
  !CHINESE.includes(mainLanguage(language));

/** Vertical text is Japanese, unless the book says that it is Chinese. */
export function isLikelyJapanese(language: string, isVertical: boolean): boolean {
  const main = mainLanguage(language);
  return JAPANESE.includes(main) || UNKNOWN.includes(main) || (isVertical && canBeJapanese(main));
}

/** Common ideographs with all extensions, their compatibility forms, and the repetition mark. */
const KANJI = '\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff々\\u{20000}-\\u{323af}';
const IS_KANJI = new RegExp(`^[${KANJI}]$`, 'u');
const HAS_KANJI = new RegExp(`[${KANJI}]`, 'u');
const KANJI_OR_NOT = new RegExp(`[${KANJI}]+|[^${KANJI}]+`, 'gu');
const IS_HIRAGANA = /^[\u3041-\u309f]$/;

const KATAKANA = /[\u30a1-\u30f6]/g;
const KATAKANA_SHIFT = 0x60;

/** Leaves everything else as it is, also the mark for long vowels: `ビール` becomes `びーる`. */
export const katakanaToHiragana = (text: string): string =>
  text.replace(KATAKANA, (char) => String.fromCharCode(char.charCodeAt(0) - KATAKANA_SHIFT));

/** Expects one character, which may be a surrogate pair. */
export const isKanjiChar = (ch: string): boolean => IS_KANJI.test(ch);

export const containsKanji = (text: string): boolean => HAS_KANJI.test(text);

const isLowSurrogate = (char: string | undefined) => /^[\udc00-\udfff]$/.test(char ?? '');

/** The complete character at a position, also if that is in the middle of a surrogate pair. */
export function characterAt(text: string, offset: number): { char: string; start: number } | null {
  if (offset < 0 || offset >= text.length) return null;
  const start = offset > 0 && isLowSurrogate(text[offset]) ? offset - 1 : offset;
  return { char: String.fromCodePoint(text.codePointAt(start) ?? 0), start };
}

/**
 * The kanji that a hiragana may belong to, with nothing but hiragana in between: the `行` of `行く`
 * for `く`. Only the analyzer can tell whether it really is the ending of that word. Null if there
 * is none.
 */
export function findKanjiBefore(text: string, offset: number): number | null {
  let at = offset;
  while (IS_HIRAGANA.test(text[at] ?? '')) at -= 1;
  const found = at === offset ? null : characterAt(text, at);
  return found && isKanjiChar(found.char) ? found.start : null;
}

/** Longer sentences take longer, and what is far away says nothing about a word. */
const MAX_SENTENCE_LENGTH = 200;
const SENTENCE_ENDS = '。！？!?';
const OPENING = '「『';
const CLOSING = '」』';

/**
 * The sentence around a piece of a paragraph. Inside of a quote it stays within the quote, and a
 * quote inside of the sentence does not end it: `彼は「行く。」と言った。` is one sentence for `彼`.
 */
export function extractEnclosingSentence(
  paragraphText: string,
  targetStart: number,
  targetEnd: number,
): SentenceContext {
  const targetFrom = Math.max(0, Math.min(targetStart, paragraphText.length));
  const targetTo = Math.max(targetFrom, Math.min(targetEnd, paragraphText.length));
  return clipSentence(
    paragraphText,
    {
      start: findSentenceStart(paragraphText, targetFrom),
      end: findSentenceEnd(paragraphText, targetTo),
    },
    { start: targetFrom, end: targetTo },
  );
}

/** A sentence as the context of a part of it. If it is very long, only what is close to that. */
export function clipSentence(
  text: string,
  sentence: { start: number; end: number },
  target: { start: number; end: number },
): SentenceContext {
  let { start, end } = sentence;
  if (end - start > MAX_SENTENCE_LENGTH) {
    const room = Math.max(MAX_SENTENCE_LENGTH - (target.end - target.start), 0);
    start = Math.max(start, target.start - Math.floor(room / 2));
    end = Math.max(target.end, Math.min(end, start + MAX_SENTENCE_LENGTH));
    // Neither side may be cut in the middle of a character.
    if (isLowSurrogate(text[start]) && start < target.start) start += 1;
    if (isLowSurrogate(text[end]) && end > target.end) end -= 1;
  }
  return {
    sentence: text.slice(start, end),
    offsetInSentence: target.start - start,
    endInSentence: target.end - start,
  };
}

function findSentenceStart(text: string, from: number): number {
  let depth = 0;
  let start = from;
  for (; start > 0; start -= 1) {
    const before = text.charAt(start - 1);
    if (before === '\n') break;
    if (CLOSING.includes(before)) depth += 1;
    else if (OPENING.includes(before)) {
      if (depth === 0) break;
      depth -= 1;
    } else if (depth === 0 && SENTENCE_ENDS.includes(before)) break;
  }
  while (start < from && /\s/.test(text.charAt(start))) start += 1;
  return start;
}

function findSentenceEnd(text: string, from: number): number {
  let depth = 0;
  let end = from;
  for (; end < text.length; end += 1) {
    const next = text.charAt(end);
    if (next === '\n') break;
    if (OPENING.includes(next)) depth += 1;
    else if (CLOSING.includes(next)) {
      if (depth === 0) break;
      depth -= 1;
    } else if (depth === 0 && SENTENCE_ENDS.includes(next)) {
      while (end < text.length && SENTENCE_ENDS.includes(text.charAt(end))) end += 1;
      break;
    }
  }
  return end;
}

const endOf = ({ wordPosition, surface }: JapaneseToken) => wordPosition + surface.length;

/** Counting people starts irregularly. The analyzer reads the number and the counter one by one. */
const PEOPLE: Readonly<Record<string, string>> = { 一: 'ヒトリ', 二: 'フタリ' };

/** Joins `一` and `人`, but not in `十一人`, which is regular. */
function joinPeople(tokens: readonly JapaneseToken[]): JapaneseToken[] {
  const joined: JapaneseToken[] = [];
  let previous: JapaneseToken | undefined;
  for (const token of tokens) {
    const reading = previous && token.surface === '人' ? PEOPLE[previous.surface] : undefined;
    const isCounted = previous?.posDetail === '数' && joined.at(-2)?.posDetail !== '数';
    if (previous && reading !== undefined && isCounted) {
      const surface = previous.surface + token.surface;
      joined[joined.length - 1] = { ...previous, surface, basicForm: surface, reading };
    } else {
      joined.push(token);
    }
    previous = token;
  }
  return joined;
}

/** Whether a token only bends the word before it, and is not in a dictionary together with it. */
function isInflection(token: JapaneseToken, before: JapaneseToken): boolean {
  const { pos, posDetail, basicForm } = token;
  if (pos === '助動詞') return true;
  if (pos === '助詞') return posDetail === '接続助詞';
  if (pos !== '動詞') return false;
  // `勉強` is in the dictionary, `勉強する` usually is not.
  return posDetail !== '自立' || (basicForm === 'する' && before.posDetail === 'サ変接続');
}

/** The form of a dictionary for one or more tokens. */
function baseFormOf(tokens: readonly JapaneseToken[]): string {
  let count = tokens.length;
  for (; count > 1; count -= 1) {
    const [before, last] = tokens.slice(count - 2, count);
    if (!before || !last || !isInflection(last, before)) break;
  }
  const word = tokens.slice(0, count);
  const last = word.pop();
  return word.map(({ surface }) => surface).join('') + (last?.basicForm ?? '');
}

/** In hiragana. What has no kanji already says how it is read, such as a name in katakana. */
function readingOf(tokens: readonly JapaneseToken[]): string | null {
  let reading = '';
  for (const token of tokens) {
    if (token.reading === null && containsKanji(token.surface)) return null;
    reading += token.reading ?? token.surface;
  }
  return katakanaToHiragana(reading);
}

/**
 * The tokens that a piece of a sentence touches, as one word. A part of a token cannot be read on
 * its own. Null if there is nothing.
 */
export function analyzeTokensAt(
  tokens: readonly JapaneseToken[],
  offsetInSentence: number,
  endInSentence: number,
): WordAnalysis | null {
  const end = Math.max(endInSentence, offsetInSentence + 1);
  const found = joinPeople(tokens).filter(
    (token) => token.wordPosition < end && endOf(token) > offsetInSentence,
  );
  const [first] = found;
  const last = found.at(-1);
  if (!first || !last) return null;
  return {
    surface: found.map(({ surface }) => surface).join(''),
    readingHiragana: readingOf(found),
    baseForm: baseFormOf(found),
    pos: first.pos,
    startInSentence: first.wordPosition,
    endInSentence: endOf(last),
    tokens: found,
  };
}

/**
 * How a piece of a sentence is read in this sentence. Null if there is nothing to help with: it
 * contains no kanji, or some that the dictionary does not know.
 */
export function resolveHintFromTokens(
  tokens: readonly JapaneseToken[],
  offsetInSentence: number,
  endInSentence: number,
): KanjiHint | null {
  const word = analyzeTokensAt(tokens, offsetInSentence, endInSentence);
  if (!word || word.readingHiragana === null || !containsKanji(word.surface)) return null;
  const { surface, readingHiragana, baseForm, pos, startInSentence } = word;
  return {
    surface,
    readingHiragana,
    baseForm,
    pos,
    startInSentence,
    endInSentence: word.endInSentence,
  };
}

const escapeRegExp = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');

/**
 * Assigns a reading to the kanji of a word: `取り出し` and `とりだし` become 取=と, り, 出=だ, し. If
 * they do not fit together, such as in `一ヶ月`, the reading belongs to the word as a whole.
 */
export function splitReading(surface: string, readingHiragana: string): ReadingPart[] {
  const texts = surface.match(KANJI_OR_NOT) ?? [];
  const pattern = texts
    .map((text) => (containsKanji(text) ? '(.+?)' : escapeRegExp(katakanaToHiragana(text))))
    .join('');
  const readings = new RegExp(`^${pattern}$`, 'u').exec(readingHiragana)?.slice(1);
  if (!readings) return [{ text: surface, reading: readingHiragana }];
  return texts.map((text) => ({
    text,
    reading: containsKanji(text) ? (readings.shift() ?? null) : null,
  }));
}
