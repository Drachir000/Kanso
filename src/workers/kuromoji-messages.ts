import type { JapaneseToken } from '@/core/japanese-text';

/** Message contract between `kuromoji-client.ts` and `kuromoji.worker.ts`. */
export type KuromojiCommand =
  /** Loads the dictionary, which takes a moment. Answers once words can be looked up. */
  { type: 'warmUp' } | { type: 'tokenize'; sentence: string };

export type KuromojiRequest = KuromojiCommand & { id: number };

export type KuromojiResponse =
  { id: number; ok: true; value: unknown } | { id: number; ok: false; message: string };

/** The answer to `tokenize` is a list of these. Their surfaces add up to the sentence. */
export type KuromojiToken = JapaneseToken;
