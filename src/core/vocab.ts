import { katakanaToHiragana } from './japanese-text';
import { normalizeQuery } from './search-text';
import type { SavedVocab } from './types';

const fold = (text: string) => katakanaToHiragana(normalizeQuery(text).toLowerCase());

/** The words that contain `query` anywhere, including their sentence and the title of their book. */
export function filterVocab(items: readonly SavedVocab[], query: string): readonly SavedVocab[] {
  const wanted = fold(query);
  if (wanted === '') return items;
  return items.filter((item) =>
    [item.word, item.reading, item.meaning, item.contextSentence, item.bookTitle].some((text) =>
      fold(text).includes(wanted),
    ),
  );
}
