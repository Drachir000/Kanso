import { getAdapters } from '@/adapters';
import type { DictionaryQuery } from '@/adapters/database/types';
import { FileUnavailableError } from '@/adapters/filesystem/types';
import { HttpError, isSuccess, problemOfStatus, type HttpProblem } from '@/adapters/http/types';
import { formKey, META_KEYS } from '@/core/dict-pack';
import {
  buildLookupCandidates,
  describePack,
  dictPacksSchema,
  parseStringList,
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
import {
  DICTIONARY_CATALOG,
  downloadSizeOf,
  findRecommendedPacksForLanguage,
  parseFreedictCatalog,
  primaryLanguage,
  type CatalogPack,
} from '@/core/dictionary-catalog';
import { canBeEnglish, englishBaseForms, englishPositiveForms } from '@/core/english-forms';
import { canBeJapanese, type SentenceContext, type WordAnalysis } from '@/core/japanese-text';
import { createQueue } from '@/core/queue';
import { hasJapaneseScript } from '@/core/sentence';
import type { BuildProgress } from '@/workers/dict-builder-messages';
import { buildDictionary } from './dict-builder-client';
import { japaneseService, type JapaneseService } from './japanese-service';
import { loadValue, saveValue } from './stored-values';

export type PackProblem =
  /** No SQLite file, a damaged one, or one with other content. */
  | 'invalid'
  /** The original files were damaged, or there was not enough memory. */
  | 'not-built'
  | 'unreadable'
  | 'not-saved'
  | 'no-address'
  | HttpProblem;

export type PackImportResult =
  | { status: 'imported'; pack: DictPack; isUpdate: boolean }
  | { status: 'cancelled' }
  | { status: 'failed'; reason: PackProblem; filename: string };

/** `fraction` is 0..1 for the current phase, or null if nobody knows. */
export interface InstallProgress {
  phase: 'downloading' | BuildProgress['phase'];
  fraction: number | null;
}

/** Why words of a language cannot be found. */
export type DictionaryGap =
  /** `pack` is what Kanso recommends. Null if it has to be found in the settings. */
  | { state: 'missing'; language: string; pack: CatalogPack | null }
  | { state: 'turned-off'; language: string };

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
/** The files that a pack is made from. */
const sourcePath = (index: number) => `incoming/dictionary-source-${index}`;
const FREEDICT_LIST = 'https://freedict.org/freedict-database.json';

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
  /** Compiling one pack takes enough memory. These do not keep the other changes waiting. */
  private readonly installInOrder = createQueue();
  private morePacks: Promise<readonly CatalogPack[]> | null = null;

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
        await getAdapters().http.download({ url }, INCOMING, onProgress);
      } catch (error) {
        throw new ImportError(error instanceof HttpError ? error.reason : 'not-saved');
      }
    });
  }

  /**
   * Downloads the original files of a dictionary, and turns them into a pack on this device. Only for
   * dictionaries from the catalog or from `fetchMoreCatalogPacks()`.
   */
  installCatalogPack(
    packId: string,
    options: { onProgress?: (progress: InstallProgress) => void; signal?: AbortSignal } = {},
  ): Promise<PackImportResult> {
    const { onProgress = () => undefined, signal } = options;
    return this.installInOrder(async () => {
      const loaded = (await this.morePacks?.catch(() => null)) ?? [];
      const pack = [...loaded, ...DICTIONARY_CATALOG].find(({ id }) => id === packId);
      if (!pack) throw new Error(`There is no dictionary "${packId}"`);
      try {
        const files = await this.downloadSources(pack, onProgress, signal);
        const bytes = await compile(pack, files, onProgress, signal);
        const { fileSystem } = getAdapters();
        return await this.import(
          pack.name,
          async () => {
            await fileSystem.writeAppFile(INCOMING, bytes);
          },
          signal,
        );
      } catch (error) {
        return this.explain(error, pack.name, signal);
      }
    });
  }

  /** Asks FreeDict which dictionaries it has. Only when the reader wants to see them. */
  fetchMoreCatalogPacks(): Promise<readonly CatalogPack[]> {
    if (this.morePacks) return this.morePacks;
    const urlsOf = (packs: readonly CatalogPack[]) => packs.map(({ files }) => files[0]?.url);
    const known = urlsOf(DICTIONARY_CATALOG);
    const loading = getAdapters()
      .http.get({ url: FREEDICT_LIST })
      .then(({ status, body }) => {
        if (!isSuccess(status)) throw new HttpError(problemOfStatus(status));
        return parseFreedictCatalog(JSON.parse(body));
      })
      // A newer version of a known one stays in the list, and is what gets installed then.
      .then((packs) => packs.filter((pack) => !urlsOf([pack]).some((url) => known.includes(url))));
    this.morePacks = loading;
    loading.catch(() => {
      if (this.morePacks === loading) this.morePacks = null;
    });
    return loading;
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

    this.isInUse = true;
    const language = languageOf(text, languageHint);
    const isJapanese = language === 'ja' && hasJapaneseScript(text);
    const analysis = isJapanese ? await this.analyze(text, context) : null;
    const isEnglish = !isJapanese && canBeEnglish(languageHint);
    const candidates = isEnglish
      ? await findEnglishCandidates(text, enabled)
      : findCandidates(text, analysis);

    const isOwn = (pack: DictPack) => primaryLanguage(pack.language) === language;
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
    const base = isEnglish ? englishBaseOf(text, entries) : (analysis?.baseForm ?? '');
    return { state: 'ready', ...describeQuery(text, base, entries), entries, kanji };
  }

  /** Whether there is no dictionary in use for the language of a word. Null if there is one. */
  async findGap({ text, languageHint = '' }: WordQuery): Promise<DictionaryGap | null> {
    const language = languageOf(text, languageHint);
    if (language === '') return null;
    const packs = (await this.listPacks()).filter(
      (pack) => primaryLanguage(pack.language) === language,
    );
    if (packs.some(({ enabled }) => enabled)) return null;
    if (packs.length > 0) return { state: 'turned-off', language };
    const [pack = null] = findRecommendedPacksForLanguage(language, packs);
    return { state: 'missing', language, pack };
  }

  /**
   * Closes all packs. The next lookup opens them again. Waits for a pack that is just being added,
   * because that is open, too.
   */
  async release(): Promise<void> {
    if (!this.isInUse) return;
    this.isInUse = false;
    await this.inOrder(async () => {
      // Somebody may have asked for another word meanwhile.
      if (!this.isInUse) await getAdapters().dictionaries.release();
    });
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

  private async downloadSources(
    pack: CatalogPack,
    onProgress: (progress: InstallProgress) => void,
    signal: AbortSignal | undefined,
  ): Promise<Uint8Array[]> {
    const { fileSystem, http } = getAdapters();
    const total = downloadSizeOf(pack);
    const files: Uint8Array[] = [];
    let before = 0;
    signal?.throwIfAborted();
    onProgress({ phase: 'downloading', fraction: 0 });
    for (const [index, { url, size }] of pack.files.entries()) {
      const path = sourcePath(index);
      try {
        const report = (received: number) => {
          // The file may have grown since the catalog was made.
          const fraction = Math.min(1, (before + received) / total);
          onProgress({ phase: 'downloading', fraction });
        };
        await http.download({ url }, path, report, signal);
        files.push(await fileSystem.readFileBytes(path, appStorage()));
      } catch (error) {
        throw error instanceof HttpError ? new ImportError(error.reason) : error;
      } finally {
        await deleteQuietly(path);
      }
      before += size;
    }
    return files;
  }

  private import(
    name: string,
    receive: () => Promise<void>,
    signal?: AbortSignal,
  ): Promise<PackImportResult> {
    return this.inOrder(async () => {
      try {
        await receive();
        return await this.install(name, signal);
      } catch (error) {
        await deleteQuietly(INCOMING);
        return this.explain(error, name, signal);
      }
    });
  }

  private explain(error: unknown, name: string, signal: AbortSignal | undefined): PackImportResult {
    if (signal?.aborted) return { status: 'cancelled' };
    const isKnown = error instanceof ImportError;
    if (!isKnown) console.error('Could not add a dictionary', error);
    return { status: 'failed', reason: isKnown ? error.reason : 'not-saved', filename: name };
  }

  private async install(name: string, signal?: AbortSignal): Promise<PackImportResult> {
    const { dictionaries, fileSystem } = getAdapters();
    const size = (await fileSystem.statFile(INCOMING, appStorage()))?.size ?? 0;
    const staged = await dictionaries.stage(INCOMING).catch(() => {
      throw new ImportError('invalid');
    });
    let pack: DictPack;
    try {
      const described = await inspectPack(staged.query, { name, size });
      if (!described) throw new ImportError('invalid');
      pack = { ...described, enabled: true, importedAt: Date.now() };
      // The last moment when nothing has changed yet.
      signal?.throwIfAborted();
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

/** Where the app files are. */
const appStorage = () => (getAdapters().nativeHooks.isNativeAndroid() ? 'internal' : 'opfs');

/** A file that stays behind is replaced the next time. */
const deleteQuietly = (path: string) =>
  getAdapters()
    .fileSystem.deleteAppFile(path)
    .catch(() => undefined);

/** Runs in a worker that is gone afterwards. */
async function compile(
  { id, name, language, format, version, attribution, files: sources }: CatalogPack,
  files: Uint8Array[],
  onProgress: (progress: InstallProgress) => void,
  signal: AbortSignal | undefined,
): Promise<Uint8Array> {
  const source = sources.map(({ url }) => url).join(' ');
  const meta = { id, name, language, version, attribution, source };
  try {
    return await buildDictionary({ format, files, meta }, { onProgress, signal });
  } catch (error) {
    if (!signal?.aborted) console.error(`Could not build the dictionary "${id}"`, error);
    throw new ImportError('not-built');
  }
}

/** Language of a word, in two letters. Empty if nobody knows. */
const languageOf = (text: string, languageHint: string): string =>
  hasJapaneseScript(text) && canBeJapanese(languageHint) ? 'ja' : primaryLanguage(languageHint);

function findCandidates(text: string, analysis: WordAnalysis | null): LookupCandidates {
  if (!analysis) return buildLookupCandidates({ surface: text });
  const { baseForm, readingHiragana, tokens } = analysis;
  const parts = tokens
    .filter(({ pos }) => !FUNCTION_WORDS.includes(pos))
    .map(({ basicForm }) => basicForm);
  return buildLookupCandidates({
    surface: text,
    baseForm,
    readingHiragana,
    parts: tokens.length > 1 ? parts : [],
  });
}

/** Without an analyzer for English, everything that the word may be a form of is looked up. */
async function findEnglishCandidates(
  text: string,
  packs: readonly DictPack[],
): Promise<LookupCandidates> {
  const { words } = buildLookupCandidates({ surface: text });
  const lists = await Promise.all(
    packs
      .filter(({ language }) => primaryLanguage(language) === 'en')
      .map((pack) => findIrregularForms(pack, words)),
  );
  return buildLookupCandidates({
    surface: text,
    possibleForms: [...lists.flat(), ...words.flatMap(englishBaseForms)],
    parts: words.flatMap(englishPositiveForms),
  });
}

/** What the pack knows about words such as "went". */
async function findIrregularForms(pack: DictPack, words: readonly string[]): Promise<string[]> {
  if (words.length === 0) return [];
  try {
    const rows = await getAdapters().dictionaries.query<{ value: string }>(
      pack.id,
      `SELECT value FROM dict_meta WHERE key IN (${placeholders(words)})`,
      words.map(formKey),
    );
    return rows.flatMap(({ value }) => parseStringList(value));
  } catch {
    // The search in the same pack reports that.
    return [];
  }
}

/** The word that an English one is a form of. Empty if there is an entry for the word itself. */
function englishBaseOf(text: string, entries: readonly LookupEntry[]): string {
  const { words } = buildLookupCandidates({ surface: text });
  const isItself = entries.some(({ headword }) => words.includes(headword));
  return isItself ? '' : (entries[0]?.headword ?? '');
}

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

    const meta = await query<{ key: string; value: string }>(
      `SELECT key, value FROM dict_meta WHERE key IN (${placeholders(META_KEYS)})`,
      [...META_KEYS],
    );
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
  base: string,
  entries: readonly LookupEntry[],
): Pick<WordLookup, 'query' | 'deconjugatedFrom'> {
  const surface = text.trim();
  // For several words at once, the analyzer makes up a form that does not exist.
  const isWord = entries.some(({ headword, reading, otherSpellings }) =>
    [headword, reading, ...otherSpellings].includes(base),
  );
  return isWord && base !== '' && base !== surface
    ? { query: base, deconjugatedFrom: surface }
    : { query: surface };
}
