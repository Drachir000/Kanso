import { getAdapters } from '@/adapters';
import type { DictionaryQuery } from '@/adapters/database/types';
import { FileUnavailableError } from '@/adapters/filesystem/types';
import { HttpError, type HttpProblem } from '@/adapters/http/types';
import {
  buildLookupCandidates,
  describePack,
  dictPacksSchema,
  rankEntries,
  readingsOf,
  toDownloadUrl,
  toKanjiEntry,
  type DictionaryEntry,
  type DictionaryRow,
  type DictPack,
  type KanjiEntry,
  type KanjiRow,
  type LookupCandidates,
} from '@/core/dictionary';
import { canBeJapanese, type SentenceContext, type WordAnalysis } from '@/core/japanese-text';
import { mainLanguage } from '@/core/library-filter';
import { createQueue } from '@/core/queue';
import { hasJapaneseScript } from '@/core/sentence';
import { japaneseService, type JapaneseService } from './japanese-service';
import { loadValue, saveValue } from './stored-values';

export type PackProblem =
  /** No SQLite file, a damaged one, or one with other content. */
  'invalid' | 'unreadable' | 'not-saved' | 'no-address' | HttpProblem;

export type PackImportResult =
  | { status: 'imported'; pack: DictPack; isUpdate: boolean }
  | { status: 'cancelled' }
  | { status: 'failed'; reason: PackProblem; filename: string };

/** What to look up. With its sentence, inflected words are understood much better. */
export interface WordQuery extends Partial<SentenceContext> {
  text: string;
  /** Language of the book, as far as it is known. */
  languageHint?: string;
}

export interface LookupEntry extends DictionaryEntry {
  packName: string;
}

export interface WordLookup {
  /** The form that the answer is about. */
  query: string;
  /** What was looked up, if that is an inflected form of `query`. */
  deconjugatedFrom?: string;
  /** The best ones first. */
  entries: LookupEntry[];
  /** Every kanji of the word that a pack knows. */
  kanji: KanjiEntry[];
}

export type LookupResult = ({ state: 'ready' } & WordLookup) | { state: 'no-packs' | 'packs-off' };

const PACKS_KEY = 'dictPacks';
/** A new pack waits here until it has been checked. */
const INCOMING = 'incoming/dictionary.db';

const MAX_ENTRIES = 25;
/** Many words sound the same, and which one fits best is only known afterwards. */
const MAX_ROWS = 100;
/** More than anybody would select to look up a word. */
const MAX_KANJI = 20;

/** Parts of speech that nobody looks up inside of a phrase: particles, endings and punctuation. */
const FUNCTION_WORDS = ['助詞', '助動詞', '記号'];

/**
 * Dictionary packs, and looking up words in them, offline. Nothing is opened before the first
 * lookup, and nothing is downloaded unless the reader asks for it.
 */
export class DictionaryService {
  /** Only this class changes them, and every lookup needs them. */
  private packs: Promise<readonly DictPack[]> | null = null;
  /** Whether there may be anything to close. */
  private isInUse = false;
  /** Imports share a file, and all changes share a list. */
  private readonly inOrder = createQueue();

  constructor(
    private readonly japanese: Pick<JapaneseService, 'analyzeSelection'> = japaneseService,
  ) {}

  /** In the order in which they were added. */
  listPacks(): Promise<readonly DictPack[]> {
    if (this.packs) return this.packs;
    const loading = loadValue(PACKS_KEY, dictPacksSchema, []);
    this.packs = loading;
    loading.catch(() => {
      if (this.packs === loading) this.packs = null;
    });
    return loading;
  }

  /** Lets the reader pick a pack. Must be called from a user gesture. */
  async importPickedPack(): Promise<PackImportResult> {
    const file = await getAdapters().fileSystem.pickDictionaryFile();
    if (!file) return { status: 'cancelled' };
    const { name, externalPath } = file;
    return this.import(name, async () => {
      const { fileSystem } = getAdapters();
      try {
        // On Android, the file never has to pass through the memory of the app.
        if (externalPath !== undefined) await fileSystem.copyIntoAppFiles(externalPath, INCOMING);
        else await fileSystem.writeAppFile(INCOMING, await file.read());
      } catch (error) {
        throw new ImportError(error instanceof FileUnavailableError ? 'unreadable' : 'not-saved');
      }
    });
  }

  importPackFile({ name, bytes }: { name: string; bytes: Uint8Array }): Promise<PackImportResult> {
    return this.import(name, async () => {
      await getAdapters().fileSystem.writeAppFile(INCOMING, bytes);
    });
  }

  /** `total` is null if the server does not say how large the file is. */
  async importPackFromUrl(
    address: string,
    onProgress: (received: number, total: number | null) => void = () => undefined,
  ): Promise<PackImportResult> {
    const url = toDownloadUrl(address);
    if (url === null) return { status: 'failed', reason: 'no-address', filename: address.trim() };
    const name = fileNameOf(url);
    return this.import(name, async () => {
      try {
        await getAdapters().http.download(url, INCOMING, onProgress);
      } catch (error) {
        throw new ImportError(error instanceof HttpError ? error.reason : 'not-saved');
      }
    });
  }

