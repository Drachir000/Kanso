import { inflateSync } from 'fflate';
import { loadSqlite } from '@/adapters/database/sqlite-wasm-engine';
import type { PackMeta } from '@/core/dict-pack';
import { FreedictReader } from '@/core/freedict';
import { JMDICT_ATTRIBUTION, JmdictReader, KanjidicReader } from '@/core/jmdict';
import { WordnetReader, wordnetFileKind } from '@/core/wordnet';
import { readPackedData, readZipDirectory, type ZipEntry } from '@/core/zip-directory';
import { Libarchive } from '@/workers/archive/libarchive';
import type { BuildProgress, BuildRequest } from '@/workers/dict-builder-messages';
import { PackWriter } from './pack-writer';

/** How much of a file is unpacked at a time. German has 450 MB, more than any text can hold. */
const PIECE_BYTES = 1024 * 1024;
/** How much of a packed file is read at a time. */
const PACKED_PIECE_BYTES = 64 * 1024;

/** What only the files say about a dictionary. */
interface Findings extends Partial<Pick<PackMeta, 'version' | 'attribution'>> {
  forms?: ReadonlyMap<string, ReadonlySet<string>>;
}

interface Tools {
  writer: PackWriter;
  loadLibarchive: () => Promise<ArrayBuffer>;
  /** How much of the work is done, 0..1. */
  report: (fraction: number) => void;
}

type Compile = (files: Uint8Array[], tools: Tools) => Promise<Findings>;

/** Turns the original files of a dictionary into a pack (SPEC.md §3). Rejects if anything is wrong. */
export async function buildPack(
  { format, files, meta }: BuildRequest,
  options: {
    loadLibarchive: () => Promise<ArrayBuffer>;
    onProgress: (progress: BuildProgress) => void;
  },
): Promise<Uint8Array> {
  const { loadLibarchive, onProgress } = options;
  onProgress({ phase: 'unpacking', fraction: null });
  const writer = new PackWriter(await loadSqlite());
  try {
    let percent = -1;
    const report = (fraction: number) => {
      // A message for each piece would be thousands.
      const next = Math.floor(fraction * 100);
      if (next === percent) return;
      percent = next;
      onProgress({ phase: 'compiling', fraction });
    };
    const found = await COMPILERS[format](files, { writer, loadLibarchive, report });
    onProgress({ phase: 'saving', fraction: null });
    const { version = '', attribution = '', forms = new Map() } = found;
    return writer.finish(
      {
        ...meta,
        version: meta.version || version,
        attribution: meta.attribution || attribution,
      },
      forms,
    );
  } finally {
    writer.close();
  }
}

const compileWordnet: Compile = ([archive], { writer, report }) => {
  const entries = archive && readZipDirectory(archive);
  if (!entries) throw new Error('This is no complete ZIP file');
  const wordnet = new WordnetReader();
  const ofKind = (kind: 'words' | 'meanings') =>
    entries.filter(({ path }) => wordnetFileKind(path) === kind);
  const [meanings, words] = [ofKind('meanings'), ofKind('words')];
  const total = [...meanings, ...words].reduce((sum, { size }) => sum + size, 0);
  let done = 0;
  const read = (entry: ZipEntry): unknown => {
    report(done / total);
    done += entry.size;
    return JSON.parse(new TextDecoder().decode(unzip(archive, entry)));
  };
  for (const entry of meanings) wordnet.addMeanings(read(entry));
  for (const entry of words) {
    for (const word of wordnet.readWords(read(entry))) writer.addEntry(word);
  }
  return Promise.resolve({ forms: wordnet.forms });
};

function unzip(archive: Uint8Array, entry: ZipEntry): Uint8Array {
  const packed = readPackedData(archive, entry);
  if (!packed || entry.isEncrypted) throw new Error(`"${entry.path}" cannot be read`);
  if (entry.method === 0) return packed;
  const content = inflateSync(packed, { out: new Uint8Array(entry.size) });
  if (content.length !== entry.size) throw new Error(`"${entry.path}" is damaged`);
  return content;
}

const compileJmdict: Compile = async ([words, characters], { writer, report }) => {
  if (!words || !characters) throw new Error('A file is missing');
  const total = words.length + characters.length;
  const jmdict = new JmdictReader();
  for await (const { text, received } of gunzip(words)) {
    report(received / total);
    for (const entry of jmdict.read(text)) writer.addEntry(entry);
  }
  const kanjidic = new KanjidicReader();
  for await (const { text, received } of gunzip(characters)) {
    report((words.length + received) / total);
    for (const kanji of kanjidic.read(text)) writer.addKanji(kanji);
  }
  return { version: jmdict.version, attribution: JMDICT_ATTRIBUTION };
};

/** Unpacks a text in pieces. `received` counts the packed bytes. Rejects if the end is missing. */
async function* gunzip(file: Uint8Array): AsyncGenerator<{ text: string; received: number }> {
  let received = 0;
  const packed = new ReadableStream<BufferSource>({
    pull: (controller) => {
      if (received >= file.length) {
        controller.close();
        return;
      }
      const piece = file.subarray(received, received + PACKED_PIECE_BYTES);
      received += piece.length;
      controller.enqueue(piece as Uint8Array<ArrayBuffer>);
    },
  });
  const reader = packed
    .pipeThrough(new DecompressionStream('gzip'))
    .pipeThrough(new TextDecoderStream())
    .getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    yield { text: value, received };
  }
}

const compileFreedict: Compile = async ([archive], { writer, loadLibarchive, report }) => {
  if (!archive) throw new Error('A file is missing');
  const library = await Libarchive.create(loadLibarchive);
  library.load(archive);
  const freedict = new FreedictReader();
  library.forEachEntry(({ path, size, read }) => {
    // The others are its licence, style sheets and the like.
    if (!path.endsWith('.tei')) return;
    const decoder = new TextDecoder();
    for (let start = 0; start < size; start += PIECE_BYTES) {
      report(start / size);
      const piece = read(Math.min(PIECE_BYTES, size - start));
      const text = decoder.decode(piece, { stream: true });
      for (const entry of freedict.read(text)) writer.addEntry(entry);
    }
  });
  return { attribution: freedict.attribution };
};

const COMPILERS: Readonly<Record<BuildRequest['format'], Compile>> = {
  wordnet: compileWordnet,
  jmdict: compileJmdict,
  freedict: compileFreedict,
};
