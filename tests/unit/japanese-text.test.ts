import { describe, expect, it } from 'vitest';
import {
  analyzeTokensAt,
  canBeJapanese,
  characterAt,
  containsKanji,
  extractEnclosingSentence,
  findKanjiBefore,
  isKanjiChar,
  isLikelyJapanese,
  katakanaToHiragana,
  resolveHintFromTokens,
  splitReading,
  type JapaneseToken,
} from '@/core/japanese-text';

/** Tokens in a row: surface, reading, part of speech with its subdivision, form in a dictionary. */
function sentenceOf(
  ...words: [surface: string, reading: string | null, pos: string, basicForm?: string][]
): JapaneseToken[] {
  let wordPosition = 0;
  return words.map(([surface, reading, type, basicForm = surface]) => {
    const [pos = '', posDetail = '*'] = type.split('/');
    const token = { surface, reading, basicForm, pos, posDetail, wordPosition };
    wordPosition += surface.length;
    return token;
  });
}

const COULD_NOT_EAT = sentenceOf(
  ['食べ', 'タベ', '動詞/自立', '食べる'],
  ['られ', 'ラレ', '動詞/接尾', 'られる'],
  ['なかっ', 'ナカッ', '助動詞', 'ない'],
  ['た', 'タ', '助動詞'],
  ['。', '。', '記号/句点'],
);
const GO_TO_SCHOOL = sentenceOf(
  ['学校', 'ガッコウ', '名詞/一般'],
  ['へ', 'ヘ', '助詞/格助詞'],
  ['行く', 'イク', '動詞/自立'],
  ['。', '。', '記号/句点'],
);

describe('katakana to hiragana', () => {
  it('converts every character that has a counterpart', () => {
    expect(katakanaToHiragana('ァアヴヵヶン')).toBe('ぁあゔゕゖん');
    expect(katakanaToHiragana('ニホンゴヲベンキョウスル')).toBe('にほんごをべんきょうする');
  });

  it('keeps long vowels, punctuation and everything else', () => {
    expect(katakanaToHiragana('ナマビール')).toBe('なまびーる');
    expect(katakanaToHiragana('ジョン・スミス、「ＯＫ」! 漢字 ひらがな abc')).toBe(
      'じょん・すみす、「ＯＫ」! 漢字 ひらがな abc',
    );
    expect(katakanaToHiragana('')).toBe('');
  });
});

describe('kanji', () => {
  it.each(['一', '行', '龠', '㐀', '々', '﨑', '𠮟'])('recognizes %s', (char) => {
    expect(isKanjiChar(char)).toBe(true);
    expect(containsKanji(`ああ${char}`)).toBe(true);
  });

  it.each(['あ', 'ア', 'ー', '。', '「', 'a', '１', '한', ''])('does not count "%s"', (char) => {
    expect(isKanjiChar(char)).toBe(false);
    expect(containsKanji(char)).toBe(false);
  });

  it('is about a single character', () => {
    expect(isKanjiChar('学校')).toBe(false);
  });

  it('never splits a character of two units', () => {
    expect(characterAt('あ𠮟る', 1)).toEqual({ char: '𠮟', start: 1 });
    expect(characterAt('あ𠮟る', 2)).toEqual({ char: '𠮟', start: 1 });
    expect(characterAt('あ𠮟る', 3)).toEqual({ char: 'る', start: 3 });
    expect(characterAt('あ', 1)).toBeNull();
    expect(characterAt('あ', -1)).toBeNull();
  });

  it('finds the kanji that an ending may belong to', () => {
    expect(findKanjiBefore('学校へ行く。', 4)).toBe(3);
    expect(findKanjiBefore('𠮟られた', 4)).toBe(0);
    expect(findKanjiBefore('食べられなかった', 7)).toBe(0);
    // Punctuation and katakana end a word.
    expect(findKanjiBefore('学校、へ', 3)).toBeNull();
    expect(findKanjiBefore('生ビールを', 4)).toBeNull();
    expect(findKanjiBefore('その', 1)).toBeNull();
    // The kanji itself is not an ending.
    expect(findKanjiBefore('学校', 1)).toBeNull();
  });
});

describe('the language of a book', () => {
  it.each([
    ['ja', false, true, true],
    ['ja-JP', true, true, true],
    ['jpn', false, true, true],
    // Many books do not say what they are written in.
    ['unknown', false, true, true],
    ['', false, true, true],
    ['en', false, true, false],
    ['en-GB', true, true, true],
    ['zh', false, false, false],
    ['zh-TW', true, false, false],
    ['zh_Hant', true, false, false],
  ])('%s, vertical: %s', (language, isVertical, canBe, isLikely) => {
    expect(canBeJapanese(language)).toBe(canBe);
    expect(isLikelyJapanese(language, isVertical)).toBe(isLikely);
  });
});

