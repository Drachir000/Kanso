import { z } from 'zod';
import { containsKanji, isKanjiChar, katakanaToHiragana } from './japanese-text';
import { hasJapaneseScript } from './sentence';

/*
 * Dictionary packs are SQLite files of their own (SPEC.md §3). What is here: which packs there are,
 * what to look for, and which of the answers fit best.
 */

/** An installed pack. */
export interface DictPack {
  /** Also a part of its file name. */
  readonly id: string;
  readonly name: string;
  /** Language of the words in it, such as `ja`. Empty if the pack does not say. */
  readonly language: string;
  readonly version: string;
  /** Who made the content, and under which licence. */
  readonly attribution: string;
  readonly entryCount: number;
  readonly kanjiCount: number;
  readonly fileSize: number;
  readonly enabled: boolean;
  readonly importedAt: number;
}

const PACK_ID = /^[a-z\d](?:[a-z\d-]*[a-z\d])?$/;
const MAX_ID_LENGTH = 40;

const dictPackSchema = z.object({
  id: z.string().max(MAX_ID_LENGTH).regex(PACK_ID),
  name: z.string().min(1),
  language: z.string().catch(''),
  version: z.string().catch(''),
  attribution: z.string().catch(''),
  entryCount: z.number().int().nonnegative().catch(0),
  kanjiCount: z.number().int().nonnegative().catch(0),
  fileSize: z.number().int().nonnegative().catch(0),
  enabled: z.boolean().catch(true),
  importedAt: z.number().catch(0),
});

/** Drops entries that cannot be used, and keeps the others. */
export const dictPacksSchema = z
  .array(z.unknown())
  .transform((entries): readonly DictPack[] =>
    entries.flatMap((entry) => dictPackSchema.safeParse(entry).data ?? []),
  );

const withoutExtension = (filename: string) =>
  filename.replace(/^.*[\\/]/, '').replace(/\.[a-z\d]+$/i, '');

/** An id that is safe in file names: `dict_jmdict-en.db` becomes `jmdict-en`. */
export function packIdFrom(text: string): string {
  const id = text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/^dict[_-]/, '')
    .replace(/[^a-z\d]+/g, '-')
    .slice(0, MAX_ID_LENGTH)
    .replace(/^-+|-+$/g, '');
  return id || 'dictionary';
}

/** What a pack says about itself, completed with what can be told from its file. */
export function describePack(
  meta: ReadonlyMap<string, string>,
  file: { name: string; size: number; entryCount: number; kanjiCount: number },
): Omit<DictPack, 'enabled' | 'importedAt'> {
  const read = (key: string) => meta.get(key)?.trim() ?? '';
  const filename = withoutExtension(file.name);
  return {
    id: packIdFrom(read('id') || filename),
    name: read('name') || filename.replace(/^dict[_-]/i, '') || 'Dictionary',
    language: read('language').toLowerCase(),
    version: read('version'),
    attribution: read('attribution'),
    entryCount: file.entryCount,
    kanjiCount: file.kanjiCount,
    fileSize: file.size,
  };
}

const SQLITE_HEADER = Array.from('SQLite format 3\0', (char) => char.charCodeAt(0));
const HEADER_LENGTH = 100;
/** Bytes 18 and 19 say whether changes are kept in a second file (2) or not (1). */
const JOURNAL_MARKS = [18, 19] as const;

/**
 * The content of a pack, ready to be opened read-only. Null if it is no SQLite file.
 *
 * A file that was last used with a write-ahead log cannot be opened in the browser, and leaves other
 * files behind on Android. The log itself is a separate file that nobody imports.
 */
export function toReadOnlyDatabase(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < HEADER_LENGTH) return null;
  if (SQLITE_HEADER.some((byte, index) => bytes[index] !== byte)) return null;
  if (JOURNAL_MARKS.every((at) => bytes[at] === 1)) return bytes;
  const copy = bytes.slice();
  for (const at of JOURNAL_MARKS) copy[at] = 1;
  return copy;
}

/** What to look for, the most likely spelling first. */
export interface LookupCandidates {
  words: readonly string[];
  /** In hiragana. How the word is read in its sentence, as far as that is known. */
  reading: string | null;
  /** Every kanji once, in the order of the text. */
  kanji: readonly string[];
  /** What to show if there is no entry for any of `words`, such as the words of a longer selection. */
  parts: readonly string[];
}

const unique = (texts: readonly string[]) => [...new Set(texts)].filter((text) => text !== '');