  togglePack(packId: string, enabled: boolean): Promise<void> {
    return this.inOrder(async () => {
      const packs = await this.listPacks();
      await this.savePacks(packs.map((pack) => (pack.id === packId ? { ...pack, enabled } : pack)));
    });
  }

  deletePack(packId: string): Promise<void> {
    return this.inOrder(async () => {
      const packs = await this.listPacks();
      // The list comes first, so a listed pack always has its file.
      await this.savePacks(packs.filter(({ id }) => id !== packId));
      await this.removeFile(packId);
    });
  }

  /** Rejects only if none of the packs could be read. */
  async lookupWord({ text, languageHint = '', ...context }: WordQuery): Promise<LookupResult> {
    const installed = await this.listPacks();
    if (installed.length === 0) return { state: 'no-packs' };
    const enabled = installed.filter((pack) => pack.enabled);
    if (enabled.length === 0) return { state: 'packs-off' };

    const isJapanese = hasJapaneseScript(text) && canBeJapanese(languageHint);
    const analysis = isJapanese ? await this.analyze(text, context) : null;
    const candidates = buildLookupCandidates({
      surface: text,
      ...(analysis && {
        baseForm: analysis.baseForm,
        readingHiragana: analysis.readingHiragana,
        parts:
          analysis.tokens.length > 1
            ? analysis.tokens
                .filter(({ pos }) => !FUNCTION_WORDS.includes(pos))
                .map(({ basicForm }) => basicForm)
            : [],
      }),
    });

    this.isInUse = true;
    const language = isJapanese ? 'ja' : mainLanguage(languageHint);
    const isOwn = (pack: DictPack) => mainLanguage(pack.language) === language;
    const packs = [...enabled.filter(isOwn), ...enabled.filter((pack) => !isOwn(pack))];
    const answers = await Promise.allSettled(packs.map((pack) => searchPack(pack, candidates)));
    const found = answers.flatMap((answer, index) => {
      if (answer.status === 'fulfilled') return [answer.value];
      console.error(`Could not search the pack "${packs[index]?.id}"`, answer.reason);
      return [];
    });
    if (found.length === 0) throw new Error('No dictionary pack could be read');

    const entries = found.flatMap((answer) => answer.entries).slice(0, MAX_ENTRIES);
    const kanji = candidates.kanji.flatMap(
      (literal) =>
        found.flatMap((answer) => answer.kanji).find((entry) => entry.literal === literal) ?? [],
    );
    return { state: 'ready', ...describeQuery(text, analysis, entries), entries, kanji };
  }

  /** Closes all packs. The next lookup opens them again. */
  async release(): Promise<void> {
    if (!this.isInUse) return;
    this.isInUse = false;
    await getAdapters().dictionaries.release();
  }

  private async analyze(
    text: string,
    { sentence, offsetInSentence, endInSentence }: Partial<SentenceContext>,
  ): Promise<WordAnalysis | null> {
    const hasContext =
      sentence !== undefined && offsetInSentence !== undefined && endInSentence !== undefined;
    try {
      return await this.japanese.analyzeSelection(
        hasContext
          ? { sentence, offsetInSentence, endInSentence }
          : { sentence: text, offsetInSentence: 0, endInSentence: text.length },
      );
    } catch (error) {
      // The word may still be in a dictionary the way it is.
      console.error('Could not analyze a word', error);
      return null;
    }
  }

  private import(name: string, receive: () => Promise<void>): Promise<PackImportResult> {
    return this.inOrder(async () => {
      try {
        await receive();
        return await this.install(name);
      } catch (error) {
        const isKnown = error instanceof ImportError;
        if (!isKnown) console.error('Could not add a dictionary', error);
        await getAdapters()
          .fileSystem.deleteAppFile(INCOMING)
          .catch(() => undefined);
        const reason = isKnown ? error.reason : 'not-saved';
        return { status: 'failed', reason, filename: name };
      }
    });
  }

  private async install(name: string): Promise<PackImportResult> {
    const { dictionaries, fileSystem, nativeHooks } = getAdapters();
    const kind = nativeHooks.isNativeAndroid() ? 'internal' : 'opfs';
    const size = (await fileSystem.statFile(INCOMING, kind))?.size ?? 0;
    const staged = await dictionaries.stage(INCOMING).catch(() => {
      throw new ImportError('invalid');
    });
    let pack: DictPack;
    try {
      const described = await inspectPack(staged.query, { name, size });
      if (!described) throw new ImportError('invalid');
      pack = { ...described, enabled: true, importedAt: Date.now() };
      await staged.commit(pack.id);
    } catch (error) {
      await staged.discard().catch(() => undefined);
      throw error;
    }

    const packs = await this.listPacks();
    const isUpdate = packs.some(({ id }) => id === pack.id);
    try {
      await this.savePacks(
        isUpdate ? packs.map((other) => (other.id === pack.id ? pack : other)) : [...packs, pack],
      );
    } catch (error) {
      if (!isUpdate) await this.removeFile(pack.id);
      throw error;
    }
    return { status: 'imported', pack, isUpdate };
  }