describe('the sentence around a word', () => {
  /** Marks the word with brackets: `学校へ[行]く。`. */
  const sentenceAround = (marked: string) => {
    const start = marked.indexOf('[');
    const text = marked.replace('[', '');
    const end = text.indexOf(']');
    const result = extractEnclosingSentence(text.replace(']', ''), start, end);
    const { sentence, offsetInSentence, endInSentence } = result;
    return (
      sentence.slice(0, offsetInSentence) +
      `[${sentence.slice(offsetInSentence, endInSentence)}]` +
      sentence.slice(endInSentence)
    );
  };

  it.each([
    ['学校へ[行]く。式を行う。', '学校へ[行]く。'],
    ['学校へ行く。式を[行]う。', '式を[行]う。'],
    ['本当？　[行]くの！？　帰る。', '[行]くの！？'],
    ['一行目\n[二]行目\n三行目', '[二]行目'],
    ['終わりの[文]', '終わりの[文]'],
    ['[文]', '[文]'],
  ])('ends at punctuation and line breaks: %s', (marked, expected) => {
    expect(sentenceAround(marked)).toBe(expected);
  });

  it.each([
    ['彼は「学校へ[行]く。」と言った。', '学校へ[行]く。'],
    ['彼は「学校へ行く。式を[行]う」と言った。', '式を[行]う'],
    ['『「[行]く」と彼は言った』と書いた。', '[行]く'],
    ['『「行く」と[彼]は言った』と書いた。', '「行く」と[彼]は言った'],
  ])('stays inside of a quote: %s', (marked, expected) => {
    expect(sentenceAround(marked)).toBe(expected);
  });

  it.each([
    ['朝。[彼]は「行く。もう行く！」と言った。夜。', '[彼]は「行く。もう行く！」と言った。'],
    ['朝。彼は「行く。もう行く！」と[言]った。夜。', '彼は「行く。もう行く！」と[言]った。'],
  ])('is not ended by a quote inside of it: %s', (marked, expected) => {
    expect(sentenceAround(marked)).toBe(expected);
  });

  it('copes with quotes that are never opened or closed', () => {
    expect(sentenceAround('続き」と[彼]は言った。')).toBe('続き」と[彼]は言った。');
    expect(sentenceAround('[彼]は「行く。')).toBe('[彼]は「行く。');
  });

  it('covers everything that is selected', () => {
    expect(sentenceAround('朝。学校へ[行く。式]を行う。夜。')).toBe('学校へ[行く。式]を行う。');
  });

  it('is never longer than needed', () => {
    const text = `${'あ'.repeat(500)}行${'い'.repeat(500)}`;
    const { sentence, offsetInSentence, endInSentence } = extractEnclosingSentence(text, 500, 501);
    expect(sentence).toHaveLength(200);
    expect(sentence.slice(offsetInSentence, endInSentence)).toBe('行');
    expect(offsetInSentence).toBeGreaterThan(80);
    expect(offsetInSentence).toBeLessThan(120);
  });

  it('never cuts a rare kanji in half', () => {
    for (const shift of ['', 'あ']) {
      const text = `${shift}${'𠮟'.repeat(200)}行${'𠮟'.repeat(200)}`;
      const start = shift.length + 400;
      const { sentence } = extractEnclosingSentence(text, start, start + 1);
      // Only half of a character cannot be encoded.
      expect(() => encodeURIComponent(sentence)).not.toThrow();
      expect(sentence.length).toBeGreaterThan(190);
    }
  });

  it('keeps a very long selection, and tolerates places outside of the text', () => {
    const long = '漢'.repeat(300);
    expect(extractEnclosingSentence(long, 0, 300).sentence).toBe(long);
    expect(extractEnclosingSentence('短い', -5, 99)).toEqual({
      sentence: '短い',
      offsetInSentence: 0,
      endInSentence: 2,
    });
  });
});

