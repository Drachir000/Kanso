import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import { MemoryDatabase } from '@/adapters/database/web-db';
import { HttpError } from '@/adapters/http/types';
import { DictionaryService, type WordLookup, type WordQuery } from '@/services/dictionary-service';
import { JapaneseService } from '@/services/japanese-service';
import { KuromojiClient } from '@/services/kuromoji-client';
import {
  buildEnglishPack,
  buildJapanesePack,
  buildPack,
  ENGLISH_META,
} from '../fixtures/synthetic-dictionary';
import { InThreadDictionaryClient } from '../helpers/in-thread-dictionary-client';
import { InThreadKuromojiWorker } from '../helpers/in-thread-kuromoji-worker';
import { createTestAdapters, type TestAdapters } from '../helpers/test-adapters';

/* Real packs in the real SQLite of the browser, and the real analyzer. */

const current = vi.hoisted((): { adapters: unknown } => ({ adapters: undefined }));
vi.mock('@/adapters', () => ({ getAdapters: () => current.adapters }));

const japanese = new JapaneseService(new KuromojiClient(() => new InThreadKuromojiWorker()));

let db: MemoryDatabase;
let adapters: TestAdapters;
let service: DictionaryService;
let analyze: MockInstance<JapaneseService['analyzeSelection']>;
let japanesePack: Uint8Array;
let englishPack: Uint8Array;

beforeAll(async () => {
  [japanesePack, englishPack] = await Promise.all([buildJapanesePack(), buildEnglishPack()]);
  await japanese.warmUp();
});

beforeEach(async () => {
  db = new MemoryDatabase();
  await db.init();
  await runMigrations(db);
  adapters = createTestAdapters(db);
  current.adapters = adapters;
  service = new DictionaryService(japanese);
  analyze = vi.spyOn(japanese, 'analyzeSelection');
});

afterEach(async () => {
  await adapters.dictionaries.release();
  await db.close();
});

const files = () => [...adapters.fileSystem.files.keys()].sort();
const add = (name: string, bytes: Uint8Array) => service.importPackFile({ name, bytes });
const addBoth = async () => {
  await add('dict_en-test.db', englishPack);
  await add('dict_jmdict-test.db', japanesePack);
};
/** After a restart, only what is stored is left. */
const listStored = () => new DictionaryService(japanese).listPacks();

async function lookUp(query: WordQuery): Promise<WordLookup> {
  const result = await service.lookupWord(query);
  if (result.state !== 'ready') throw new Error(`No answer: ${result.state}`);
  return result;
}

/** A word in its sentence, like the reader selects it. */
function inSentence(sentence: string, text: string): WordQuery {
  const offsetInSentence = sentence.indexOf(text);
  return { text, sentence, offsetInSentence, endInSentence: offsetInSentence + text.length };
}