/** Invisible hints where a word may be split at the end of a line. */
const SOFT_HYPHENS = /\u00ad/g;
const OUTER_PUNCTUATION = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
const POSSESSIVE = /['’]s?$/i;

const cleanWord = (text: string) =>
  text
    .normalize('NFKC')
    .replace(SOFT_HYPHENS, '')
    .replace(/\s+/g, ' ')
    .replace(OUTER_PUNCTUATION, '');

/** `“Lighthouse’s”` is `lighthouse` in a dictionary, and German nouns start with a capital. */
function spellingsOf(text: string): string[] {
  const word = cleanWord(text);
  if (hasJapaneseScript(word)) return [word];
  const forms = unique([word, word.replace(POSSESSIVE, '')]);
  const lower = forms.map((form) => form.toLowerCase());
  const capital = lower.map((form) => form.charAt(0).toUpperCase() + form.slice(1));
  return [...forms, ...lower, ...capital];
}

/**
 * `baseForm` and `readingHiragana` are what the analyzer says about a Japanese word. `possibleForms`
 * are guesses about an English one.
 */
export function buildLookupCandidates({
  surface,
  baseForm = '',
  readingHiragana = null,
  possibleForms = [],
  parts = [],
}: {
  surface: string;
  baseForm?: string;
  readingHiragana?: string | null;
  possibleForms?: readonly string[];
  parts?: readonly string[];
}): LookupCandidates {
  // The form of a dictionary comes first: 生まれ is also a noun, but not in 生まれた. Without an
  // analyzer, nobody knows whether "left" is a form of "leave", so that comes last.
  const words = unique([...spellingsOf(baseForm), ...spellingsOf(surface), ...possibleForms]);
  return {
    words,
    // たべられなかった is nothing that a dictionary would contain.
    reading: baseForm === '' || baseForm === surface ? readingHiragana : null,
    kanji: unique(Array.from(surface + baseForm).filter(isKanjiChar)),
    parts: unique(parts).filter((part) => !words.includes(part)),
  };
}

/** A row of the table `entries`. */
export interface DictionaryRow {
  headword: string;
  reading: string;
  pos: string;
  glosses_json: string;
  frequency_rank: number;
}

export interface DictionaryEntry {
  headword: string;
  /** Empty if the pack has none, or if it would only repeat the word. */
  reading: string;
  /** Other ways to write the same word. */
  otherSpellings: string[];
  partOfSpeech: string;
  /** One for each meaning. */
  glosses: string[];
  frequencyRank: number;
}

/** What a pack contains is not under our control. */
export function parseStringList(json: string): string[] {
  try {
    const value: unknown = JSON.parse(json);
    if (!Array.isArray(value)) return [];
    return value.flatMap((item) => (typeof item === 'string' && item.trim() ? [item.trim()] : []));
  } catch {
    return [];
  }
}

const isKana = (word: string) => hasJapaneseScript(word) && !containsKanji(word);

/** What to look for in the column with the readings. */
export const readingsOf = ({ words, reading }: LookupCandidates): string[] =>
  unique([...words.filter(isKana).flatMap((w) => [w, katakanaToHiragana(w)]), reading ?? '']);

/**
 * Sorts the rows of a pack by how well they fit, and joins those that only differ in the spelling.
 *
 * A word with kanji that sounds the same is another word, so it only counts if there is nothing
 * better. For a word in kana, the sound is all there is.
 */
export function rankEntries(
  rows: readonly DictionaryRow[],
  candidates: LookupCandidates,
  limit: number,
): DictionaryEntry[] {
  const { words, reading, parts } = candidates;
  const placeIn = (list: readonly string[], fits: (text: string) => boolean) => {
    const at = list.findIndex(fits);
    return at < 0 ? null : at;
  };
  const isHeard = ({ reading: sound }: DictionaryRow, as: string) =>
    katakanaToHiragana(sound) === katakanaToHiragana(as);

  const exact = (row: DictionaryRow) =>
    placeIn(words, (word) => row.headword === word || (isKana(word) && isHeard(row, word)));
  const sound = (row: DictionaryRow) => (reading !== null && isHeard(row, reading) ? 0 : null);
  const part = (row: DictionaryRow) => placeIn(parts, (word) => row.headword === word);

  for (const fits of [exact, sound, part]) {
    const found = rows.flatMap((row) => {
      const place = fits(row);
      return place === null ? [] : [{ row, place }];
    });
    if (found.length === 0) continue;
    found.sort(
      (a, b) =>
        a.place - b.place ||
        (sound(a.row) ?? 1) - (sound(b.row) ?? 1) ||
        Number(words.includes(b.row.headword)) - Number(words.includes(a.row.headword)) ||
        a.row.frequency_rank - b.row.frequency_rank,
    );
    return joinSpellings(found.map(({ row }) => row)).slice(0, limit);
  }
  return [];
}

function joinSpellings(rows: readonly DictionaryRow[]): DictionaryEntry[] {
  const entries = new Map<string, DictionaryEntry>();
  for (const { headword, reading, pos, glosses_json, frequency_rank } of rows) {
    const key = JSON.stringify([reading, pos, glosses_json]);
    const known = entries.get(key);
    if (known) {
      const isNew = known.headword !== headword && !known.otherSpellings.includes(headword);
      if (isNew) known.otherSpellings.push(headword);
      continue;
    }
    const glosses = parseStringList(glosses_json);
    if (glosses.length === 0) continue;
    entries.set(key, {
      headword,
      reading: reading === headword ? '' : reading,
      otherSpellings: [],
      partOfSpeech: pos,
      glosses,
      frequencyRank: frequency_rank,
    });
  }
  return [...entries.values()];
}

/** A row of the table `kanji_entries`. */
export interface KanjiRow {
  literal: string;
  onyomi_json: string;
  kunyomi_json: string;
  meanings_json: string;
  stroke_count: number | null;
  jlpt_level: number | null;
  grade: number | null;
}

export interface KanjiEntry {
  literal: string;
  onyomi: string[];
  kunyomi: string[];
  meanings: string[];
  strokeCount: number | null;
  /** From 4 (easy) to 1, as it was before 2010. The files that packs are made from use this scale. */
  formerJlptLevel: number | null;
  grade: number | null;
}

export const toKanjiEntry = (row: KanjiRow): KanjiEntry => ({
  literal: row.literal,
  onyomi: parseStringList(row.onyomi_json),
  kunyomi: parseStringList(row.kunyomi_json),
  meanings: parseStringList(row.meanings_json),
  strokeCount: row.stroke_count,
  formerJlptLevel: row.jlpt_level,
  grade: row.grade,
});

/** The address of a pack as somebody types it. Null if nothing could be downloaded from there. */
export function toDownloadUrl(typed: string): string | null {
  const text = typed.trim();
  if (text === '' || /\s/.test(text)) return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
