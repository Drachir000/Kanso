import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import { MemoryDatabase } from '@/adapters/database/web-db';
import { HttpError } from '@/adapters/http/types';
import { DICTIONARY_CATALOG } from '@/core/dictionary-catalog';
import { DictionaryService, type InstallProgress } from '@/services/dictionary-service';
import {
  buildFreedictArchive,
  buildJmdictFiles,
  buildWordnetZip,
  POLISH_TAR_XZ,
} from '../fixtures/dictionary-sources';
import { buildEnglishPack } from '../fixtures/synthetic-dictionary';
import { createZip } from '../fixtures/zip';
import { InThreadDictBuilderWorker } from '../helpers/in-thread-dict-builder-worker';
import { createTestAdapters, type TestAdapters } from '../helpers/test-adapters';

/*
 * From the files of a server to an answer, with the code of the real worker, the real SQLite and the
 * real libarchive. Only the network and the threads are missing.
 */

const current = vi.hoisted((): { adapters: unknown } => ({ adapters: undefined }));
vi.mock('@/adapters', () => ({ getAdapters: () => current.adapters }));

const ENGLISH = 'english-wordnet';
const JAPANESE = 'jmdict-en';
const GERMAN = 'freedict-deu-eng';

const urlsOf = (packId: string) =>
  DICTIONARY_CATALOG.find(({ id }) => id === packId)?.files.map(({ url }) => url) ?? [];

let db: MemoryDatabase;
let adapters: TestAdapters;
let service: DictionaryService;
/** What the servers have, by address. */
let online: Map<string, Uint8Array>;

const publish = (packId: string, files: Uint8Array[]) =>
  urlsOf(packId).forEach((url, index) => online.set(url, files[index] ?? new Uint8Array()));

beforeEach(async () => {
  vi.stubGlobal('Worker', InThreadDictBuilderWorker);
  InThreadDictBuilderWorker.reset();
  db = new MemoryDatabase();
  await db.init();
  await runMigrations(db);
  adapters = createTestAdapters(db);
  current.adapters = adapters;
  service = new DictionaryService({ analyzeSelection: () => Promise.resolve(null) });
  online = new Map();
  publish(ENGLISH, [buildWordnetZip()]);
  publish(JAPANESE, buildJmdictFiles());
  publish(GERMAN, [buildFreedictArchive()]);
  adapters.http.download.mockImplementation(async ({ url }, appFile, onProgress, signal) => {
    const bytes = online.get(url);
    if (!bytes) throw new HttpError('not-found');
    onProgress(1, bytes.length);
    // The real ones notice that between two pieces.
    signal?.throwIfAborted();
    onProgress(bytes.length, bytes.length);
    await adapters.fileSystem.writeAppFile(appFile, bytes.slice());
  });
});

afterEach(async () => {
  await adapters.dictionaries.release();
  await db.close();
  vi.unstubAllGlobals();
});

const files = () => [...adapters.fileSystem.files.keys()].sort();
const listIds = async () => (await service.listPacks()).map(({ id }) => id);

async function lookUp(text: string, languageHint: string) {
  const result = await service.lookupWord({ text, languageHint });
  if (result.state !== 'ready') throw new Error(`No answer: ${result.state}`);
  const { query, deconjugatedFrom, entries, kanji } = result;
  return {
    query,
    deconjugatedFrom,
    kanji,
    entries: entries.map(({ headword, partOfSpeech, glosses }) =>
      [headword, partOfSpeech, ...glosses].join(' | '),
    ),
  };
}

