import { describe, expect, it } from 'vitest';
import {
  countCharacters,
  extractSnippet,
  findMatches,
  isTooShortForIndex,
  matchedSentence,
  normalizeQuery,
  termFromSelection,
  toFtsQuery,
  toPlainTerms,
} from '@/core/search-text';

describe('search terms', () => {
  it('are cleaned up like the text of a book', () => {
    expect(normalizeQuery('  Veldora \n Tempest ')).toBe('Veldora Tempest');
    expect(normalizeQuery('　 ')).toBe('');
  });

  it('are counted in characters, not in code units', () => {
    expect(countCharacters('𠮷野')).toBe(2);
    expect(['', 'Al', '転生', '𠮷野'].map(isTooShortForIndex)).toEqual([true, true, true, true]);
    expect(['Ali', '転生者'].map(isTooShortForIndex)).toEqual([false, false]);
  });

  it('cannot contain commands for the index', () => {
    expect(toFtsQuery('AND "x" OR* NEAR(')).toBe('"AND ""x"" OR* NEAR("');
    expect(toFtsQuery('転生したら')).toBe('"転生したら"');
  });

  it('are found with straight and with curly apostrophes', () => {
    expect(toFtsQuery("Don't")).toBe('"Don\'t" OR "Don’t"');
    expect(findMatches("Don’t. DON'T.", "don't")).toHaveLength(2);
  });

  it('cover every case that SQLite does not know', () => {
    expect(toPlainTerms('Al')).toEqual(['Al']);
    expect(toPlainTerms('転生')).toEqual(['転生']);
    expect(toPlainTerms('Éa').sort()).toEqual(['Éa', 'éa']);
    expect(toPlainTerms('öß')).toContain('Öß');
  });
});

describe('matches', () => {
  const starts = (text: string, query: string, asName = false) =>
    findMatches(text, query, { asName }).map(({ start }) => start);

  it('are found in any case and anywhere in a word', () => {
    expect(starts('Al also met ALICE in a hall.', 'al')).toEqual([0, 3, 12, 24]);
    expect(findMatches('Ärger, ärger', 'ÄRG')).toEqual([
      { start: 0, length: 3 },
      { start: 7, length: 3 },
    ]);
  });

  it('take every character literally', () => {
    expect(starts('a.b (a+b) [a-b] a|b', 'a.b')).toEqual([0]);
    for (const query of ['(a+b)', '[a-b]', 'a|b', '\\', '^', '$', '*', '?', '{1}', '/', '-']) {
      expect(starts(`x ${query}`, query)).toEqual([2]);
    }
    expect(findMatches('text', '')).toEqual([]);
  });

  it('as names begin where a word begins', () => {
    expect(starts('Rimuru, Rimuru’s and MyRimuru', 'rimuru', true)).toEqual([0, 8]);
    expect(starts('Rimurus', 'Rimuru', true)).toEqual([0]);
    expect(starts('“Rimuru”—Rimuru 3Rimuru', 'Rimuru', true)).toEqual([1, 9]);
  });

  it('as short names are complete words', () => {
    expect(starts('Also Al, half. Al’s “Al”?', 'Al', true)).toEqual([5, 15, 21]);
    expect(starts('Åland Ål', 'Ål', true)).toEqual([6]);
  });

  it('as names are found in scripts without spaces', () => {
    expect(starts('その転生者は転生した。', '転生', true)).toEqual([2, 6]);
    expect(starts('彼はAlと呼ばれた。', 'Al', true)).toEqual([2]);
    expect(starts('용사가 용사를', '용사', true)).toEqual([0, 4]);
    expect(starts('ベルドラート', 'ドラ', true)).toEqual([2]);
  });
});

describe('snippets', () => {
  const snippet = (text: string, query: string) => {
    const [match] = findMatches(text, query);
    if (!match) throw new Error('Not found');
    return extractSnippet(text, match);
  };

  it('show short paragraphs completely', () => {
    expect(snippet('He met Veldora there.', 'veldora')).toEqual({
      before: 'He met ',
      match: 'Veldora',
      after: ' there.',
    });
  });

  it('are cut between words', () => {
    const { before, match, after } = snippet(
      `${'Something long came before '.repeat(5)}Veldora ${'and something else followed '.repeat(9)}`,
      'Veldora',
    );
    expect(match).toBe('Veldora');
    expect(before).toMatch(/^…(?:Something|long|came|before) .* $/);
    expect(after).toMatch(/ (?:and|something|else|followed)…$/);
    expect(before.length).toBeLessThanOrEqual(42);
    expect(after.length).toBeLessThanOrEqual(92);
  });

  it('are cut anywhere in Japanese, but never inside of a character', () => {
    const { before, after } = snippet(`${'𠮷'.repeat(45)}転生${'𠮷'.repeat(95)}`, '転生');
    expect(before).toBe(`…${'𠮷'.repeat(20)}`);
    expect(after).toBe(`${'𠮷'.repeat(45)}…`);
  });

  it('survive words without an end', () => {
    expect(snippet(`${'a'.repeat(100)} Veldora ${'b'.repeat(200)}`, 'Veldora')).toEqual({
      before: '… '.trimEnd(),
      match: 'Veldora',
      after: '…',
    });
  });
});

describe('selected text', () => {
  it.each([
    ['Veldora', 'Veldora', 0],
    [' “Veldora,” ', 'Veldora', 1],
    ['Veldora’s', 'Veldora’s', 0],
    ['Storm\n  Dragon', null, 0],
    ['Storm  Dragon!', 'Storm Dragon', 0],
    ['「転生」', '転生', 1],
    ['C-3PO.', 'C-3PO', 0],
    ['…?!', null, 0],
    ['', null, 0],
    ['x'.repeat(60), 'x'.repeat(60), 0],
    ['x'.repeat(61), null, 0],
  ])('%j is looked up as %j', (selected, term, offset) => {
    expect(termFromSelection(selected)).toEqual(term === null ? null : { term, offset });
  });
});

describe('the sentence with a match', () => {
  it.each([
    ['He slept. Then ', 'Veldora', ' woke up. He roared.', 'Then Veldora woke up.'],
    ['One line.\nThe name was ', 'Al', '.\nAnother line.', 'The name was Al.'],
    ['', 'Al', '', 'Al'],
    ['彼は寝た。', '転生', 'したら驚いた。次の日。', '転生したら驚いた。'],
  ])('%j + %j + %j', (before, match, after, sentence) => {
    expect(matchedSentence({ before, match, after })).toBe(sentence);
  });
});
