/*
 * Builds dictionary packs for Kanso, as described in SPEC.md §3. Runs with nothing but Node 24:
 *
 *   pnpm dict:build --jmdict JMdict_e.gz --kanjidic kanjidic2.xml.gz
 *   pnpm dict:build --words words.tsv --id en-de --name "English – German" --language en
 *
 * Node runs this file as it is, so it may only import files that import nothing else.
 */
import { createReadStream, renameSync, rmSync } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createGunzip, gunzipSync } from 'node:zlib';
import { readMarkupTree, type MarkupElement } from '../src/core/markup-tokens.ts';

export interface PackEntry {
  headword: string;
  reading: string;
  pos: string;
  /** One for each meaning. */
  glosses: string[];
  /** Lower is more common. */
  rank: number;
}

export interface PackKanji {
  literal: string;
  onyomi: string[];
  kunyomi: string[];
  meanings: string[];
  strokeCount: number | null;
  jlptLevel: number | null;
  grade: number | null;
}

export interface PackMeta {
  id: string;
  name: string;
  language: string;
  version: string;
  attribution: string;
}

const RARE = 999_999;

const TABLES = [
  `CREATE TABLE dict_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE entries (
    id INTEGER PRIMARY KEY,
    headword TEXT NOT NULL,
    reading TEXT NOT NULL,
    pos TEXT NOT NULL DEFAULT '',
    glosses_json TEXT NOT NULL,
    frequency_rank INTEGER NOT NULL DEFAULT 999999
  )`,
  `CREATE TABLE kanji_entries (
    literal TEXT PRIMARY KEY,
    onyomi_json TEXT NOT NULL,
    kunyomi_json TEXT NOT NULL,
    meanings_json TEXT NOT NULL,
    stroke_count INTEGER,
    jlpt_level INTEGER,
    grade INTEGER
  )`,
];
/** Filling the tables first is faster. */
const INDEXES = [
  'CREATE INDEX idx_entries_headword ON entries(headword)',
  'CREATE INDEX idx_entries_reading ON entries(reading)',
];

/** Writes a pack. An older one at the same place is only replaced once the new one is complete. */
export async function writePack(
  path: string,
  meta: PackMeta,
  entries: Iterable<PackEntry> | AsyncIterable<PackEntry>,
  kanji: Iterable<PackKanji> = [],
): Promise<{ entryCount: number; kanjiCount: number }> {
  const unfinished = `${path}.partial`;
  rmSync(unfinished, { force: true });
  const db = new DatabaseSync(unfinished);
  try {
    // Without a log next to it, the pack is a single file that can also be opened read-only.
    db.exec('PRAGMA journal_mode = OFF');
    db.exec('PRAGMA synchronous = OFF');
    for (const table of TABLES) db.exec(table);

    db.exec('BEGIN');
    let entryCount = 0;
    const addEntry = db.prepare(
      `INSERT INTO entries (headword, reading, pos, glosses_json, frequency_rank)
       VALUES (?, ?, ?, ?, ?)`,
    );
    for await (const { headword, reading, pos, glosses, rank } of entries) {
      addEntry.run(headword, reading, pos, JSON.stringify(glosses), rank);
      entryCount += 1;
    }
    if (entryCount === 0) throw new Error('There are no words in these files');

    let kanjiCount = 0;
    const addKanji = db.prepare(
      'INSERT OR REPLACE INTO kanji_entries VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    for (const character of kanji) {
      addKanji.run(
        character.literal,
        JSON.stringify(character.onyomi),
        JSON.stringify(character.kunyomi),
        JSON.stringify(character.meanings),
        character.strokeCount,
        character.jlptLevel,
        character.grade,
      );
      kanjiCount += 1;
    }

    const addMeta = db.prepare('INSERT INTO dict_meta VALUES (?, ?)');
    const facts = { ...meta, entry_count: entryCount, kanji_count: kanjiCount };
    for (const [key, value] of Object.entries(facts)) addMeta.run(key, String(value));
    db.exec('COMMIT');

    for (const index of INDEXES) db.exec(index);
    db.exec('VACUUM');
    db.close();
    renameSync(unfinished, path);
    return { entryCount, kanjiCount };
  } catch (error) {
    if (db.isOpen) db.close();
    rmSync(unfinished, { force: true });
    throw error;
  }
}

// --- JMdict and KANJIDIC2 -----------------------------------------------------

const JMDICT_ATTRIBUTION =
  'JMdict and KANJIDIC2 by the Electronic Dictionary Research and Development Group (edrdg.org), ' +
  'used under its licence, CC BY-SA 4.0';