describe('finding the word', () => {
  it('returns the whole token for a part of it', () => {
    const expected = {
      surface: '行く',
      readingHiragana: 'いく',
      baseForm: '行く',
      pos: '動詞',
      startInSentence: 3,
      endInSentence: 5,
    };
    expect(resolveHintFromTokens(GO_TO_SCHOOL, 3, 4)).toEqual(expected);
    // Its ending, the whole word, and a place without any length.
    expect(resolveHintFromTokens(GO_TO_SCHOOL, 4, 5)).toEqual(expected);
    expect(resolveHintFromTokens(GO_TO_SCHOOL, 3, 5)).toEqual(expected);
    expect(resolveHintFromTokens(GO_TO_SCHOOL, 3, 3)).toEqual(expected);
  });

  it('has nothing to say about words without kanji', () => {
    expect(resolveHintFromTokens(GO_TO_SCHOOL, 2, 3)).toBeNull();
    expect(resolveHintFromTokens(GO_TO_SCHOOL, 5, 6)).toBeNull();
    expect(resolveHintFromTokens(GO_TO_SCHOOL, 6, 7)).toBeNull();
    expect(resolveHintFromTokens([], 0, 1)).toBeNull();
  });

  it('joins several tokens', () => {
    expect(resolveHintFromTokens(GO_TO_SCHOOL, 1, 4)).toMatchObject({
      surface: '学校へ行く',
      readingHiragana: 'がっこうへいく',
      startInSentence: 0,
      endInSentence: 5,
    });
  });

  it('leads from an inflected form to the one in a dictionary', () => {
    expect(resolveHintFromTokens(COULD_NOT_EAT, 0, 8)).toMatchObject({
      surface: '食べられなかった',
      readingHiragana: 'たべられなかった',
      baseForm: '食べる',
      pos: '動詞',
    });
    expect(resolveHintFromTokens(COULD_NOT_EAT, 0, 1)).toMatchObject({
      surface: '食べ',
      readingHiragana: 'たべ',
      baseForm: '食べる',
    });
  });

  it('knows which endings are not a part of the word', () => {
    const studied = sentenceOf(
      ['勉強', 'ベンキョウ', '名詞/サ変接続'],
      ['し', 'シ', '動詞/自立', 'する'],
      ['た', 'タ', '助動詞'],
    );
    expect(resolveHintFromTokens(studied, 0, 4)?.baseForm).toBe('勉強');
    const compound = sentenceOf(['東京', 'トウキョウ', '名詞/固有名詞'], ['都', 'ト', '名詞/接尾']);
    expect(resolveHintFromTokens(compound, 0, 3)?.baseForm).toBe('東京都');
    const keepsReading = sentenceOf(
      ['読み', 'ヨミ', '動詞/自立', '読む'],
      ['続け', 'ツヅケ', '動詞/非自立', '続ける'],
      ['て', 'テ', '助詞/接続助詞'],
    );
    expect(resolveHintFromTokens(keepsReading, 0, 5)?.baseForm).toBe('読む');
  });

  it('gives no reading for unknown kanji, but still describes the word', () => {
    const scolded = sentenceOf(['𠮟', null, '記号/一般'], ['られ', 'ラレ', '動詞/接尾', 'られる']);
    expect(resolveHintFromTokens(scolded, 0, 1)).toBeNull();
    expect(analyzeTokensAt(scolded, 0, 1)).toMatchObject({
      surface: '𠮟',
      readingHiragana: null,
      tokens: [scolded[0]],
    });
  });

  it('reads unknown katakana as it is written', () => {
    const dragon = sentenceOf(['ヴェル', null, '名詞/一般'], ['竜', 'リュウ', '名詞/一般']);
    expect(resolveHintFromTokens(dragon, 0, 4)?.readingHiragana).toBe('ゔぇるりゅう');
    expect(resolveHintFromTokens(dragon, 0, 1)).toBeNull();
  });

  it('counts one and two people the way everybody does', () => {
    const people = (...numbers: [string, string][]) =>
      sentenceOf(
        ...numbers.map(
          ([surface, reading]) => [surface, reading, '名詞/数'] as [string, string, string],
        ),
        ['人', 'ニン', '名詞/接尾'],
        ['で', 'デ', '助詞/格助詞'],
      );
    // Both characters belong to the same word.
    for (const at of [0, 1]) {
      expect(resolveHintFromTokens(people(['一', 'イチ']), at, at + 1)).toMatchObject({
        surface: '一人',
        readingHiragana: 'ひとり',
        baseForm: '一人',
        endInSentence: 2,
      });
      expect(resolveHintFromTokens(people(['二', 'ニ']), at, at + 1)?.readingHiragana).toBe(
        'ふたり',
      );
    }
    expect(resolveHintFromTokens(people(['三', 'サン']), 1, 2)?.readingHiragana).toBe('にん');
    const eleven = people(['十', 'ジュウ'], ['一', 'イチ']);
    expect(resolveHintFromTokens(eleven, 0, 3)?.readingHiragana).toBe('じゅういちにん');
  });
});

describe('the reading of each kanji', () => {
  it.each([
    [
      '行く',
      'いく',
      [
        ['行', 'い'],
        ['く', null],
      ],
    ],
    [
      '行う',
      'おこなう',
      [
        ['行', 'おこな'],
        ['う', null],
      ],
    ],
    [
      '取り出し',
      'とりだし',
      [
        ['取', 'と'],
        ['り', null],
        ['出', 'だ'],
        ['し', null],
      ],
    ],
    ['日本語', 'にほんご', [['日本語', 'にほんご']]],
    ['人々', 'ひとびと', [['人々', 'ひとびと']]],
    [
      'お父さん',
      'おとうさん',
      [
        ['お', null],
        ['父', 'とう'],
        ['さん', null],
      ],
    ],
    [
      '生ビール',
      'なまびーる',
      [
        ['生', 'なま'],
        ['ビール', null],
      ],
    ],
  ] as const)('splits %s', (surface, reading, expected) => {
    expect(splitReading(surface, reading)).toEqual(
      expected.map(([text, part]) => ({ text, reading: part })),
    );
  });

  it('keeps the word together if the two do not match', () => {
    expect(splitReading('一ヶ月', 'いっかげつ')).toEqual([
      { text: '一ヶ月', reading: 'いっかげつ' },
    ]);
    expect(splitReading('', '')).toEqual([]);
  });
});
