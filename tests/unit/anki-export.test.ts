import { describe, expect, it } from 'vitest';
import { exportVocabToAnkiTsv, exportVocabToCsv, type VocabCard } from '@/core/anki-export';

const card = (changes: Partial<VocabCard> = {}): VocabCard => ({
  word: '食べる',
  reading: 'たべる',
  meaning: 'to eat',
  contextSentence: '食べられなかった。',
  bookTitle: '吾輩は猫である',
  ...changes,
});

/** Reads a table like Anki and spreadsheets do. */
function parse(text: string, separator: string): string[][] {
  const rows: string[][] = [[]];
  const field = new RegExp(
    `(?:"((?:[^"]|"")*)"|([^${separator}\\r\\n]*))(${separator}|\\r?\\n)`,
    'y',
  );
  for (let match = field.exec(text); match; match = field.exec(text)) {
    const [, quoted, plain = '', end] = match;
    rows.at(-1)?.push(quoted === undefined ? plain : quoted.replaceAll('""', '"'));
    if (end !== separator) rows.push([]);
    if (field.lastIndex === text.length) break;
  }
  expect(rows.pop()).toEqual([]);
  return rows;
}

describe('the file for Anki', () => {
  it('tells Anki what is in it, and has one line for each card', () => {
    expect(exportVocabToAnkiTsv([card()])).toBe(
      '#separator:tab\n' +
        '#html:false\n' +
        '#columns:Word\tReading\tMeaning\tContext Sentence\tBook\n' +
        '食べる\tたべる\tto eat\t食べられなかった。\t吾輩は猫である\n',
    );
  });

  it('keeps every card in five fields, whatever it contains', () => {
    const cards = [
      card({ meaning: 'one\ttwo\r\nthree\n\nfour' }),
      card({ contextSentence: '"Wait," she said.\u2028“No.”' }),
      card({ word: '#hashtag', reading: '', meaning: '<b>bold</b> & more, or "less"' }),
      card({ bookTitle: '' }),
    ];
    const [, , , ...lines] = exportVocabToAnkiTsv(cards).split('\n');
    expect(lines.pop()).toBe('');
    expect(lines).toHaveLength(4);
    expect(parse(`${lines.join('\n')}\n`, '\t')).toEqual([
      ['食べる', 'たべる', 'one two three four', '食べられなかった。', '吾輩は猫である'],
      ['食べる', 'たべる', 'to eat', '"Wait," she said. “No.”', '吾輩は猫である'],
      ['#hashtag', '', '<b>bold</b> & more, or "less"', '食べられなかった。', '吾輩は猫である'],
      ['食べる', 'たべる', 'to eat', '食べられなかった。', ''],
    ]);
    // Anki would take this for one of its own lines.
    expect(lines[2]?.startsWith('"#hashtag"')).toBe(true);
  });

  it('contains no cards if there are no words', () => {
    expect(exportVocabToAnkiTsv([]).trimEnd().split('\n')).toHaveLength(3);
  });
});

describe('the table for spreadsheets', () => {
  it('follows RFC 4180', () => {
    const text = exportVocabToCsv([
      card({ meaning: 'to eat, to dine', contextSentence: 'He said "eat".\nThen he left.' }),
    ]);
    expect(text).toBe(
      'Word,Reading,Meaning,Context Sentence,Book\r\n' +
        '食べる,たべる,"to eat, to dine","He said ""eat"".\nThen he left.",吾輩は猫である\r\n',
    );
    expect(parse(text, ',')[1]).toEqual([
      '食べる',
      'たべる',
      'to eat, to dine',
      'He said "eat".\nThen he left.',
      '吾輩は猫である',
    ]);
  });

  it('only has its header if there are no words', () => {
    expect(exportVocabToCsv([])).toBe('Word,Reading,Meaning,Context Sentence,Book\r\n');
  });
});