describe('adding packs', () => {
  it('stores a copy and what the pack says about itself', async () => {
    const result = await add('dict_jmdict-test.db', japanesePack);
    expect(result).toMatchObject({
      status: 'imported',
      isUpdate: false,
      pack: {
        id: 'jmdict-test',
        name: 'Japanese Test',
        language: 'ja',
        version: '2026-01-02',
        attribution: 'Written for tests',
        entryCount: 17,
        kanjiCount: 5,
        fileSize: japanesePack.length,
        enabled: true,
      },
    });
    expect(files()).toEqual(['dicts/jmdict-test.db']);
    expect(adapters.fileSystem.files.get('dicts/jmdict-test.db')).toEqual(japanesePack);
    expect(await listStored()).toEqual(await service.listPacks());
    expect(await listStored()).toHaveLength(1);
  });

  it('refuses everything that is no dictionary, and leaves nothing behind', async () => {
    await add('dict_en-test.db', englishPack);
    const other = new MemoryDatabase();
    await other.init();
    await runMigrations(other);
    const truncated = japanesePack.slice(0, Math.floor(japanesePack.length / 2));
    const overwritten = japanesePack.slice();
    overwritten.fill(0x41, 100);
    const withoutIndex = japanesePack.slice();
    // The same length, so the file itself stays intact.
    const name = new TextEncoder().encode('idx_entries_reading');
    for (let at = 0; at < withoutIndex.length - name.length; at += 1) {
      if (name.every((byte, index) => withoutIndex[at + index] === byte)) withoutIndex[at] = 0x78;
    }
    for (const [filename, bytes] of [
      ['text.db', new TextEncoder().encode('SQLite format 4 is not a thing'.repeat(9))],
      ['empty.db', new Uint8Array()],
      ['truncated.db', truncated],
      ['overwritten.db', overwritten],
      ['no-index.db', withoutIndex],
    ] as const) {
      expect(await add(filename, bytes)).toEqual({ status: 'failed', reason: 'invalid', filename });
    }
    await other.close();
    expect(files()).toEqual(['dicts/en-test.db']);
    expect((await listStored()).map(({ id }) => id)).toEqual(['en-test']);
    expect(InThreadDictionaryClient.openPacks).toEqual([]);
  });

  it('refuses a database with other tables', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const { mkdtemp, readFile, rm } = await import('node:fs/promises');
    const folder = await mkdtemp('/tmp/kanso-other-');
    const other = new DatabaseSync(`${folder}/other.db`);
    other.exec('CREATE TABLE dict_meta (key TEXT, value TEXT)');
    other.exec('CREATE TABLE entries (word TEXT)');
    other.exec('CREATE INDEX idx_entries_headword ON entries(word)');
    other.exec('CREATE INDEX idx_entries_reading ON entries(word)');
    other.exec("INSERT INTO entries VALUES ('x')");
    other.close();
    const bytes = new Uint8Array(await readFile(`${folder}/other.db`));
    await rm(folder, { recursive: true });
    expect(await add('other.db', bytes)).toMatchObject({ status: 'failed', reason: 'invalid' });
    expect(files()).toEqual([]);
  });

  it('replaces an older version in its place, even while that is in use', async () => {
    await addBoth();
    expect((await lookUp({ text: 'harbour' })).entries).toHaveLength(1);
    const update = await buildPack({ ...ENGLISH_META, version: '2' }, [
      { headword: 'harbour', reading: '', pos: '', glosses: ['new meaning'], rank: 1 },
    ]);
    expect(await add('newer.db', update)).toMatchObject({ isUpdate: true });
    expect((await listStored()).map(({ id, version }) => [id, version])).toEqual([
      ['en-test', '2'],
      ['jmdict-test', '2026-01-02'],
    ]);
    expect((await lookUp({ text: 'harbour' })).entries[0]?.glosses).toEqual(['new meaning']);
    expect(files()).toHaveLength(2);
  });

  it('adds the file that the reader picks, or nothing', async () => {
    expect(await service.importPickedPack()).toEqual({ status: 'cancelled' });
    adapters.fileSystem.nextDictionary = { name: 'dict_en-test.db', bytes: englishPack };
    expect(await service.importPickedPack()).toMatchObject({ status: 'imported' });
  });

  it('does not list a pack that could not be stored', async () => {
    const execute = vi.spyOn(db, 'execute').mockRejectedValue(new Error('disk full'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await add('x.db', englishPack)).toMatchObject({ reason: 'not-saved' });
    execute.mockRestore();
    expect(files()).toEqual([]);
    expect(await service.listPacks()).toEqual([]);
  });
});

describe('downloading packs', () => {
  it('uses the same checks, and reports how far it is', async () => {
    adapters.http.download.mockImplementation(async (_url, appFile, onProgress) => {
      onProgress(10, englishPack.length);
      await adapters.fileSystem.writeAppFile(appFile, englishPack);
    });
    const onProgress = vi.fn();
    const result = await service.importPackFromUrl(' example.org/files/dict%20en.db ', onProgress);
    expect(result).toMatchObject({ status: 'imported', pack: { id: 'en-test' } });
    expect(adapters.http.download.mock.calls[0]?.[0]).toEqual({
      url: 'https://example.org/files/dict%20en.db',
    });
    expect(onProgress).toHaveBeenCalledWith(10, englishPack.length);
    expect(files()).toEqual(['dicts/en-test.db']);
  });

  it('says why it did not work', async () => {
    expect(await service.importPackFromUrl('not an address')).toMatchObject({
      reason: 'no-address',
    });
    expect(adapters.http.download).not.toHaveBeenCalled();
    adapters.http.download.mockRejectedValue(new HttpError('not-found'));
    expect(await service.importPackFromUrl('https://example.org/a.db')).toEqual({
      status: 'failed',
      reason: 'not-found',
      filename: 'a.db',
    });
    // For example the page of a website instead of the file.
    adapters.http.download.mockImplementation(async (_url, appFile) => {
      await adapters.fileSystem.writeAppFile(appFile, new TextEncoder().encode('<!DOCTYPE html>'));
    });
    expect(await service.importPackFromUrl('https://example.org/')).toEqual({
      status: 'failed',
      reason: 'invalid',
      filename: 'example.org',
    });
    expect(files()).toEqual([]);
  });

  it('never happens by itself', async () => {
    await addBoth();
    await lookUp({ text: '食べる' });
    await service.release();
    expect(adapters.http.download).not.toHaveBeenCalled();
    expect(adapters.http.post).not.toHaveBeenCalled();
  });
});