/** The files are far too large for a tree of everything, but not a single one of their elements. */
function* elementsOf(xml: string, name: string): Generator<string> {
  const opening = `<${name}>`;
  const closing = `</${name}>`;
  for (let start = xml.indexOf(opening); start >= 0;) {
    const end = xml.indexOf(closing, start);
    if (end < 0) return;
    yield xml.slice(start, end + closing.length);
    start = xml.indexOf(opening, end);
  }
}

const childrenOf = (element: MarkupElement, name: string): MarkupElement[] =>
  element.children.flatMap((child) =>
    typeof child !== 'string' && child.name === name ? [child] : [],
  );

const textOf = (element: MarkupElement): string =>
  element.children
    .map((child) => (typeof child === 'string' ? child : textOf(child)))
    .join('')
    .trim();

const textsOf = (element: MarkupElement, name: string): string[] =>
  childrenOf(element, name)
    .map(textOf)
    .filter((text) => text !== '');

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)];

/** `<!ENTITY v1 "Ichidan verb">`: abbreviations that JMdict defines for itself. */
function readAbbreviations(xml: string): Map<string, string> {
  const head = xml.slice(0, Math.max(0, xml.indexOf(']>')));
  return new Map(
    Array.from(
      head.matchAll(/<!ENTITY\s+([\w-]+)\s+"([^"]*)"\s*>/g),
      ([, name = '', text = '']) => [name, text],
    ),
  );
}

/** Long explanations that would push the meaning off the screen. */
const SHORT_POS: Readonly<Record<string, string>> = {
  'noun (common) (futsuumeishi)': 'noun',
  'adjective (keiyoushi)': 'i-adjective',
  'adjectival nouns or quasi-adjectives (keiyodoshi)': 'na-adjective',
  "nouns which may take the genitive case particle 'no'": 'no-adjective',
  'pre-noun adjectival (rentaishi)': 'pre-noun adjectival',
  'adverb (fukushi)': 'adverb',
  "adverb taking the 'to' particle": 'adverb with to',
  'interjection (kandoushi)': 'interjection',
  'noun or participle which takes the aux. verb suru': 'suru verb',
  'expressions (phrases, clauses, etc.)': 'expression',
};

/** Tags of common words, from `nf01` (the 500 most common ones) to words that are still usual. */
const PRIORITY_RANKS: Readonly<Record<string, number>> = {
  ichi1: 10_000,
  spec1: 15_000,
  gai1: 20_000,
  news1: 24_000,
  ichi2: 40_000,
  spec2: 40_000,
  gai2: 40_000,
  news2: 40_000,
};

function rankOf(tags: readonly string[]): number {
  const ranks = tags.map((tag) => {
    const [, group] = /^nf(\d+)$/.exec(tag) ?? [];
    return group ? Number(group) * 500 : (PRIORITY_RANKS[tag] ?? RARE);
  });
  return Math.min(RARE, ...ranks);
}

interface Sense {
  onlyWritten: string[];
  onlyRead: string[];
  pos: string[];
  gloss: string;
  isUsuallyKana: boolean;
}

/** What the abbreviation `uk` stands for. */
const USUALLY_KANA = 'word usually written using kana alone';

function readSenses(entry: MarkupElement): Sense[] {
  let pos: string[] = [];
  return childrenOf(entry, 'sense').flatMap((sense) => {
    // A meaning without its own ones has those of the meaning before it.
    const own = textsOf(sense, 'pos').map((text) => SHORT_POS[text] ?? text);
    if (own.length > 0) pos = own;
    // The large edition also has other languages.
    const glosses = childrenOf(sense, 'gloss').filter(
      ({ attributes }) => (attributes.get('lang') ?? 'eng') === 'eng',
    );
    if (glosses.length === 0) return [];
    return {
      onlyWritten: textsOf(sense, 'stagk'),
      onlyRead: textsOf(sense, 'stagr'),
      pos,
      gloss: glosses.map(textOf).join('; '),
      isUsuallyKana: textsOf(sense, 'misc').includes(USUALLY_KANA),
    };
  });
}

const allows = (only: readonly string[], form: string) => only.length === 0 || only.includes(form);

/**
 * Every way to write a word with every way to read it, as far as they belong together. Words such as
 * する are usually written in kana, although there are kanji for them, so they also get a row for that.
 */