describe('installing a dictionary with one tap', () => {
  it('works for English, and reports how far it is', async () => {
    const steps: InstallProgress[] = [];
    const result = await service.installCatalogPack(ENGLISH, {
      onProgress: (progress) => steps.push(progress),
    });
    expect(result).toMatchObject({
      status: 'imported',
      isUpdate: false,
      pack: {
        id: ENGLISH,
        name: 'Open English WordNet',
        language: 'en',
        version: '2026',
        entryCount: 10,
        kanjiCount: 0,
      },
    });
    expect((await lookUp('Harbour', 'en-GB')).entries).toEqual([
      'harbour | noun | a place where ships are safe | any place of comfort',
      'harbour | verb | keep in one’s mind',
    ]);

    const phases = steps.map(({ phase }) => phase);
    expect(phases.filter((phase, index) => phase !== phases[index - 1])).toEqual([
      'downloading',
      'unpacking',
      'compiling',
      'saving',
    ]);
    const fractions = steps.flatMap(({ phase, fraction }) =>
      phase === 'compiling' && fraction !== null ? [fraction] : [],
    );
    expect(fractions.length).toBeGreaterThan(3);
    expect(fractions).toEqual(fractions.toSorted((a, b) => a - b));
    expect(Math.max(...fractions)).toBeLessThanOrEqual(1);

    // Only the pack itself is left, and no worker.
    expect(files()).toEqual([`dicts/${ENGLISH}.db`]);
    expect(InThreadDictBuilderWorker.instances.map(({ isTerminated }) => isTerminated)).toEqual([
      true,
    ]);
  });

  it('works for Japanese, which comes from two files', async () => {
    expect(await service.installCatalogPack(JAPANESE)).toMatchObject({
      status: 'imported',
      pack: { id: JAPANESE, language: 'ja', version: '2026-01-02', entryCount: 17, kanjiCount: 5 },
    });
    const { entries, kanji } = await lookUp('食べる', 'ja');
    expect(entries).toEqual([
      '食べる | Ichidan verb, transitive verb | to eat | to live on (e.g. a salary); to live off',
    ]);
    expect(kanji).toMatchObject([{ literal: '食', meanings: ['eat', 'food'], strokeCount: 9 }]);
    expect(adapters.http.download.mock.calls.map(([{ url }]) => url)).toEqual(urlsOf(JAPANESE));
  });

  it('works for a dictionary of FreeDict, which names its authors itself', async () => {
    const result = await service.installCatalogPack(GERMAN);
    expect(result).toMatchObject({
      pack: { id: GERMAN, name: 'German – English', language: 'de', version: '1.9-fd1' },
    });
    expect(result.status === 'imported' && result.pack.attribution).toMatch(
      /^German - English Test dictionary\. Copyright .* Test License\.$/,
    );
    expect((await lookUp('Haus', 'de')).entries).toEqual([
      'Haus | noun, neuter | house; home | dynasty',
    ]);
    // The other files in the archive are none of the dictionary.
    expect((await lookUp('wrong', 'de')).entries).toEqual([]);
  });

  it('makes packs exactly as they are described in SPEC.md', async () => {
    await service.installCatalogPack(JAPANESE);
    const spec = readFileSync(new URL('../../SPEC.md', import.meta.url), 'utf8');
    const section = spec.split('### Offline Dictionary SQLite Schema')[1] ?? '';
    const canonical = (sql: string) =>
      sql
        .replaceAll(/--.*$/gm, '')
        .replaceAll('IF NOT EXISTS ', '')
        .replaceAll(/\s+/g, ' ')
        .replaceAll(/\s*([(),])\s*/g, '$1')
        .trim();
    const expected = canonical(/```sql\n([\s\S]*?)```/.exec(section)?.[1] ?? '')
      .split(';')
      .map((statement) => statement.trim())
      .filter((statement) => statement !== '');
    const objects = await adapters.dictionaries.query<{ sql: string }>(
      JAPANESE,
      'SELECT sql FROM sqlite_master WHERE sql IS NOT NULL',
    );
    expect(expected).toHaveLength(5);
    expect(objects.map(({ sql }) => canonical(sql)).sort()).toEqual(expected.sort());

    const facts = await adapters.dictionaries.query<{ key: string; value: string }>(
      JAPANESE,
      'SELECT key, value FROM dict_meta',
    );
    expect(Object.fromEntries(facts.map(({ key, value }) => [key, value]))).toEqual({
      id: JAPANESE,
      name: 'JMdict (Japanese – English)',
      language: 'ja',
      version: '2026-01-02',
      attribution: expect.stringContaining('edrdg.org') as string,
      source: urlsOf(JAPANESE).join(' '),
      entry_count: '17',
      kanji_count: '5',
    });
  });

  it('replaces an older version in its place', async () => {
    await service.importPackFile({ name: 'x.db', bytes: await buildEnglishPack({ id: ENGLISH }) });
    await service.installCatalogPack(JAPANESE);
    expect(await service.installCatalogPack(ENGLISH)).toMatchObject({ isUpdate: true });
    expect(await listIds()).toEqual([ENGLISH, JAPANESE]);
  });
});