describe('looking up words', () => {
  it('says if there is no dictionary, or none that is turned on', async () => {
    expect(await service.lookupWord({ text: '食べる' })).toEqual({ state: 'no-packs' });
    await add('dict_jmdict-test.db', japanesePack);
    await service.togglePack('jmdict-test', false);
    expect(await service.lookupWord({ text: '食べる' })).toEqual({ state: 'packs-off' });
    expect((await listStored())[0]?.enabled).toBe(false);
    // Nobody should wait for the analyzer without a reason.
    expect(analyze).not.toHaveBeenCalled();
    await service.togglePack('jmdict-test', true);
    expect((await lookUp({ text: '食べる' })).entries).toHaveLength(1);
  });

  it('finds the dictionary form of an inflected word, and explains its kanji', async () => {
    await addBoth();
    const result = await lookUp(inSentence('昨日は何も食べられなかった。', '食べられなかった'));
    expect(result).toMatchObject({ query: '食べる', deconjugatedFrom: '食べられなかった' });
    expect(result.entries).toEqual([
      {
        headword: '食べる',
        reading: 'たべる',
        otherSpellings: [],
        partOfSpeech: 'Ichidan verb, transitive verb',
        glosses: ['to eat', 'to live on (e.g. a salary); to live off'],
        frequencyRank: 1000,
        packName: 'Japanese Test',
      },
    ]);
    expect(result.kanji).toEqual([
      {
        literal: '食',
        onyomi: ['ショク', 'ジキ'],
        kunyomi: ['く.う', 'た.べる'],
        meanings: ['eat', 'food'],
        strokeCount: 9,
        formerJlptLevel: 4,
        grade: 2,
      },
    ]);
  });

  it.each([
    ['学校へ行く。', '行', '行く', 'to go'],
    ['式を行う。', '行', '行う', 'to perform; to carry out'],
    ['転生して旅立つ。', '転生して', '転生', 'reincarnation'],
    ['日本語を勉強する。', '勉強', '勉強', 'study'],
    ['何をしますか。', 'しますか', 'する', 'to do'],
  ])('uses the sentence: in %s, %s is %s', async (sentence, text, headword, gloss) => {
    await add('dict_jmdict-test.db', japanesePack);
    const [entry] = (await lookUp(inSentence(sentence, text))).entries;
    expect([entry?.headword, entry?.glosses[0]]).toEqual([headword, gloss]);
  });

  it('works without a sentence, and for words that nobody knows', async () => {
    await add('dict_jmdict-test.db', japanesePack);
    expect(await lookUp({ text: '転生' })).toMatchObject({
      query: '転生',
      kanji: [{ literal: '転' }, { literal: '生' }],
    });
    const unknown = await lookUp({ text: '食魔' });
    expect(unknown).toMatchObject({ query: '食魔', entries: [], kanji: [{ literal: '食' }] });
    expect(unknown).not.toHaveProperty('deconjugatedFrom');
  });

  it('does not bother the analyzer with other languages', async () => {
    await addBoth();
    const { entries, kanji } = await lookUp({ text: 'Harbour’s', languageHint: 'en-GB' });
    expect(entries).toMatchObject([{ headword: 'harbour', packName: 'English Test' }]);
    expect(kanji).toEqual([]);
    expect((await lookUp({ text: 'QUIET', languageHint: 'en' })).entries).toHaveLength(1);
    // In a Chinese book, Japanese grammar would only mislead.
    await lookUp({ text: '食', languageHint: 'zh' });
    expect(analyze).not.toHaveBeenCalled();
  });

  it('asks the dictionary for the language of the text first', async () => {
    const both = [{ headword: '食べる', reading: 'たべる', pos: '', glosses: ['essen'], rank: 1 }];
    await add('a.db', await buildPack({ ...ENGLISH_META, id: 'a', name: 'Other' }, both));
    await add('dict_jmdict-test.db', japanesePack);
    const { entries } = await lookUp({ text: '食べる' });
    expect(entries.map(({ packName }) => packName)).toEqual(['Japanese Test', 'Other']);
  });

  it('still answers if the analyzer or one of the packs does not work', async () => {
    await addBoth();
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    analyze.mockRejectedValueOnce(new Error('no memory'));
    expect((await lookUp({ text: '食べる' })).entries).toHaveLength(1);
    await service.release();
    adapters.fileSystem.files.delete('dicts/en-test.db');
    expect((await lookUp({ text: '食べる' })).entries).toHaveLength(1);
    expect(report).toHaveBeenCalledTimes(2);

    await service.release();
    adapters.fileSystem.files.clear();
    await expect(lookUp({ text: '食べる' })).rejects.toThrow('No dictionary pack could be read');
  });

  it('takes less than 20 ms in a pack of realistic size', async () => {
    function* manyWords() {
      for (let index = 0; index < 200_000; index += 1) {
        const headword = `語${index}`;
        yield { headword, reading: `ご${index}`, pos: 'noun', glosses: ['a word'], rank: index };
      }
      yield { headword: '食べる', reading: 'たべる', pos: 'verb', glosses: ['to eat'], rank: 1 };
    }
    await add('large.db', await buildPack({ ...ENGLISH_META, id: 'large' }, manyWords()));
    await add('dict_jmdict-test.db', japanesePack);
    const query = inSentence('昨日は何も食べられなかった。', '食べられなかった');
    // Opens the packs, which happens once for each book.
    await lookUp(query);
    const times = [];
    for (let round = 0; round < 25; round += 1) {
      const start = performance.now();
      const { entries } = await lookUp(query);
      times.push(performance.now() - start);
      expect(entries).toHaveLength(2);
    }
    times.sort((a, b) => a - b);
    expect(times[12]).toBeLessThan(20);
  });
});