  private async savePacks(packs: readonly DictPack[]): Promise<void> {
    await saveValue(PACKS_KEY, packs);
    this.packs = Promise.resolve(packs);
  }

  /** A file that stays behind wastes some space but breaks nothing. */
  private async removeFile(packId: string): Promise<void> {
    await getAdapters()
      .dictionaries.remove(packId)
      .catch((error: unknown) => console.error(`Could not delete the pack "${packId}"`, error));
  }
}

export const dictionaryService = new DictionaryService();

function fileNameOf(url: string): string {
  const { pathname, host } = new URL(url);
  const name = pathname.split('/').at(-1) ?? '';
  try {
    return decodeURIComponent(name) || host;
  } catch {
    return name;
  }
}

class ImportError extends Error {
  constructor(readonly reason: PackProblem) {
    super(`The dictionary was not added: ${reason}`);
  }
}

/** Null if it is not the kind of database that SPEC.md §3 describes. Without its indexes, it is slow. */
async function inspectPack(query: DictionaryQuery, file: { name: string; size: number }) {
  try {
    const objects = await query<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE name IN
         ('dict_meta', 'entries', 'idx_entries_headword', 'idx_entries_reading', 'kanji_entries')`,
    );
    const hasKanji = objects.some(({ name }) => name === 'kanji_entries');
    if (objects.length !== (hasKanji ? 5 : 4)) return null;

    const meta = await query<{ key: string; value: string }>('SELECT key, value FROM dict_meta');
    // Fails if there are other columns.
    const [first] = await query(`SELECT ${ENTRY_COLUMNS} FROM entries LIMIT 1`);
    if (!first) return null;
    if (hasKanji) await query(`SELECT ${KANJI_COLUMNS} FROM kanji_entries LIMIT 1`);
    const count = async (table: 'entries' | 'kanji_entries') =>
      (await query<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table}`))[0]?.count ?? 0;
    return describePack(new Map(meta.map(({ key, value }) => [key, value])), {
      ...file,
      entryCount: await count('entries'),
      kanjiCount: hasKanji ? await count('kanji_entries') : 0,
    });
  } catch {
    return null;
  }
}

const ENTRY_COLUMNS = 'headword, reading, pos, glosses_json, frequency_rank';
const KANJI_COLUMNS =
  'literal, onyomi_json, kunyomi_json, meanings_json, stroke_count, jlpt_level, grade';

const placeholders = (values: readonly unknown[]) => values.map(() => '?').join(', ');

async function searchPack(
  pack: DictPack,
  candidates: LookupCandidates,
): Promise<{ entries: LookupEntry[]; kanji: KanjiEntry[] }> {
  const { dictionaries } = getAdapters();
  const headwords = [...candidates.words, ...candidates.parts];
  const readings = readingsOf(candidates);
  const literals = candidates.kanji.slice(0, MAX_KANJI);
  const [rows, kanjiRows] = await Promise.all([
    headwords.length === 0
      ? []
      : dictionaries.query<DictionaryRow>(
          pack.id,
          `SELECT ${ENTRY_COLUMNS} FROM entries
           WHERE headword IN (${placeholders(headwords)}) OR reading IN (${placeholders(readings)})
           ORDER BY headword IN (${placeholders(headwords)}) DESC, frequency_rank ASC
           LIMIT ${MAX_ROWS}`,
          [...headwords, ...readings, ...headwords],
        ),
    pack.kanjiCount === 0 || literals.length === 0
      ? []
      : dictionaries.query<KanjiRow>(
          pack.id,
          `SELECT ${KANJI_COLUMNS} FROM kanji_entries WHERE literal IN (${placeholders(literals)})`,
          literals,
        ),
  ]);
  const entries = rankEntries(rows, candidates, MAX_ENTRIES);
  return {
    entries: entries.map((entry) => ({ ...entry, packName: pack.name })),
    kanji: kanjiRows.map(toKanjiEntry),
  };
}

function describeQuery(
  text: string,
  analysis: WordAnalysis | null,
  entries: readonly LookupEntry[],
): Pick<WordLookup, 'query' | 'deconjugatedFrom'> {
  const surface = text.trim();
  const base = analysis?.baseForm ?? '';
  // For several words at once, the analyzer makes up a form that does not exist.
  const isWord = entries.some(({ headword, reading, otherSpellings }) =>
    [headword, reading, ...otherSpellings].includes(base),
  );
  return isWord && base !== surface
    ? { query: base, deconjugatedFrom: surface }
    : { query: surface };
}
