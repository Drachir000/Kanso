import type { PackEntry } from './dict-pack';

/*
 * Open English WordNet as JSON. Some of its files say what the words are, all others what the
 * meanings are:
 *
 *   entries-r.json   { "run": { "v": { "sense": [{ "synset": "01930264-v" }], "form": ["ran"] } } }
 *   verb.motion.json { "01930264-v": { "definition": ["move fast by using one's feet"] } }
 */

const PARTS_OF_SPEECH: Readonly<Record<string, string>> = {
  n: 'noun',
  v: 'verb',
  a: 'adjective',
  s: 'adjective',
  r: 'adverb',
};

/** The rank of a word with one meaning. */
const SINGLE_MEANING_RANK = 100_000;

type JsonObject = Readonly<Record<string, unknown>>;
const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const itemsOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const textsOf = (value: unknown): string[] =>
  itemsOf(value).filter((item): item is string => typeof item === 'string' && item !== '');

/** What a file is about. Null for grammar, which is of no use here. */
export function wordnetFileKind(path: string): 'words' | 'meanings' | null {
  const name = path.replace(/^.*\//, '');
  if (!name.endsWith('.json') || name === 'frames.json') return null;
  return name.startsWith('entries-') ? 'words' : 'meanings';
}

/** Takes one file after the other. All meanings have to come before the first words. */
export class WordnetReader {
  /** Irregular forms such as `went`, with the words that they belong to. */
  readonly forms = new Map<string, Set<string>>();
  private readonly definitions = new Map<string, string>();

  addMeanings(file: unknown): void {
    if (!isObject(file)) return;
    for (const [id, meaning] of Object.entries(file)) {
      const definition = isObject(meaning) ? textsOf(meaning.definition).join('; ') : '';
      if (definition !== '') this.definitions.set(id, definition);
    }
  }

  *readWords(file: unknown): Generator<PackEntry> {
    if (!isObject(file)) return;
    for (const [word, uses] of Object.entries(file)) {
      if (!isObject(uses)) continue;
      // `n-1` and `n-2` are nouns with nothing in common but their spelling.
      for (const [key, use] of Object.entries(uses)) {
        if (!isObject(use)) continue;
        const glosses = itemsOf(use.sense).flatMap((sense) => {
          const id = isObject(sense) ? sense.synset : undefined;
          return (typeof id === 'string' && this.definitions.get(id)) || [];
        });
        if (glosses.length === 0) continue;
        this.addForms(word, textsOf(use.form));
        const [spoken] = itemsOf(use.pronunciation).filter(isObject);
        yield {
          headword: word.normalize('NFC'),
          reading: typeof spoken?.value === 'string' ? spoken.value : '',
          pos: PARTS_OF_SPEECH[key.charAt(0)] ?? '',
          glosses,
          // Nobody has counted these words. But the common ones have the most meanings, and "run"
          // is a verb before it is a noun.
          rank: Math.round(SINGLE_MEANING_RANK / glosses.length),
        };
      }
    }
  }

  private addForms(word: string, forms: readonly string[]): void {
    for (const form of forms) {
      if (form === word) continue;
      const words = this.forms.get(form);
      if (words) words.add(word);
      else this.forms.set(form, new Set([word]));
    }
  }
}
