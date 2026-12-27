import { describe, expect, it } from 'vitest';
import {
  joinContributors,
  normalizeSortTitle,
  pickLanguage,
  pickText,
  titleFromFilename,
} from '@/core/book-text';

describe('normalizeSortTitle', () => {
  it.each([
    ['The Quiet Harbour', 'en', 'quiet harbour'],
    ['An  Unexpected\nGuest', 'en-GB', 'unexpected guest'],
    ['Die Verwandlung', 'de', 'verwandlung'],
    // "Die" is an article only in German.
    ['Die Hard', 'en', 'die hard'],
    ['The Quiet Harbour', undefined, 'the quiet harbour'],
    ['“Theo” and Friends', 'en', 'theo” and friends'],
    ['「転生」したら', 'ja', '転生」したら'],
    ['ＡＢＣ　１２', 'ja', 'abc 12'],
    ['Émile', 'fr', 'émile'],
    ['The', 'en', 'the'],
    ['???', 'en', '???'],
  ])('%j in %s becomes %j', (title, language, expected) => {
    expect(normalizeSortTitle(title, language)).toBe(expected);
  });
});

describe('metadata text', () => {
  it('reads plain strings and one name per language', () => {
    expect(pickText('  A \n Title ')).toBe('A Title');
    expect(pickText({ ja: '草枕', en: 'Kusamakura' })).toBe('草枕');
    for (const value of [undefined, null, 5, {}, { ja: 5 }]) expect(pickText(value)).toBe('');
  });

  it('joins contributors of every shape', () => {
    expect(joinContributors('Ada')).toBe('Ada');
    expect(joinContributors({ name: 'Ada', role: ['aut'] })).toBe('Ada');
    expect(joinContributors(['Ada', { name: { ja: '夏目漱石' } }, {}, ''])).toBe('Ada, 夏目漱石');
    expect(joinContributors(undefined)).toBe('');
  });

  it('uses the first language and marks undefined ones as unknown', () => {
    expect(pickLanguage('ja')).toBe('ja');
    expect(pickLanguage(['en-US', 'ja'])).toBe('en-US');
    for (const value of [undefined, '', 'und', []]) expect(pickLanguage(value)).toBe('unknown');
  });

  it('derives a title from the file name', () => {
    expect(titleFromFilename('My_Book  Vol. 4.5.epub')).toBe('My Book Vol. 4.5');
    expect(titleFromFilename('.epub')).toBe('.epub');
  });
});