describe('English words in their sentence', () => {
  beforeEach(async () => {
    await service.installCatalogPack(ENGLISH);
  });

  it.each([
    ['walked', 'walk'],
    ['harbours', 'harbour'],
    ['lighthouses', 'lighthouse'],
    ['Going', 'go'],
    ['went', 'go'],
    ['Children', 'child'],
    ['children’s', 'child'],
    ['taller', 'tall'],
  ])('finds %s as %s, and says so', async (text, word) => {
    const { query, deconjugatedFrom, entries } = await lookUp(text, 'en');
    expect({ query, deconjugatedFrom }).toEqual({ query: word, deconjugatedFrom: text });
    expect(entries[0]).toMatch(new RegExp(`^${word} \\|`));
    // Many books do not say which language they are in.
    expect((await lookUp(text, '')).entries).toEqual(entries);
  });

  it('shows the word itself first if it is one', async () => {
    const { query, deconjugatedFrom, entries } = await lookUp('left', 'en');
    expect({ query, deconjugatedFrom }).toEqual({ query: 'left', deconjugatedFrom: undefined });
    expect(entries.map((entry) => entry.split(' | ').slice(0, 2).join(' '))).toEqual([
      'left adjective',
      'left noun',
      'leave verb',
    ]);
  });

  it('does not treat other languages like English', async () => {
    expect((await lookUp('walked', 'de')).entries).toEqual([]);
    expect(await lookUp('blarged', 'en')).toMatchObject({ query: 'blarged', entries: [] });
  });
});

