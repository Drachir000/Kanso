import { describe, expect, it } from 'vitest';
import { ElementCutter } from '@/core/element-cutter';
import { FreedictReader } from '@/core/freedict';
import { JmdictReader, KanjidicReader, parseJmdict, parseKanjidic } from '@/core/jmdict';
import { WordnetReader, wordnetFileKind } from '@/core/wordnet';
import { FREEDICT_XML, wordnetFile } from '../fixtures/dictionary-sources';
import { JMDICT_XML, KANJIDIC_XML } from '../fixtures/synthetic-dictionary';

/** Reads a text in pieces of the same length. */
function readIn<T>(length: number, text: string, read: (piece: string) => Iterable<T>): T[] {
  const all: T[] = [];
  for (let at = 0; at < text.length; at += length) all.push(...read(text.slice(at, at + length)));
  return all;
}

describe('files that arrive in pieces', () => {
  // Some of these end inside of a tag, an entity or a comment.
  it.each([1, 7, 100, 1000])('have the same content in pieces of %i characters', (length) => {
    const jmdict = new JmdictReader();
    expect(readIn(length, JMDICT_XML, (piece) => jmdict.read(piece))).toEqual([
      ...parseJmdict(JMDICT_XML),
    ]);
    expect(jmdict.version).toBe('2026-01-02');

    const kanjidic = new KanjidicReader();
    expect(readIn(length, KANJIDIC_XML, (piece) => kanjidic.read(piece))).toEqual([
      ...parseKanjidic(KANJIDIC_XML),
    ]);

    const freedict = new FreedictReader();
    expect(readIn(length, FREEDICT_XML, (piece) => freedict.read(piece))).toEqual([
      ...new FreedictReader().read(FREEDICT_XML),
    ]);
  });

  it('may contain elements with a similar name', () => {
    const cutter = new ElementCutter('entry');
    expect([
      ...cutter.push('<a/><entryFree>no</entryFree><entry\nid="1">yes</entry><entry>'),
    ]).toEqual(['<entry\nid="1">yes</entry>']);
    expect(cutter.head).toBe('<a/><entryFree>no</entryFree>');
    expect([...cutter.push('half')]).toEqual([]);
    expect([...cutter.push('</entry>')]).toEqual(['<entry>half</entry>']);
  });

  it('are given up if an element never ends', () => {
    const cutter = new ElementCutter('entry');
    const piece = 'x'.repeat(5_000_000);
    expect(() => {
      for (let count = 0; count < 4; count += 1) Array.from(cutter.push(piece));
    }).toThrow('Found no end');
  });
});

describe('Open English WordNet', () => {
  const read = (...files: string[]) => {
    const wordnet = new WordnetReader();
    for (const name of ['noun.all.json', 'verb.all.json', 'adj.all.json']) {
      wordnet.addMeanings(wordnetFile(name));
    }
    return { entries: files.flatMap((name) => [...wordnet.readWords(wordnetFile(name))]), wordnet };
  };

  it('has an entry for each part of speech, the one with the most meanings first', () => {
    expect(read('entries-h.json').entries).toEqual([
      {
        headword: 'harbour',
        reading: 'ˈhɑːbə',
        pos: 'noun',
        glosses: ['a place where ships are safe', 'any place of comfort'],
        rank: 50_000,
      },
      {
        headword: 'harbour',
        reading: '',
        pos: 'verb',
        glosses: ['keep in one’s mind'],
        rank: 100_000,
      },
    ]);
    expect(read('entries-l.json').entries.map(({ headword, pos }) => `${headword} ${pos}`)).toEqual(
      ['leave verb', 'left adjective', 'left noun', 'lighthouse noun'],
    );
  });

  it('knows irregular forms', () => {
    const { forms } = read('entries-g.json', 'entries-l.json').wordnet;
    expect([...forms].map(([form, words]) => [form, ...words])).toEqual([
      ['went', 'go'],
      ['gone', 'go'],
      ['left', 'leave'],
    ]);
  });

  it('leaves out words without a meaning, and everything that looks different', () => {
    expect(read('entries-t.json').entries.map(({ headword }) => headword)).toEqual(['tall']);
    const wordnet = new WordnetReader();
    wordnet.addMeanings([1, 2]);
    wordnet.addMeanings({ x: null, y: { definition: 'text' }, z: { definition: [1, 'good'] } });
    const words = { a: 1, b: { n: 2 }, c: { n: { sense: [{ synset: 'z' }, 3, { synset: 4 }] } } };
    expect([...wordnet.readWords(words)]).toMatchObject([{ headword: 'c', glosses: ['good'] }]);
    expect([...wordnet.readWords('text')]).toEqual([]);
  });

  it('is spread over many files', () => {
    expect(wordnetFileKind('src/yaml/entries-0.json')).toBe('words');
    expect(wordnetFileKind('src/yaml/noun.act.json')).toBe('meanings');
    expect(wordnetFileKind('src/yaml/frames.json')).toBeNull();
    expect(wordnetFileKind('README.md')).toBeNull();
  });
});

describe('FreeDict', () => {
  const reader = new FreedictReader();
  const entries = [...reader.read(FREEDICT_XML)];

  it('has the translations, without examples and notes', () => {
    expect(entries[0]).toEqual({
      headword: 'Haus',
      reading: 'haʊs',
      pos: 'noun, neuter',
      glosses: ['house; home', 'dynasty'],
      rank: 999_999,
    });
  });

  it('has a row for each spelling', () => {
    expect(entries.map(({ headword }) => headword)).toEqual([
      'Haus',
      'Tür & Tor',
      'Tür und Tor',
      'Hafen',
      'gehen',
    ]);
  });

  it('uses explanations only if there is no translation', () => {
    expect(entries[3]).toMatchObject({ glosses: ['harbour; port'], pos: 'proper noun' });
    expect(entries[4]).toMatchObject({ glosses: ['walk, go', 'Plural of nothing'], pos: '' });
  });

  it('says who made it, and under which licence', () => {
    expect(reader.attribution).toBe(
      'German - English Test dictionary. Copyright (C) Test Author <nobody.example.org> 2026. ' +
        'Available under the terms of the Test License.',
    );
    expect(new FreedictReader().attribution).toBe('');
  });
});