export function* parseJmdict(xml: string): Generator<PackEntry> {
  const abbreviations = readAbbreviations(xml);
  for (const markup of elementsOf(xml, 'entry')) {
    // Before anything else is decoded, because some have the same name as a character in HTML.
    const text = markup.replace(
      /&([\w-]+);/g,
      (match, name: string) => abbreviations.get(name) ?? match,
    );
    const entry = readMarkupTree(text);
    if (!entry) continue;
    const senses = readSenses(entry);
    const spellings = childrenOf(entry, 'k_ele').flatMap((element) =>
      textsOf(element, 'keb').map((form) => ({ form, rank: rankOf(textsOf(element, 'ke_pri')) })),
    );
    const readings = childrenOf(entry, 'r_ele').flatMap((element) =>
      textsOf(element, 'reb').map((form) => ({
        form,
        rank: rankOf(textsOf(element, 're_pri')),
        only: textsOf(element, 're_restr'),
        isKanaOnly: childrenOf(element, 're_nokanji').length > 0,
      })),
    );

    const isKanaCommon = senses[0]?.isUsuallyKana ?? false;
    for (const reading of readings) {
      const inKana = { form: reading.form, rank: reading.rank };
      const inKanji = reading.isKanaOnly
        ? []
        : spellings.filter(({ form }) => allows(reading.only, form));
      const written = inKanji.length === 0 || isKanaCommon ? [inKana, ...inKanji] : inKanji;
      for (const { form, rank } of written) {
        const fitting = senses.filter(
          ({ onlyWritten, onlyRead }) =>
            allows(onlyWritten, form) && allows(onlyRead, reading.form),
        );
        if (fitting.length === 0) continue;
        yield {
          headword: form,
          reading: reading.form,
          pos: unique(fitting.flatMap(({ pos }) => pos)).join(', '),
          glosses: fitting.map(({ gloss }) => gloss),
          // A rare spelling of a common word is still rare.
          rank: Math.max(rank, reading.rank),
        };
      }
    }
  }
}

/** The day on which the files were made. */
export const versionOf = (xml: string): string =>
  /(?:created:\s*|<date_of_creation>)(\d{4}-\d\d-\d\d)/.exec(xml)?.[1] ?? '';

export function* parseKanjidic(xml: string): Generator<PackKanji> {
  for (const markup of elementsOf(xml, 'character')) {
    const character = readMarkupTree(markup);
    const [literal] = character ? textsOf(character, 'literal') : [];
    if (!character || !literal) continue;
    const [misc] = childrenOf(character, 'misc');
    const groups = childrenOf(character, 'reading_meaning').flatMap((all) =>
      childrenOf(all, 'rmgroup'),
    );
    const readings = (type: string) =>
      groups.flatMap((group) =>
        childrenOf(group, 'reading')
          .filter(({ attributes }) => attributes.get('r_type') === type)
          .map(textOf),
      );
    const number = (name: string) => {
      // Other numbers of strokes are common mistakes.
      const [first] = misc ? textsOf(misc, name) : [];
      return first === undefined ? null : Number(first);
    };
    yield {
      literal,
      onyomi: readings('ja_on'),
      kunyomi: readings('ja_kun'),
      meanings: groups.flatMap((group) =>
        childrenOf(group, 'meaning')
          .filter(({ attributes }) => !attributes.has('m_lang'))
          .map(textOf),
      ),
      strokeCount: number('stroke_count'),
      jlptLevel: number('jlpt'),
      grade: number('grade'),
    };
  }
}

// --- Word lists ---------------------------------------------------------------

type Lines = Iterable<string> | AsyncIterable<string>;

const splitGlosses = (text: string) =>
  text
    .split('|')
    .map((gloss) => gloss.trim())
    .filter((gloss) => gloss !== '');

const toRank = (value: unknown) => {
  const rank = Number(value);
  return value !== undefined && value !== '' && Number.isInteger(rank) && rank >= 0 ? rank : RARE;
};

/**
 * One word per line, either `word, meanings` or `word, reading, part of speech, meanings, rank`,
 * separated by tabs. Several meanings are separated by `|`. The rank can be left out. Lines that
 * start with `#` are comments.
 */
export async function* parseTsv(lines: Lines): AsyncGenerator<PackEntry> {
  let number = 0;
  for await (const line of lines) {
    number += 1;
    if (line.trim() === '' || line.startsWith('#')) continue;
    const fields = line.split('\t').map((field) => field.trim());
    if (![2, 4, 5].includes(fields.length)) {
      throw new Error(`Line ${number} has ${fields.length} columns instead of 2, 4 or 5`);
    }
    const [headword = '', reading = '', pos = '', meanings = '', rank] =
      fields.length === 2 ? [fields[0], '', '', fields[1]] : fields;
    const glosses = splitGlosses(meanings);
    if (headword === '' || glosses.length === 0) {
      throw new Error(`Line ${number} has no word or no meaning`);
    }
    yield { headword, reading, pos, glosses, rank: toRank(rank) };
  }
}

const asTexts = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter(
    (item): item is string => typeof item === 'string' && item.trim() !== '',
  );
const asRecords = (value: unknown): Record<string, unknown>[] =>
  (Array.isArray(value) ? value : []).filter(
    (item): item is Record<string, unknown> => typeof item === 'object' && item !== null,
  );

/**
 * One JSON object per line: `{ headword, reading?, pos?, glosses, rank? }`. Also reads the extracts
 * of Wiktionary from kaikki.org, which name things differently.
 */
