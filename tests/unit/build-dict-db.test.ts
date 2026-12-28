import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  parseJmdict,
  parseJsonl,
  parseKanjidic,
  parseTsv,
  versionOf,
  writePack,
  type PackEntry,
} from '../../scripts/build-dict-db.ts';
import {
  ENGLISH_META,
  ENGLISH_TSV,
  JMDICT_META,
  JMDICT_XML,
  KANJIDIC_XML,
} from '../fixtures/synthetic-dictionary';

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'kanso-dict-'));
});
afterEach(() => rm(folder, { recursive: true }));

const entries = [...parseJmdict(JMDICT_XML)];
const find = (headword: string) => entries.filter((entry) => entry.headword === headword);

async function collect(parsed: AsyncIterable<PackEntry>): Promise<PackEntry[]> {
  const all = [];
  for await (const entry of parsed) all.push(entry);
  return all;
}

describe('JMdict', () => {
  it('has a row for each spelling with each reading that belongs to it', () => {
    expect(entries.map(({ headword, reading }) => `${headword} ${reading}`)).toEqual([
      '食べる たべる',
      '喰べる たべる',
      '行く いく',
      '行く ゆく',
      '行う おこなう',
      '行なう おこなう',
      '転生 てんせい',
      '転生 てんしょう',
      '勉強 べんきょう',
      'する する',
      '為る する',
      '刷る する',
      'もしもし もしもし',
      '何処 どこ',
      '何処 いずこ',
      '何所 いずこ',
      'ドコ ドコ',
    ]);
  });

  it('has one text for each meaning, with abbreviations written out', () => {
    expect(find('食べる')).toEqual([
      {
        headword: '食べる',
        reading: 'たべる',
        pos: 'Ichidan verb, transitive verb',
        glosses: ['to eat', 'to live on (e.g. a salary); to live off'],
        rank: 1000,
      },
    ]);
    // In HTML, this abbreviation is the integral sign.
    expect(find('もしもし')[0]?.pos).toBe('interjection');
    expect(find('勉強')[0]).toMatchObject({
      pos: 'noun, suru verb',
      glosses: ['study', 'discount & price reduction'],
    });
  });

  it('keeps meanings away from words that they do not belong to', () => {
    expect(find('行く').map(({ glosses }) => glosses)).toEqual([
      ['to go', 'to do in a particular way'],
      ['to go'],
    ]);
    expect(find('何処')[0]?.glosses).toEqual(['where', 'which place']);
    // Not the first one, and nothing in German.
    expect(find('何所')[0]?.glosses).toEqual(['which place']);
  });

  it('ranks by how common a word is in exactly this form', () => {
    expect(find('行く').map(({ rank }) => rank)).toEqual([500, 999_999]);
    expect(find('喰べる')[0]?.rank).toBe(999_999);
    // It is the kana that are common.
    expect([find('する')[0]?.rank, find('為る')[0]?.rank]).toEqual([10_000, 999_999]);
  });

  it('knows when its files were made', () => {
    expect([versionOf(JMDICT_XML), versionOf(KANJIDIC_XML), versionOf('')]).toEqual([
      '2026-01-02',
      '2026-01-03',
      '',
    ]);
  });
});

it('reads kanji with their Japanese readings and English meanings', () => {
  const kanji = [...parseKanjidic(KANJIDIC_XML)];
  expect(kanji.map(({ literal }) => literal)).toEqual(['食', '行', '転', '生', '丂']);
  expect(kanji[0]).toEqual({
    literal: '食',
    onyomi: ['ショク', 'ジキ'],
    kunyomi: ['く.う', 'た.べる'],
    meanings: ['eat', 'food'],
    strokeCount: 9,
    jlptLevel: 4,
    grade: 2,
  });
  expect(kanji[4]).toMatchObject({ onyomi: [], meanings: [], strokeCount: 2, grade: null });
});

describe('word lists', () => {
  it('reads tables with two to five columns', async () => {
    const [harbour, , quiet, rain, ...others] = await collect(parseTsv(ENGLISH_TSV.split('\n')));
    expect(harbour).toEqual({
      headword: 'harbour',
      reading: 'ˈhɑːbə',
      pos: 'noun',
      glosses: ['a place where ships are safe', 'a place to hide'],
      rank: 900,
    });
    expect(quiet).toMatchObject({ headword: 'Quiet', reading: '', rank: 999_999 });
    expect(rain).toMatchObject({ reading: '', pos: '', glosses: ['water that falls from clouds'] });
    expect(others).toEqual([]);
  });

  it.each([
    ['one column only', 'Line 2 has 1 columns'],
    ['word\t', 'Line 2 has no word or no meaning'],
    ['a\tb\tc', 'Line 2 has 3 columns'],
  ])('says where the mistake is in %j', async (line, message) => {
    await expect(collect(parseTsv(['rain\twater', line]))).rejects.toThrow(message);
  });

  it('reads its own JSON, and the extracts of Wiktionary', async () => {
    const lines = [
      { headword: 'Hafen', reading: 'ˈhaːfn̩', pos: 'noun', glosses: ['harbour', 'port'], rank: 7 },
      {
        word: 'dog',
        pos: 'noun',
        sounds: [{ audio: 'dog.ogg' }, { ipa: '/dɒɡ/' }],
        senses: [{ glosses: ['An animal.', 'A pet.'] }, { tags: ['form-of'] }, { glosses: ['x'] }],
      },
      { word: 'nothing', senses: [] },
    ].map((line) => JSON.stringify(line));
    expect(await collect(parseJsonl([...lines, '']))).toEqual([
      {
        headword: 'Hafen',
        reading: 'ˈhaːfn̩',
        pos: 'noun',
        glosses: ['harbour', 'port'],
        rank: 7,
      },
      { headword: 'dog', reading: '/dɒɡ/', pos: 'noun', glosses: ['A pet.', 'x'], rank: 999_999 },
    ]);
    await expect(collect(parseJsonl(['{}', '{oh']))).rejects.toThrow('Line 2 is no JSON object');
  });
});

