import { describe, expect, it } from 'vitest';
import {
  buildLookupCandidates,
  describePack,
  dictPacksSchema,
  packIdFrom,
  rankEntries,
  readingsOf,
  toDownloadUrl,
  toReadOnlyDatabase,
  type DictionaryRow,
} from '@/core/dictionary';

const row = (
  headword: string,
  reading: string,
  gloss: string,
  frequency_rank = 999_999,
): DictionaryRow => ({
  headword,
  reading,
  pos: 'noun',
  glosses_json: JSON.stringify([gloss]),
  frequency_rank,
});
const glossesOf = (...args: Parameters<typeof rankEntries>) =>
  rankEntries(...args).map(({ glosses }) => glosses[0]);

describe('what is looked up', () => {
  it('starts with the form that dictionaries use, and includes every kanji once', () => {
    expect(
      buildLookupCandidates({
        surface: '食べられなかった',
        baseForm: '食べる',
        readingHiragana: 'たべられなかった',
      }),
    ).toEqual({
      words: ['食べる', '食べられなかった'],
      // No dictionary has that as a reading.
      reading: null,
      kanji: ['食'],
      parts: [],
    });
    expect(buildLookupCandidates({ surface: '人々の人生' }).kanji).toEqual(['人', '々', '生']);
  });

  it('knows the reading of a word that is not inflected', () => {
    const candidates = buildLookupCandidates({
      surface: '生',
      baseForm: '生',
      readingHiragana: 'なま',
    });
    expect(candidates).toMatchObject({ words: ['生'], reading: 'なま' });
    expect(readingsOf(candidates)).toEqual(['なま']);
  });

  it('writes Latin words the way they are in dictionaries', () => {
    const { words, kanji } = buildLookupCandidates({ surface: ' “Light\u00adhouse’s” ' });
    expect(words).toEqual(['Lighthouse’s', 'Lighthouse', 'lighthouse’s', 'lighthouse']);
    expect(kanji).toEqual([]);
    // German nouns.
    expect(buildLookupCandidates({ surface: 'HAFEN' }).words).toContain('Hafen');
    expect(buildLookupCandidates({ surface: '…' }).words).toEqual([]);
  });

  it('finds katakana by its sound, too', () => {
    expect(readingsOf(buildLookupCandidates({ surface: 'タベル' }))).toEqual(['タベル', 'たべる']);
  });
});

describe('the order of the answers', () => {
  it('prefers the reading that a word has in its sentence', () => {
    const rows = [row('行', 'くだり', 'passage', 1), row('行', 'ぎょう', 'line', 4000)];
    const at = (readingHiragana: string) =>
      glossesOf(rows, buildLookupCandidates({ surface: '行', baseForm: '行', readingHiragana }), 9);
    expect(at('ぎょう')).toEqual(['line', 'passage']);
    expect(at('こう')).toEqual(['passage', 'line']);
  });

  it('shows words that only sound the same if there is nothing better', () => {
    const candidates = buildLookupCandidates({
      surface: '甲',
      baseForm: '甲',
      readingHiragana: 'こう',
    });
    const others = [row('校', 'こう', 'school', 1)];
    expect(glossesOf([...others, row('甲', 'こう', 'shell')], candidates, 9)).toEqual(['shell']);
    expect(glossesOf(others, candidates, 9)).toEqual(['school']);
  });

  it('puts a word that is written in kana before others with the same sound', () => {
    const rows = [row('刷る', 'する', 'to print', 1), row('する', 'する', 'to do', 10_000)];
    const candidates = buildLookupCandidates({ surface: 'する', baseForm: 'する' });
    expect(glossesOf(rows, candidates, 9)).toEqual(['to do', 'to print']);
  });

  it('joins spellings of the same word', () => {
    const [entry, ...others] = rankEntries(
      [row('食べる', 'たべる', 'to eat', 1), row('喰べる', 'たべる', 'to eat')],
      buildLookupCandidates({ surface: 'たべる' }),
      9,
    );
    expect(entry).toMatchObject({ headword: '食べる', otherSpellings: ['喰べる'] });
    expect(others).toEqual([]);
  });

  it('falls back to the words inside of a phrase, in their order', () => {
    const rows = [row('勉強', 'べんきょう', 'study', 1), row('日本語', 'にほんご', 'Japanese')];
    const candidates = buildLookupCandidates({
      surface: '日本語を勉強',
      baseForm: '日本語を勉強',
      parts: ['日本語', '勉強'],
    });
    expect(glossesOf(rows, candidates, 9)).toEqual(['Japanese', 'study']);
    expect(glossesOf(rows, candidates, 1)).toEqual(['Japanese']);
  });

  it('skips rows without a usable meaning', () => {
    const broken = ['no json', '{}', '[1, "", null]'].map((glosses_json) => ({
      ...row('雨', 'あめ', ''),
      glosses_json,
    }));
    expect(rankEntries(broken, buildLookupCandidates({ surface: '雨' }), 9)).toEqual([]);
  });
});

describe('packs', () => {
  it.each([
    ['dict_jmdict-en.db', 'jmdict-en-db'],
    ['JMdict (Japanese – English)', 'jmdict-japanese-english'],
    ['../../etc/passwd', 'etc-passwd'],
    ['Wörterbuch', 'wo-rterbuch'],
    ['辞書', 'dictionary'],
    ['a'.repeat(99), 'a'.repeat(40)],
  ])('turn %j into an id that is safe in file names', (text, id) => {
    expect(packIdFrom(text)).toBe(id);
    const [pack] = dictPacksSchema.parse([{ id, name: 'x' }]);
    expect(pack?.id).toBe(id);
  });

  it('are named after their file if they do not say anything', () => {
    const file = { name: 'folder/dict_en-de.sqlite', size: 5, entryCount: 3, kanjiCount: 0 };
    expect(describePack(new Map(), file)).toMatchObject({
      id: 'en-de',
      name: 'en-de',
      fileSize: 5,
    });
    const meta = new Map([
      ['id', 'My Pack'],
      ['name', ' English '],
      ['language', 'EN'],
    ]);
    expect(describePack(meta, file)).toMatchObject({
      id: 'my-pack',
      name: 'English',
      language: 'en',
    });
  });

  it('that are unusable do not take others with them', () => {
    const stored = [{ id: '../x', name: 'a' }, 5, { id: 'ok', name: 'b', enabled: 'maybe' }];
    expect(dictPacksSchema.parse(stored)).toMatchObject([{ id: 'ok', enabled: true }]);
    expect(dictPacksSchema.safeParse('x').success).toBe(false);
  });

  it('are recognized by their content, and opened without a log', () => {
    const header = new Uint8Array(100);
    header.set(new TextEncoder().encode('SQLite format 3\0'));
    header.set([2, 2], 18);
    const ready = toReadOnlyDatabase(header);
    expect(ready?.slice(18, 20)).toEqual(Uint8Array.of(1, 1));
    // The file of the reader stays as it is.
    expect(header[18]).toBe(2);
    expect(toReadOnlyDatabase(header.slice(0, 99))).toBeNull();
    expect(toReadOnlyDatabase(new Uint8Array(200))).toBeNull();
  });
});

it.each([
  ['example.org/dict.db', 'https://example.org/dict.db'],
  [' http://192.168.1.5:8000/a b.db ', null],
  ['http://192.168.1.5:8000/a.db', 'http://192.168.1.5:8000/a.db'],
  ['file:///etc/passwd', null],
  ['', null],
])('reads %j as the address %j', (typed, url) => {
  expect(toDownloadUrl(typed)).toBe(url);
});
