import { beforeAll, describe, expect, it, vi } from 'vitest';
import { extractEnclosingSentence, splitReading } from '@/core/japanese-text';
import { JapaneseService } from '@/services/japanese-service';
import { KuromojiClient } from '@/services/kuromoji-client';
import type { KuromojiResponse, KuromojiToken } from '@/workers/kuromoji-messages';
import { unpackDictionaryFile } from '@/workers/kuromoji/dictionary-file';
import { KuromojiHost } from '@/workers/kuromoji/kuromoji-host';
import { dictionaryFromDisk, InThreadKuromojiWorker } from '../helpers/in-thread-kuromoji-worker';

/* The real analyzer with its real dictionary. */

const worker = new InThreadKuromojiWorker();
const service = new JapaneseService(new KuromojiClient(() => worker));

/** Looks up a word in a paragraph, like the reader does. */
function lookUp(paragraph: string, word: string) {
  const start = paragraph.indexOf(word);
  return extractEnclosingSentence(paragraph, start, start + word.length);
}
const hintFor = (paragraph: string, word: string) => service.getKanjiHint(lookUp(paragraph, word));

beforeAll(() => service.warmUp());

describe('readings in context', () => {
  it('reads 行 differently, depending on the sentence', async () => {
    const goes = await hintFor('学校へ行く。', '行');
    const performs = await hintFor('式を行う。', '行');
    expect(goes).toMatchObject({ surface: '行く', readingHiragana: 'いく', baseForm: '行く' });
    expect(performs).toMatchObject({
      surface: '行う',
      readingHiragana: 'おこなう',
      baseForm: '行う',
    });
    expect(splitReading('行く', goes?.readingHiragana ?? '')[0]).toEqual({
      text: '行',
      reading: 'い',
    });
    expect(splitReading('行う', performs?.readingHiragana ?? '')[0]).toEqual({
      text: '行',
      reading: 'おこな',
    });
    // Without its sentence, it is something else again.
    expect((await hintFor('行', '行'))?.readingHiragana).toBe('くだり');
  });

  it('picks the right sentence of a paragraph', async () => {
    const paragraph = '学校へ行く。式を行う。';
    const start = paragraph.lastIndexOf('行');
    const context = extractEnclosingSentence(paragraph, start, start + 1);
    expect((await service.getKanjiHint(context))?.readingHiragana).toBe('おこなう');
  });

  it.each([
    ['日本語を勉強する。', '日本語', 'にほんご', '日本語'],
    ['日本語を勉強する。', '勉強', 'べんきょう', '勉強'],
    ['食べられなかった。', '食べられなかった', 'たべられなかった', '食べる'],
    ['食べられなかった。', '食', 'たべ', '食べる'],
    ['転生して行く。', '行', 'いく', '行く'],
    ['転生して行く。', '転生して', 'てんせいして', '転生'],
    ['人々が集まる。', '々', 'ひとびと', '人々'],
    ['彼女は美しかった。', '美しかった', 'うつくしかった', '美しい'],
    ['二人は一人で歩いた。', '二', 'ふたり', '二人'],
    ['二人は一人で歩いた。', '一人', 'ひとり', '一人'],
    ['生ビールを飲んだ。', '生', 'なまびーる', '生ビール'],
  ])('%s: %s is read %s', async (paragraph, word, readingHiragana, baseForm) => {
    expect(await hintFor(paragraph, word)).toMatchObject({ readingHiragana, baseForm });
  });

  it('gives no hint for kana and for unknown kanji', async () => {
    expect(await hintFor('学校へ行く。', 'へ')).toBeNull();
    expect(await hintFor('𠮟られた。', '𠮟')).toBeNull();
  });

  it('describes a selection for looking it up', async () => {
    const analysis = await service.analyzeSelection(
      lookUp('私は食べられなかった。', '食べられなかった'),
    );
    expect(analysis).toMatchObject({
      surface: '食べられなかった',
      readingHiragana: 'たべられなかった',
      baseForm: '食べる',
      pos: '動詞',
    });
    expect(analysis?.tokens.map(({ surface }) => surface)).toEqual([
      '食べ',
      'られ',
      'なかっ',
      'た',
    ]);
    const kana = await service.analyzeSelection(lookUp('とてもうれしかった。', 'うれしかった'));
    expect(kana).toMatchObject({ readingHiragana: 'うれしかった', baseForm: 'うれしい' });
  });

  it('counts positions like a string, also after rare kanji', async () => {
    const response = await new KuromojiHost(dictionaryFromDisk).answer({
      id: 1,
      type: 'tokenize',
      sentence: '𠮟られた。式を行う。',
    });
    if (!response.ok) throw new Error(response.message);
    const tokens = response.value as KuromojiToken[];
    const sentence = tokens.map(({ surface }) => surface).join('');
    expect(sentence).toBe('𠮟られた。式を行う。');
    for (const { surface, wordPosition } of tokens) {
      expect(sentence.slice(wordPosition, wordPosition + surface.length)).toBe(surface);
    }
  });

  it('loads the dictionary once and answers quickly from then on', async () => {
    const sentence = '長い旅の終わりに、二人は静かな港の町で小さな灯台を見つけた。';
    const started = performance.now();
    for (let count = 0; count < 20; count += 1) await hintFor(sentence, '灯台');
    expect((performance.now() - started) / 20).toBeLessThan(10);
    expect(worker.requests.filter(({ type }) => type === 'warmUp')).toHaveLength(1);
  });
});

describe('loading the dictionary', () => {
  it('unpacks files, unless the web server has already done so', async () => {
    const packed = await dictionaryFromDisk('unk_char.dat.gz');
    const unpacked = await unpackDictionaryFile(packed);
    expect(unpacked.byteLength).toBe(65_536);
    expect(await unpackDictionaryFile(unpacked)).toBe(unpacked);
    expect((await unpackDictionaryFile(new ArrayBuffer(0))).byteLength).toBe(0);
  });

  it('loads every file once, and tries again after a failure', async () => {
    const load = vi.fn(dictionaryFromDisk);
    load.mockRejectedValueOnce(new Error('No connection'));
    const host = new KuromojiHost(load);
    const ask = (id: number): Promise<KuromojiResponse> =>
      host.answer({ id, type: 'tokenize', sentence: '学校へ行く。' });

    expect(await ask(1)).toEqual({ id: 1, ok: false, message: 'No connection' });
    load.mockClear();
    const answers = await Promise.all([ask(2), ask(3)]);
    expect(answers.map(({ id, ok }) => [id, ok])).toEqual([
      [2, true],
      [3, true],
    ]);
    expect(load.mock.calls.map(([name]) => name).toSorted()).toEqual([
      'base.dat.gz',
      'cc.dat.gz',
      'check.dat.gz',
      'tid.dat.gz',
      'tid_map.dat.gz',
      'tid_pos.dat.gz',
      'unk.dat.gz',
      'unk_char.dat.gz',
      'unk_compat.dat.gz',
      'unk_invoke.dat.gz',
      'unk_map.dat.gz',
      'unk_pos.dat.gz',
    ]);
  });
});
