/*
 * Builds dictionary packs for Kanso, as described in SPEC.md §3. Runs with nothing but Node 24:
 *
 *   pnpm dict:build --jmdict JMdict_e.gz --kanjidic kanjidic2.xml.gz
 *   pnpm dict:build --words words.tsv --id en-de --name "English – German" --language en
 *
 * This is for lists of your own. JMdict and others can be installed in the app itself.
 *
 * Node runs this file as it is, so it may only import files that import others with their full name.
 */
import { createReadStream, renameSync, rmSync } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createGunzip, gunzipSync } from 'node:zlib';
import {
  entryValues,
  INSERT_ENTRY,
  INSERT_KANJI,
  INSERT_META,
  kanjiValues,
  metaRows,
  PACK_INDEXES,
  PACK_TABLES,
  RARE,
  type PackEntry,
  type PackKanji,
  type PackMeta,
} from '../src/core/dict-pack.ts';
import { JMDICT_ATTRIBUTION, parseJmdict, parseKanjidic, versionOf } from '../src/core/jmdict.ts';

export { parseJmdict, parseKanjidic, versionOf };
export type { PackEntry, PackKanji, PackMeta };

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
    for (const table of PACK_TABLES) db.exec(table);

    db.exec('BEGIN');
    let entryCount = 0;
    const addEntry = db.prepare(INSERT_ENTRY);
    for await (const entry of entries) {
      addEntry.run(...entryValues(entry));
      entryCount += 1;
    }
    if (entryCount === 0) throw new Error('There are no words in these files');

    let kanjiCount = 0;
    const addKanji = db.prepare(INSERT_KANJI);
    for (const character of kanji) {
      addKanji.run(...kanjiValues(character));
      kanjiCount += 1;
    }

    const addMeta = db.prepare(INSERT_META);
    for (const row of metaRows(meta, { entryCount, kanjiCount })) addMeta.run(...row);
    db.exec('COMMIT');

    for (const index of PACK_INDEXES) db.exec(index);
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
    yield { headword, reading, pos, glosses: [...new Set(glosses)], rank: toRank(word.rank) };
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
