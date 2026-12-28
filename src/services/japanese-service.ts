import {
  analyzeTokensAt,
  resolveHintFromTokens,
  type KanjiHint,
  type SentenceContext,
  type WordAnalysis,
} from '@/core/japanese-text';
import { KuromojiClient } from './kuromoji-client';

/** The part of `KuromojiClient` that is used here, so that tests can replace it. */
export type JapaneseAnalyzer = Pick<KuromojiClient, 'warmUp' | 'tokenize' | 'dispose'>;

/**
 * Knows how Japanese words are read, offline. Nothing is loaded before the first call.
 *
 * Always pass the whole sentence: 行 is read differently in `学校へ行く` and `式を行う`.
 */
export class JapaneseService {
  constructor(private readonly analyzer: JapaneseAnalyzer = new KuromojiClient()) {}

  /** Loads the dictionary ahead of time. Everything else would do that by itself. */
  warmUp(): Promise<void> {
    return this.analyzer.warmUp();
  }

  /**
   * The reading of the word at a place in a sentence. Null if it has no kanji, or if the dictionary
   * does not know it. Rejects if the analyzer does not work.
   */
  async getKanjiHint(context: SentenceContext): Promise<KanjiHint | null> {
    const tokens = await this.analyzer.tokenize(context.sentence);
    return resolveHintFromTokens(tokens, context.offsetInSentence, context.endInSentence);
  }

  /** Everything about the selected words, also if they have no kanji. For looking them up. */
  async analyzeSelection(context: SentenceContext): Promise<WordAnalysis | null> {
    const tokens = await this.analyzer.tokenize(context.sentence);
    return analyzeTokensAt(tokens, context.offsetInSentence, context.endInSentence);
  }

  /** Frees the memory of the dictionary. The next call loads it again. */
  dispose(): void {
    this.analyzer.dispose();
  }
}

export const japaneseService = new JapaneseService();
