import { clipSentence, extractEnclosingSentence, type SentenceContext } from './japanese-text';

const JAPANESE_SCRIPT = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;

/** Whether a text contains kana or kanji. The latter may also be Chinese. */
export const hasJapaneseScript = (text: string): boolean => JAPANESE_SCRIPT.test(text);

const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
/** The rules for sentences do not know abbreviations. A single letter is one, too, except for `I`. */
const ABBREVIATION =
  /(?:^|\s)(?:Mr|Mrs|Ms|Dr|St|Prof|Jr|Sr|Nr|Hr|Fr|vs|(?:[a-z]\. ?)?[A-HJ-Za-z])\.\s*$/;

/** The sentence around a piece of a paragraph, in any language. */
export function sentenceAround(paragraph: string, start: number, end: number): SentenceContext {
  if (hasJapaneseScript(paragraph)) return extractEnclosingSentence(paragraph, start, end);

  let from = 0;
  let to = paragraph.length;
  for (const { segment, index } of segmenter.segment(paragraph)) {
    const next = index + segment.length;
    if (next === paragraph.length || ABBREVIATION.test(paragraph.slice(from, next))) continue;
    if (next <= start) from = next;
    else if (next >= end) {
      to = next;
      break;
    }
  }
  // Spaces around a sentence belong to nothing, unless they are selected.
  while (from < start && /\s/.test(paragraph.charAt(from))) from += 1;
  while (to > end && /\s/.test(paragraph.charAt(to - 1))) to -= 1;
  return clipSentence(paragraph, { start: from, end: to }, { start, end });
}
