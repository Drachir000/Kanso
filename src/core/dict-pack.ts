/*
 * What is inside of a dictionary pack (SPEC.md §3). The app and `scripts/build-dict-db.ts` both write
 * packs with this. Node.js runs the script as it is, so everything that it uses in here may only
 * import files with their full name, and no packages.
 */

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
  /** Where the content was downloaded. */
  source?: string;
}

/** For words that nobody has counted. */
export const RARE = 999_999;

export const PACK_TABLES: readonly string[] = [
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
/** For the end, because filling the tables first is faster. */
export const PACK_INDEXES: readonly string[] = [
  'CREATE INDEX idx_entries_headword ON entries(headword)',
  'CREATE INDEX idx_entries_reading ON entries(reading)',
];

export const INSERT_ENTRY = `INSERT INTO entries (headword, reading, pos, glosses_json, frequency_rank)
  VALUES (?, ?, ?, ?, ?)`;
export const INSERT_KANJI = 'INSERT OR REPLACE INTO kanji_entries VALUES (?, ?, ?, ?, ?, ?, ?)';
export const INSERT_META = 'INSERT INTO dict_meta VALUES (?, ?)';

export const entryValues = ({ headword, reading, pos, glosses, rank }: PackEntry) =>
  [headword, reading, pos, JSON.stringify(glosses), rank] satisfies unknown[];

export const kanjiValues = (kanji: PackKanji) =>
  [
    kanji.literal,
    JSON.stringify(kanji.onyomi),
    JSON.stringify(kanji.kunyomi),
    JSON.stringify(kanji.meanings),
    kanji.strokeCount,
    kanji.jlptLevel,
    kanji.grade,
  ] satisfies unknown[];

/** What a pack says about itself. Everything else in `dict_meta` is a form of a word. */
export const META_KEYS = [
  'id',
  'name',
  'language',
  'version',
  'attribution',
  'source',
  'entry_count',
  'kanji_count',
] as const;

export function metaRows(
  meta: PackMeta,
  counts: { entryCount: number; kanjiCount: number },
): [key: string, value: string][] {
  const { id, name, language, version, attribution, source } = meta;
  return [
    ['id', id],
    ['name', name],
    ['language', language],
    ['version', version],
    ['attribution', attribution],
    ...(source === undefined ? [] : [['source', source] satisfies [string, string]]),
    ['entry_count', String(counts.entryCount)],
    ['kanji_count', String(counts.kanjiCount)],
  ];
}

/**
 * Where a pack keeps the words that `went` can be a form of, as a list in JSON. Only for forms that
 * no rule explains.
 */
export const formKey = (form: string): string => `form:${form}`;

export const formRow = (form: string, words: Iterable<string>): [key: string, value: string] => [
  formKey(form),
  JSON.stringify([...words]),
];
