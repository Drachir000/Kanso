import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JapaneseService } from '@/services/japanese-service';
import { KuromojiClient } from '@/services/kuromoji-client';
import type { KuromojiRequest, KuromojiResponse } from '@/workers/kuromoji-messages';
import { InThreadKuromojiWorker } from '../helpers/in-thread-kuromoji-worker';

/* How the worker is started, reused, given up and replaced. Its answers are made up. */

const CONTEXT = { sentence: '行く', offsetInSentence: 0, endInSentence: 1 };
const TOKENS = [
  {
    surface: '行く',
    reading: 'イク',
    basicForm: '行く',
    pos: '動詞',
    posDetail: '自立',
    wordPosition: 0,
  },
];
const works = ({ id, type }: KuromojiRequest): KuromojiResponse => ({
  id,
  ok: true,
  value: type === 'tokenize' ? TOKENS : null,
});

let workers: InThreadKuromojiWorker[];
let answers: (request: KuromojiRequest) => KuromojiResponse | null;

function createService() {
  return new JapaneseService(
    new KuromojiClient(() => {
      const worker = new InThreadKuromojiWorker((request) => answers(request));
      workers.push(worker);
      return worker;
    }),
  );
}

beforeEach(() => {
  workers = [];
  answers = works;
});
afterEach(() => vi.useRealTimers());

describe('the Japanese service', () => {
  it('starts nothing before the first question, and then keeps the worker', async () => {
    const service = createService();
    expect(workers).toHaveLength(0);
    const hints = await Promise.all([service.getKanjiHint(CONTEXT), service.getKanjiHint(CONTEXT)]);
    await service.warmUp();
    expect(hints.map((hint) => hint?.readingHiragana)).toEqual(['いく', 'いく']);
    expect(workers).toHaveLength(1);
    expect(workers[0]?.requests.map(({ type }) => type)).toEqual([
      'warmUp',
      'tokenize',
      'tokenize',
    ]);
  });

  it('passes the whole sentence on', async () => {
    await createService().getKanjiHint({
      sentence: '学校へ行く。',
      offsetInSentence: 3,
      endInSentence: 4,
    });
    expect(workers[0]?.requests.at(-1)).toMatchObject({ sentence: '学校へ行く。' });
  });

  it('reports a dictionary that cannot be loaded, and tries again', async () => {
    const service = createService();
    answers = ({ id }) => ({ id, ok: false, message: 'No dictionary' });
    await expect(service.getKanjiHint(CONTEXT)).rejects.toThrow('No dictionary');
    answers = works;
    await expect(service.getKanjiHint(CONTEXT)).resolves.toMatchObject({ surface: '行く' });
  });

  it('replaces a worker that has crashed', async () => {
    const service = createService();
    await service.warmUp();
    answers = () => null;
    const waiting = service.getKanjiHint(CONTEXT);
    await vi.waitFor(() => expect(workers[0]?.requests).toHaveLength(2));
    workers[0]?.crash('Out of memory');
    await expect(waiting).rejects.toThrow('Out of memory');
    expect(workers[0]?.isTerminated).toBe(true);

    answers = works;
    await expect(service.getKanjiHint(CONTEXT)).resolves.not.toBeNull();
    expect(workers).toHaveLength(2);
  });

  it.each([
    ['the dictionary', 0, 30_000],
    ['a sentence', 1, 5_000],
  ])('gives up if %s takes too long', async (_, answered, limit) => {
    vi.useFakeTimers();
    const service = createService();
    let count = 0;
    answers = (request) => (count++ < answered ? works(request) : null);
    const outcome = vi.fn<(error: Error) => void>();
    service.getKanjiHint(CONTEXT).catch(outcome);
    await vi.advanceTimersByTimeAsync(limit - 1);
    expect(outcome).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(outcome.mock.calls[0]?.[0].message).toBe('The analyzer took too long');
    expect(workers[0]?.isTerminated).toBe(true);
  });

  it('frees the dictionary, and answers nobody who is still waiting', async () => {
    const service = createService();
    service.dispose();
    answers = () => null;
    const waiting = service.getKanjiHint(CONTEXT);
    service.dispose();
    await expect(waiting).rejects.toThrow('closed');
    expect(workers[0]?.isTerminated).toBe(true);

    answers = works;
    await service.warmUp();
    expect(workers).toHaveLength(2);
    // Late messages of the old worker change nothing.
    workers[0]?.crash('Too late');
    expect(workers[1]?.isTerminated).toBe(false);
  });

  it('reports a browser that refuses to start the worker', async () => {
    const service = new JapaneseService(
      new KuromojiClient(() => {
        throw new Error('Not allowed');
      }),
    );
    await expect(service.getKanjiHint(CONTEXT)).rejects.toThrow('Not allowed');
  });
});
