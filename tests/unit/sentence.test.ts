import { describe, expect, it } from 'vitest';
import { hasJapaneseScript, sentenceAround } from '@/core/sentence';

function around(paragraph: string, word: string) {
  const start = paragraph.indexOf(word);
  const context = sentenceAround(paragraph, start, start + word.length);
  // The place of the word has to stay right.
  expect(context.sentence.slice(context.offsetInSentence, context.endInSentence)).toBe(word);
  return context.sentence;
}

describe('the sentence around a word', () => {
  it.each([
    ['It rained. The harbour was quiet! Nobody came.', 'harbour', 'The harbour was quiet!'],
    ['Dr. Ames saw Mrs. Hale. She waved.', 'Hale', 'Dr. Ames saw Mrs. Hale.'],
    ['J. R. Hartley wrote it. Nobody read it.', 'wrote', 'J. R. Hartley wrote it.'],
    ['It cost 3.50 euros. That was cheap.', 'cost', 'It cost 3.50 euros.'],
    ['  Alone  ', 'Alone', 'Alone'],
    ['Er kam z. B. gestern. Dann ging er.', 'gestern', 'Er kam z. B. gestern.'],
    ['So do I. Then he left.', 'So', 'So do I.'],
    ['One. Two. Three.', 'One. Two', 'One. Two.'],
  ])('in %j, for %j', (paragraph, word, sentence) => {
    expect(around(paragraph, word)).toBe(sentence);
  });

  it('follows Japanese punctuation in Japanese text', () => {
    expect(around('学校へ行く。式を行う。', '行う')).toBe('式を行う。');
  });

  it('does not grow without limits', () => {
    const paragraph = `${'word '.repeat(200)}target ${'word '.repeat(200)}`;
    expect(around(paragraph, 'target').length).toBeLessThanOrEqual(200);
  });
});

it('recognizes Japanese by its letters', () => {
  expect(['行く', 'かな', 'ビール', 'iPhoneを'].every(hasJapaneseScript)).toBe(true);
  expect(['Rain', 'дождь', '123', ''].some(hasJapaneseScript)).toBe(false);
});
