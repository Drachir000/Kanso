import { mainLanguage } from './library-filter';

/** Books often do not say which language they are in. */
const ENGLISH_OR_UNKNOWN = ['en', 'eng', '', 'und', 'unknown'];

/** Whether a word in a book may be English, as far as anybody can tell. */
export const canBeEnglish = (language: string): boolean =>
  ENGLISH_OR_UNKNOWN.includes(mainLanguage(language));

/** Endings of words such as "boxes" and "goes", where the "e" belongs to the ending. */
const TAKES_ES = /(?:s|x|z|ch|sh|o)es$/;
/** "class", "bus" and "basis" are no plurals. */
const IS_NO_PLURAL = /(?:ss|us|is)$/;
const HAS_VOWEL = /[aeiouy]/;
const DOUBLED = /([bdfgklmnprtvz])\1$/;
/** "hop" would give "hopping", so "hoping" comes from "hope". */
const LOST_ITS_E = /(?:^|[^aeiou])[aeiouy][^aeiouwxy]$/;

/**
 * Words that `text` may be a plural or another form of, the most likely one first. These are only
 * guesses, for a dictionary to check: "walked" gives "walk" and also "walke". Irregular forms have to
 * come from a dictionary.
 */
export function englishBaseForms(text: string): string[] {
  // Of several words, the last one changes: "ice creams".
  const [, before = '', word = ''] = /^(.*[ -])?([a-z]+)$/.exec(text.toLowerCase()) ?? [];
  const guesses = [...plurals(word), ...verbs(word)].filter(
    (guess) => guess.length >= 2 && HAS_VOWEL.test(guess),
  );
  return [...new Set(guesses)].map((guess) => before + guess);
}

function plurals(word: string): string[] {
  if (word.length < 4 || !word.endsWith('s') || IS_NO_PLURAL.test(word)) return [];
  const withoutS = word.slice(0, -1);
  // "stories", and "ties".
  if (word.endsWith('ies')) return [`${word.slice(0, -3)}y`, withoutS];
  // "boxes", and "houses".
  return TAKES_ES.test(word) ? [word.slice(0, -2), withoutS] : [withoutS];
}

function verbs(word: string): string[] {
  // "carried", and "tied".
  if (/.ied$/.test(word)) return [`${word.slice(0, -3)}y`, word.slice(0, -1)];
  // "lying", and "studying".
  if (/^.ying$/.test(word)) return [`${word.slice(0, -4)}ie`, word.slice(0, -3)];
  return withoutEnding(/^(.{2,})(?:ed|ing)$/.exec(word)?.[1]);
}

function withoutEnding(stem = ''): string[] {
  if (!HAS_VOWEL.test(stem)) return [];
  // "running", and "falling".
  if (DOUBLED.test(stem)) return [stem.slice(0, -1), stem];
  // "walked", and "loving".
  return LOST_ITS_E.test(stem) ? [`${stem}e`, stem] : [stem, `${stem}e`];
}

/**
 * The same for "taller" and "largest". Only worth a try if there is nothing else, because "corner" and
 * "forest" are no comparisons.
 */
export function englishPositiveForms(text: string): string[] {
  const [, stem = ''] = /^([a-z]{2,})(?:er|est)$/.exec(text.toLowerCase()) ?? [];
  // "happier"
  return stem.endsWith('i') ? [`${stem.slice(0, -1)}y`] : withoutEnding(stem);
}