/** Without the spaces, which nobody promised. */
const squash = (sql: string) =>
  sql
    .replace(/\s+/g, ' ')
    .replace(/ ?([(),]) ?/g, '$1')
    .trim();

describe('the pack', () => {
  const build = async () => {
    const path = join(folder, 'dict_jmdict-test.db');
    const counts = await writePack(path, JMDICT_META, entries, parseKanjidic(KANJIDIC_XML));
    return { path, counts };
  };

  it('has exactly the tables and indexes of the specification', async () => {
    const spec = await readFile('SPEC.md', 'utf8');
    const start = spec.indexOf('CREATE TABLE IF NOT EXISTS dict_meta');
    expect(start).toBeGreaterThan(0);
    const wanted = spec
      .slice(start, spec.indexOf('```', start))
      .replace(/--.*$/gm, '')
      .replaceAll('IF NOT EXISTS ', '')
      .split(';')
      .map(squash)
      .filter((statement) => statement !== '');

    const { path } = await build();
    const db = new DatabaseSync(path, { readOnly: true });
    const found = db.prepare('SELECT sql FROM sqlite_master WHERE sql IS NOT NULL').all();
    expect(found.map(({ sql }) => squash(String(sql))).sort()).toEqual(wanted.sort());
    db.close();
  });

  it('answers with an index, and says what it is', async () => {
    const { path, counts } = await build();
    expect(counts).toEqual({ entryCount: 17, kanjiCount: 5 });
    const db = new DatabaseSync(path, { readOnly: true });
    expect(
      db
        .prepare('SELECT headword, reading, glosses_json FROM entries WHERE headword = ?')
        .get('転生'),
    ).toEqual({ headword: '転生', reading: 'てんせい', glosses_json: '["reincarnation"]' });
    const plan = db
      .prepare('EXPLAIN QUERY PLAN SELECT * FROM entries WHERE headword IN (?) OR reading IN (?)')
      .all('a', 'b')
      .map(({ detail }) => String(detail))
      .join('\n');
    expect(plan).toContain('idx_entries_headword');
    expect(plan).toContain('idx_entries_reading');
    expect(plan).not.toContain('SCAN');

    const meta = db.prepare('SELECT key, value FROM dict_meta').all();
    expect(Object.fromEntries(meta.map(({ key, value }) => [key, value]))).toEqual({
      ...JMDICT_META,
      entry_count: '17',
      kanji_count: '5',
    });
    db.close();
    // Otherwise it could not be opened read-only.
    expect([...(await readFile(path)).subarray(18, 20)]).toEqual([1, 1]);
    expect(await readdir(folder)).toEqual(['dict_jmdict-test.db']);
  });

  it('is only replaced by one that is complete', async () => {
    const { path } = await build();
    const before = await readFile(path);
    await expect(writePack(path, ENGLISH_META, [])).rejects.toThrow('There are no words');
    await expect(
      writePack(path, ENGLISH_META, parseTsv(['rain\twater', 'broken'])),
    ).rejects.toThrow('Line 2');
    expect((await readFile(path)).equals(before)).toBe(true);
    expect(await readdir(folder)).toEqual(['dict_jmdict-test.db']);
  });
});

describe('the command', () => {
  const run = (...args: string[]) =>
    promisify(execFile)(process.execPath, [
      '--disable-warning=ExperimentalWarning',
      '--experimental-strip-types',
      'scripts/build-dict-db.ts',
      ...args,
      '--out',
      join(folder, 'out'),
    ]);

  it('builds packs from files, also from packed ones', async () => {
    const jmdict = join(folder, 'JMdict_e.gz');
    const kanjidic = join(folder, 'kanjidic2.xml');
    const words = join(folder, 'words.tsv');
    await writeFile(jmdict, gzipSync(JMDICT_XML));
    await writeFile(kanjidic, KANJIDIC_XML);
    await writeFile(words, ENGLISH_TSV);
    const [japanese, english] = await Promise.all([
      run('--jmdict', jmdict, '--kanjidic', kanjidic),
      run('--words', words, '--id', 'en-test', '--name', 'English', '--language', 'en'),
    ]);
    expect(japanese.stdout).toContain('dict_jmdict-en.db: 17 words, 5 kanji');
    expect(english.stdout).toContain('dict_en-test.db: 4 words, 0 kanji');
    expect(existsSync(join(folder, 'out/dict_jmdict-en.db'))).toBe(true);
  });

  it('explains what is wrong', async () => {
    const failures = await Promise.allSettled([
      run('--words', join(folder, 'missing.tsv'), '--id', 'x'),
      run('--words', join(folder, 'words.tsv')),
      run(),
    ]);
    const outputs = failures.map((failure) =>
      failure.status === 'rejected'
        ? (failure.reason as { stdout: string; stderr: string })
        : { stdout: 'succeeded', stderr: '' },
    );
    expect(outputs[0]?.stderr).toContain('no such file');
    expect(outputs[1]?.stderr).toContain('--id needs a short name');
    expect(outputs[2]?.stdout).toContain('pnpm dict:build --jmdict');
  });
});