export async function* parseJsonl(lines: Lines): AsyncGenerator<PackEntry> {
  let number = 0;
  for await (const line of lines) {
    number += 1;
    if (line.trim() === '') continue;
    let word: Record<string, unknown> | undefined;
    try {
      [word] = asRecords([JSON.parse(line)]);
    } catch {
      // Reported below.
    }
    if (!word) throw new Error(`Line ${number} is no JSON object`);
    const [headword] = asTexts(word.headword ?? word.word);
    const glosses = asTexts(word.glosses).concat(
      // Each one repeats the more general meanings above it. The last one is its own.
      asRecords(word.senses).flatMap((sense) => asTexts(sense.glosses).slice(-1)),
    );
    // Wiktionary has pages without any meaning, for example about spellings.
    if (!headword || glosses.length === 0) continue;
    const [ipa] = asRecords(word.sounds).flatMap((sound) => asTexts(sound.ipa));
    const [reading = ipa ?? ''] = asTexts(word.reading);
    const [pos = ''] = asTexts(word.pos);
    yield { headword, reading, pos, glosses: unique(glosses), rank: toRank(word.rank) };
  }
}

// --- Command line -------------------------------------------------------------

async function readText(path: string): Promise<string> {
  const bytes = await readFile(path);
  const isPacked = bytes[0] === 0x1f && bytes[1] === 0x8b;
  return (isPacked ? gunzipSync(bytes) : bytes).toString('utf8');
}

/** These files can be larger than any text that Node can hold. */
function readLines(path: string): AsyncIterable<string> {
  const file = createReadStream(path);
  const input = path.endsWith('.gz') ? file.pipe(createGunzip()) : file;
  file.on('error', (error) => input.destroy(error));
  return createInterface({ input, crlfDelay: Infinity });
}

const USAGE = `Builds a dictionary pack for Kanso.

  pnpm dict:build --jmdict JMdict_e.gz [--kanjidic kanjidic2.xml.gz]
  pnpm dict:build --words words.tsv --id en-de --name "English – German" --language en

  --jmdict       JMdict as XML, also packed as .gz
  --kanjidic     KANJIDIC2 as XML, also packed as .gz
  --words        A list of words: .tsv or .jsonl, also packed as .gz
  --id           Short name, with a-z, 0-9 and "-". A pack with the same one is replaced
  --name         Name in the settings
  --language     Language of the words, such as "en"
  --attribution  Who made the list, and its licence
  --out          Folder for the pack (dict-packs)`;

const PACK_ID = /^[a-z\d](?:[a-z\d-]{0,38}[a-z\d])?$/;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      jmdict: { type: 'string' },
      kanjidic: { type: 'string' },
      words: { type: 'string' },
      id: { type: 'string' },
      name: { type: 'string' },
      language: { type: 'string' },
      attribution: { type: 'string' },
      out: { type: 'string', default: 'dict-packs' },
      help: { type: 'boolean', default: false },
    },
  });
  const { jmdict, kanjidic, words } = values;
  if (values.help || (jmdict === undefined) === (words === undefined)) {
    console.log(USAGE);
    if (!values.help) process.exitCode = 1;
    return;
  }

  const id = values.id ?? (jmdict === undefined ? '' : 'jmdict-en');
  if (!PACK_ID.test(id)) throw new Error('--id needs a short name such as "en-de"');
  const start = performance.now();
  await mkdir(values.out, { recursive: true });
  const path = join(values.out, `dict_${id}.db`);
  const common = { id, name: values.name ?? id, version: '', attribution: values.attribution };

  let counts;
  if (jmdict !== undefined) {
    const xml = await readText(jmdict);
    const meta = {
      ...common,
      name: values.name ?? 'JMdict (Japanese – English)',
      language: values.language ?? 'ja',
      version: versionOf(xml),
      attribution: values.attribution ?? JMDICT_ATTRIBUTION,
    };
    const kanji = kanjidic === undefined ? [] : parseKanjidic(await readText(kanjidic));
    counts = await writePack(path, meta, parseJmdict(xml), kanji);
  } else {
    const list = words ?? '';
    const type = /\.(tsv|jsonl)(?:\.gz)?$/.exec(basename(list))?.[1];
    if (type === undefined) throw new Error('--words needs a .tsv or .jsonl file');
    const entries = (type === 'tsv' ? parseTsv : parseJsonl)(readLines(list));
    const { attribution = '', language = '' } = values;
    counts = await writePack(path, { ...common, attribution, language }, entries);
  }

  const { size } = await stat(path);
  const seconds = ((performance.now() - start) / 1000).toFixed(1);
  console.log(
    `${path}: ${counts.entryCount} words, ${counts.kanjiCount} kanji, ` +
      `${(size / 1e6).toFixed(1)} MB, ${seconds} s`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