describe('if it does not work', () => {
  const expectNothingLeft = async () => {
    expect(files()).toEqual([]);
    expect(await listIds()).toEqual([]);
    expect(InThreadDictBuilderWorker.instances.every(({ isTerminated }) => isTerminated)).toBe(
      true,
    );
  };

  it.each(['downloading', 'unpacking', 'compiling', 'saving'] as const)(
    'can be cancelled while it is %s',
    async (phase) => {
      const controller = new AbortController();
      const result = await service.installCatalogPack(JAPANESE, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (progress.phase === phase) controller.abort();
        },
      });
      expect(result).toEqual({ status: 'cancelled' });
      await expectNothingLeft();
      expect(InThreadDictBuilderWorker.instances).toHaveLength(phase === 'downloading' ? 0 : 1);
      // The next attempt starts from the beginning.
      expect(await service.installCatalogPack(JAPANESE)).toMatchObject({ status: 'imported' });
    },
  );

  it('can be cancelled until the pack is in its place', async () => {
    const controller = new AbortController();
    const { dictionaries } = adapters;
    const stage = dictionaries.stage.bind(dictionaries);
    vi.spyOn(dictionaries, 'stage').mockImplementation(async (appFile) => {
      const staged = await stage(appFile);
      controller.abort();
      return staged;
    });
    const { signal } = controller;
    expect(await service.installCatalogPack(ENGLISH, { signal })).toEqual({ status: 'cancelled' });
    await expectNothingLeft();
  });

  it('is cancelled right away if nobody wants it any more', async () => {
    const signal = AbortSignal.abort();
    expect(await service.installCatalogPack(ENGLISH, { signal })).toEqual({ status: 'cancelled' });
    expect(adapters.http.download).not.toHaveBeenCalled();
  });

  const cut = (bytes: Uint8Array, share = 0.6) => bytes.slice(0, Math.floor(bytes.length * share));
  const page = new TextEncoder().encode('<!doctype html><title>Moved</title>');
  it.each<[string, string, () => Uint8Array[]]>([
    ['a ZIP file that ends too early', ENGLISH, () => [cut(buildWordnetZip())]],
    ['a page instead of a ZIP file', ENGLISH, () => [page]],
    ['a ZIP file without words', ENGLISH, () => [createZip([{ name: 'a.json', data: '{}' }])]],
    [
      'a ZIP file with broken JSON',
      ENGLISH,
      () => [createZip([{ name: 'entries-a.json', data: '{"a": ' }])],
    ],
    ['a gzip file that ends too early', JAPANESE, () => [cut(buildJmdictFiles()[0] ?? page), page]],
    ['a page instead of a gzip file', JAPANESE, () => [page, page]],
    ['a second file that is damaged', JAPANESE, () => [buildJmdictFiles()[0] ?? page, page]],
    ['an archive that ends too early', GERMAN, () => [cut(buildFreedictArchive())]],
    ['a page instead of an archive', GERMAN, () => [page]],
  ])('leaves nothing behind after %s', async (_, packId, build) => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    publish(packId, build());
    expect(await service.installCatalogPack(packId)).toMatchObject({
      status: 'failed',
      reason: 'not-built',
    });
    expect(report).toHaveBeenCalledOnce();
    await expectNothingLeft();
  });

  it('keeps the version that is already there', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await service.installCatalogPack(ENGLISH);
    publish(ENGLISH, [page]);
    expect(await service.installCatalogPack(ENGLISH)).toMatchObject({ status: 'failed' });
    expect((await lookUp('harbour', 'en')).entries).toHaveLength(2);
  });

  it.each(['unreachable', 'blocked', 'timeout', 'not-found'] as const)(
    'says that the server was %s',
    async (reason) => {
      adapters.http.download.mockRejectedValueOnce(new HttpError(reason));
      expect(await service.installCatalogPack(ENGLISH)).toMatchObject({ status: 'failed', reason });
      await expectNothingLeft();
    },
  );

  it('says that there is no space', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const write = adapters.fileSystem.writeAppFile.bind(adapters.fileSystem);
    vi.spyOn(adapters.fileSystem, 'writeAppFile').mockImplementation((path, bytes) =>
      path === 'incoming/dictionary.db' ? Promise.reject(new Error('full')) : write(path, bytes),
    );
    expect(await service.installCatalogPack(ENGLISH)).toMatchObject({ reason: 'not-saved' });
    await expectNothingLeft();
  });

  it('does not suffer from a book that is closed meanwhile', async () => {
    await service.installCatalogPack(ENGLISH);
    await lookUp('harbour', 'en');
    let closing: Promise<void> | undefined;
    const { dictionaries } = adapters;
    const stage = dictionaries.stage.bind(dictionaries);
    vi.spyOn(dictionaries, 'stage').mockImplementation((appFile) => {
      closing = service.release();
      return stage(appFile);
    });
    expect(await service.installCatalogPack(JAPANESE)).toMatchObject({ status: 'imported' });
    await closing;
    expect((await lookUp('harbour', 'en')).entries).toHaveLength(2);
  });
});

