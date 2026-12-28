import { describe, expect, it } from 'vitest';
import {
  DICTIONARY_CATALOG,
  downloadSizeOf,
  findRecommendedPacksForLanguage,
  parseFreedictCatalog,
  primaryLanguage,
} from '@/core/dictionary-catalog';
import {
  DICTIONARY_SOURCES,
  relayPathOf,
  relayPattern,
  withoutRelay,
} from '@/core/dictionary-sources';

const idsFor = (language: string, installed: string[] = []) =>
  findRecommendedPacksForLanguage(
    language,
    installed.map((of) => ({ language: of })),
  ).map(({ id }) => id);

describe('recommended dictionaries', () => {
  it.each([
    ['en-US', 'english-wordnet'],
    ['EN', 'english-wordnet'],
    ['eng', 'english-wordnet'],
    ['en_GB', 'english-wordnet'],
    ['ja-JP', 'jmdict-en'],
    ['jpn', 'jmdict-en'],
    ['de', 'freedict-deu-eng'],
    ['de-DE', 'freedict-deu-eng'],
    ['ger', 'freedict-deu-eng'],
    ['fr-CA', 'freedict-fra-eng'],
    ['es-419', 'freedict-spa-eng'],
  ])('knows one for %s', (language, id) => {
    expect(idsFor(language)[0]).toBe(id);
  });

  it.each(['', 'und', 'unknown', 'mul', 'pl', 'zh-Hant', 'no language', '…'])(
    'has none for “%s”',
    (language) => {
      expect(idsFor(language)).toEqual([]);
    },
  );

  it('suggests nothing for a language that already has one', () => {
    expect(idsFor('en-US', ['en'])).toEqual([]);
    expect(idsFor('de', ['de-AT'])).toEqual([]);
    expect(idsFor('ja', ['en', ''])).toEqual(['jmdict-en']);
  });

  it('uses the catalog that it gets', () => {
    expect(findRecommendedPacksForLanguage('en', [], [])).toEqual([]);
  });
});

describe('the catalog', () => {
  it('has a licence and a size for everything in it', () => {
    expect(new Set(DICTIONARY_CATALOG.map(({ id }) => id)).size).toBe(DICTIONARY_CATALOG.length);
    for (const pack of DICTIONARY_CATALOG) {
      expect(pack.license, pack.name).toMatch(/^(CC|GPL) /);
      expect(primaryLanguage(pack.language)).toBe(pack.language);
    }
    const japanese = DICTIONARY_CATALOG.find(({ language }) => language === 'ja');
    expect(japanese && downloadSizeOf(japanese)).toBe(12_139_800);
  });

  it('only downloads encrypted, and only what the desktop app can reach', () => {
    for (const { url } of DICTIONARY_CATALOG.flatMap(({ files }) => files)) {
      expect(url).toMatch(/^https:/);
      expect(relayPathOf(url), url).not.toBeNull();
    }
  });
});

describe('the list of FreeDict', () => {
  const release = (pair: string, version: string, platform = 'src') => ({
    URL: `https://download.freedict.org/dictionaries/${pair}/${version}/freedict-${pair}-${version}.${platform}.tar.xz`,
    checksum: 'abc',
    date: '2026-01-02',
    platform,
    size: '12345',
    version,
  });
  const dictionary = {
    name: 'pol-eng',
    edition: '1.0',
    headwords: '8732',
    status: 'stable',
    releases: [release('pol-eng', '1.0', 'dictd'), release('pol-eng', '1.0')],
  };

  it('becomes packs, sorted by name', () => {
    const packs = parseFreedictCatalog([
      dictionary,
      { ...dictionary, name: 'cym-eng', releases: [release('cym-eng', '0.2')] },
    ]);
    expect(packs.map(({ name }) => name)).toEqual(['Polish – English', 'Welsh – English']);
    expect(packs[0]).toEqual({
      id: 'freedict-pol-eng',
      name: 'Polish – English',
      language: 'pl',
      format: 'freedict',
      files: [{ url: release('pol-eng', '1.0').URL, size: 12_345 }],
      wordCount: 8732,
      version: '1.0',
      publisher: 'FreeDict',
      license: '',
      attribution: '',
    });
  });

  it('drops what is no dictionary, or would come from somewhere else', () => {
    const elsewhere = {
      ...release('pol-eng', '1.0'),
      URL: 'https://example.org/dictionaries/pol-eng/1.0/freedict-pol-eng-1.0.src.tar.xz',
    };
    // The real list ends with something like the first one.
    const useless = [
      { software: { tools: {} } },
      null,
      { ...dictionary, name: '../../etc' },
      { ...dictionary, headwords: 'many' },
      { ...dictionary, releases: [release('pol-eng', '1.0', 'dictd')] },
      { ...dictionary, releases: [elsewhere] },
    ];
    expect(parseFreedictCatalog(useless)).toEqual([]);
    expect(parseFreedictCatalog([...useless, dictionary])).toHaveLength(1);
    expect(() => parseFreedictCatalog({ message: 'moved' })).toThrow();
  });
});

describe('downloading through Kanso’s own server', () => {
  const patterns = DICTIONARY_SOURCES.map((source) => new RegExp(relayPattern(source)));

  it('is possible for the dictionaries', () => {
    const url =
      'https://download.freedict.org/dictionaries/epo-eng/2024.10.06%2Bfd1/freedict-epo-eng-2024.10.06%2Bfd1.src.tar.xz';
    const path = relayPathOf(url) ?? '';
    expect(path).toBe(url.replace('https://', '/relay/dictionary/'));
    const [source] = DICTIONARY_SOURCES.filter((_, index) => patterns[index]?.test(path));
    expect(source && `https://${source.host}${withoutRelay(path, source)}`).toBe(url);
  });

  it.each([
    'https://en-word.net/',
    'https://en-word.net/downloads/english-wordnet-2026-json.zip?x=1',
    'https://en-word.net/downloads/../secret/english-wordnet-2026-json.zip',
    'https://en-wordxnet/downloads/english-wordnet-2026-json.zip',
    'https://example.org/https://en-word.net/downloads/english-wordnet-2026-json.zip',
    'https://www.edrdg.org/pub/Nihongo/JMdict_e.gz/../../x',
    'https://ftp.edrdg.org/pub/Nihongo/JMdict_e.gz',
    'https://download.freedict.org/dictionaries/deu-eng/../freedict-deu-eng-1.src.tar.xz',
    'https://download.freedict.org/dictionaries/deu-eng/1/freedict-deu-eng-1.dictd.tar.xz',
  ])('is not possible for %s', (url) => {
    expect(relayPathOf(url)).toBeNull();
    const path = url.replace('https://', '/relay/dictionary/');
    expect(patterns.some((pattern) => pattern.test(path))).toBe(false);
  });
});