describe('open packs', () => {
  it('are opened by the first question, and only once', async () => {
    await addBoth();
    expect(InThreadDictionaryClient.openPacks).toEqual([]);
    adapters.fileSystem.reads.length = 0;
    await Promise.all([lookUp({ text: '食べる' }), lookUp({ text: '行く' })]);
    await lookUp({ text: '勉強' });
    expect(adapters.fileSystem.reads.sort()).toEqual(['dicts/en-test.db', 'dicts/jmdict-test.db']);
    await service.release();
    expect(InThreadDictionaryClient.openPacks).toEqual([]);
    expect((await lookUp({ text: '勉強' })).entries).toHaveLength(1);
  });

  it('are closed before they are deleted', async () => {
    await addBoth();
    await lookUp({ text: '食べる' });
    await service.deletePack('jmdict-test');
    expect(InThreadDictionaryClient.openPacks).toEqual(['en-test']);
    expect(files()).toEqual(['dicts/en-test.db']);
    expect((await listStored()).map(({ id }) => id)).toEqual(['en-test']);
    expect((await lookUp({ text: '食べる' })).entries).toEqual([]);
  });

  it('cannot be written to', async () => {
    await add('dict_en-test.db', englishPack);
    const { dictionaries } = adapters;
    await expect(dictionaries.query('en-test', 'DELETE FROM entries')).rejects.toThrow(/readonly/i);
    await expect(dictionaries.query('en-test', 'SELECT 1; SELECT 2')).rejects.toThrow();
    expect(await dictionaries.query('en-test', 'SELECT COUNT(*) AS n FROM entries')).toEqual([
      { n: 4 },
    ]);
  });
});