describe('dictionaries for more languages', () => {
  const LIST = 'https://freedict.org/freedict-database.json';
  const release = (pair: string, version: string) => ({
    URL: `https://download.freedict.org/dictionaries/${pair}/${version}/freedict-${pair}-${version}.src.tar.xz`,
    platform: 'src',
    size: '740',
    version,
  });
  const list = (...pairs: [pair: string, version: string][]) => ({
    status: 200,
    body: JSON.stringify(
      pairs.map(([name, version]) => ({
        name,
        headwords: '2',
        releases: [release(name, version)],
      })),
    ),
  });

  it('are only asked for when somebody wants to see them, and once', async () => {
    await service.installCatalogPack(ENGLISH);
    await lookUp('harbour', 'pl');
    expect(adapters.http.get).not.toHaveBeenCalled();

    adapters.http.get.mockRejectedValueOnce(new HttpError('unreachable'));
    await expect(service.fetchMoreCatalogPacks()).rejects.toThrow('unreachable');
    adapters.http.get.mockResolvedValue(list(['pol-eng', '0.1'], ['deu-eng', '1.9-fd1']));
    // The app has the second one in its own catalog.
    expect((await service.fetchMoreCatalogPacks()).map(({ id }) => id)).toEqual([
      'freedict-pol-eng',
    ]);
    await service.fetchMoreCatalogPacks();
    expect(adapters.http.get.mock.calls).toEqual([[{ url: LIST }], [{ url: LIST }]]);
  });

  it('can be installed, from the format that FreeDict uses', async () => {
    adapters.http.get.mockResolvedValue(list(['pol-eng', '0.1']));
    await expect(service.installCatalogPack('freedict-pol-eng')).rejects.toThrow('no dictionary');
    await service.fetchMoreCatalogPacks();
    online.set(release('pol-eng', '0.1').URL, POLISH_TAR_XZ);
    expect(await service.installCatalogPack('freedict-pol-eng')).toMatchObject({
      pack: { name: 'Polish – English', language: 'pl', entryCount: 2 },
    });
    expect((await lookUp('łódź', 'pl-PL')).entries).toEqual(['łódź | noun | boat']);
  });

  it('may include a newer version of a known one', async () => {
    adapters.http.get.mockResolvedValue(list(['deu-eng', '2.0']));
    expect(await service.fetchMoreCatalogPacks()).toHaveLength(1);
    online.set(release('deu-eng', '2.0').URL, buildFreedictArchive());
    expect(await service.installCatalogPack(GERMAN)).toMatchObject({ pack: { version: '2.0' } });
  });
});

describe('the dictionary that is missing', () => {
  const gapFor = (text: string, languageHint: string) => service.findGap({ text, languageHint });

  it('is the one for the language of the book', async () => {
    expect(await gapFor('harbour', 'en-US')).toMatchObject({
      state: 'missing',
      language: 'en',
      pack: { id: ENGLISH },
    });
    expect(await gapFor('Hafen', 'ger')).toMatchObject({ language: 'de', pack: { id: GERMAN } });
    expect(await gapFor('morze', 'pl')).toEqual({ state: 'missing', language: 'pl', pack: null });
    expect(await gapFor('harbour', '')).toBeNull();
    expect(await gapFor('harbour', 'und')).toBeNull();
  });

  it('is the Japanese one for Japanese words in any book but a Chinese one', async () => {
    expect(await gapFor('食べる', 'en')).toMatchObject({ language: 'ja', pack: { id: JAPANESE } });
    expect(await gapFor('食べる', '')).toMatchObject({ language: 'ja' });
    expect(await gapFor('食', 'zh-Hant')).toEqual({ state: 'missing', language: 'zh', pack: null });
  });

  it('is not missing if it is installed', async () => {
    await service.installCatalogPack(ENGLISH);
    expect(await gapFor('blarged', 'en')).toBeNull();
    expect(await gapFor('食べる', 'en')).toMatchObject({ language: 'ja' });
    await service.togglePack(ENGLISH, false);
    expect(await gapFor('harbour', 'en')).toEqual({ state: 'turned-off', language: 'en' });
  });
});
