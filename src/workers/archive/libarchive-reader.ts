import type { LibarchiveModule } from 'libarchive.js/src/webworker/wasm-gen/libarchive.js';
import { decodeEntryName } from '@/core/archive-path';
import { MAX_IMAGE_HEAD_BYTES } from '@/core/image-size';
import { ArchiveError } from '@/workers/archive-messages';
import {
  ArchiveContents,
  classifyEntry,
  createUnpackedReader,
  type ArchiveReader,
} from './archive-reader';

const REGULAR_FILE = 0o100000;
/** Without UTF-8, libarchive drops files with Japanese names. */
const LOCALE = 'en_US.UTF-8';
const OUT_OF_MEMORY = 'The archive does not fit into memory';

/**
 * Reads RAR and 7z archives, and ZIP archives with rare compression.
 *
 * `isSolid` means that reaching a file takes unpacking everything before it. Then all pages are
 * unpacked right away and the archive itself is dropped, which needs about the same memory.
 */
export async function readWithLibarchive(
  archive: Uint8Array,
  loadWasm: () => Promise<ArrayBuffer>,
  { isSolid }: { isSolid: boolean },
): Promise<ArchiveReader> {
  const library = await Libarchive.create(loadWasm);
  try {
    library.load(archive);
    if (isSolid) return readAll(library);
    return readOnDemand(library);
  } catch (error) {
    throw asArchiveError(error);
  }
}

function readAll(library: Libarchive): ArchiveReader {
  const contents = new ArchiveContents<Uint8Array>();
  library.forEachEntry(({ path, size, read }) => {
    const kind = classifyEntry(path, size);
    if (kind === 'ignored') return;
    const bytes = read(size);
    if (kind === 'comic-info') contents.addComicInfo(path, bytes);
    else contents.addPage(path, size, bytes, () => bytes);
  });
  return createUnpackedReader(contents);
}

function readOnDemand(library: Libarchive): ArchiveReader {
  const contents = new ArchiveContents<number>();
  library.forEachEntry(({ index, path, size, read }) => {
    const kind = classifyEntry(path, size);
    if (kind === 'comic-info') contents.addComicInfo(path, read(size));
    if (kind === 'page') {
      contents.addPage(path, size, read(Math.min(size, MAX_IMAGE_HEAD_BYTES)), () => index);
    }
  });
  return {
    pages: contents.pages,
    comicInfo: contents.comicInfo,
    extract: (path) => {
      const position = contents.locate(path);
      const found: Uint8Array[] = [];
      try {
        library.forEachEntry(({ index, size, read }) => {
          if (index === position) found.push(read(size));
        }, position);
      } catch (error) {
        throw asArchiveError(error);
      }
      const [bytes] = found;
      if (!bytes) throw new ArchiveError('damaged', `"${path}" is missing`);
      return bytes;
    },
  };
}

/** Damaged archives can also make the WASM code itself fail. */
const asArchiveError = (error: unknown): ArchiveError =>
  error instanceof ArchiveError
    ? error
    : new ArchiveError('damaged', String(error), { cause: error });

interface LibarchiveEntry {
  index: number;
  path: string;
  size: number;
  /** Unpacks the beginning of the file. Works once, and only before the next entry. */
  read: (length: number) => Uint8Array;
}

let compiled: Promise<WebAssembly.Module> | null = null;

/**
 * One instance of the WASM module, holding one archive. WASM memory never shrinks, so dropping the
 * instance is the only way to get it back.
 */
class Libarchive {
  private archive: { pointer: number; length: number } | null = null;
  private readonly native;

  static async create(loadWasm: () => Promise<ArrayBuffer>): Promise<Libarchive> {
    const { default: createModule } =
      await import('libarchive.js/src/webworker/wasm-gen/libarchive.js');
    compiled ??= loadWasm().then((binary) => WebAssembly.compile(binary));
    let wasm: WebAssembly.Module;
    try {
      wasm = await compiled;
    } catch (error) {
      compiled = null;
      throw error;
    }
    const module = await new Promise<LibarchiveModule>((resolve, reject) => {
      createModule({
        instantiateWasm: (imports, onReady) => {
          // The library itself would wait forever if this fails.
          WebAssembly.instantiate(wasm, imports).then(onReady).catch(reject);
          return {};
        },
        // The same messages come back as errors.
        print: () => undefined,
        printErr: () => undefined,
      }).then(resolve, reject);
    });
    return new Libarchive(module);
  }

  private constructor(private readonly module: LibarchiveModule) {
    const cwrap: LibarchiveModule['cwrap'] = (...signature) => module.cwrap(...signature);
    this.native = {
      open: cwrap('archive_open', 'number', ['number', 'number', 'string', 'string']) as (
        pointer: number,
        length: number,
        password: string | null,
        locale: string,
      ) => number,
      /** 0 at the end of the archive, and also after an error. */
      nextEntry: cwrap('get_next_entry', 'number', ['number']) as (handle: number) => number,
      /** Returns a pointer that has to be freed, or a negative number after an error. */
      readData: cwrap('get_filedata', 'number', ['number', 'number']) as (
        handle: number,
        length: number,
      ) => number,
      close: cwrap('archive_close', null, ['number']) as (handle: number) => void,
      error: cwrap('archive_error_string', 'string', ['number']) as (handle: number) => string,
      hasEncrypted: cwrap('archive_read_has_encrypted_entries', 'number', ['number']) as (
        handle: number,
      ) => number,
      entryName: cwrap('archive_entry_pathname', 'number', ['number']) as (entry: number) => number,
      entryType: cwrap('archive_entry_filetype', 'number', ['number']) as (entry: number) => number,
      entrySize: cwrap('archive_entry_size', 'number', ['number']) as (entry: number) => number,
      isEncrypted: cwrap('archive_entry_is_encrypted', 'number', ['number']) as (
        entry: number,
      ) => number,
    };
  }

  /** Copies the archive into the memory of the module. */
  load(bytes: Uint8Array): void {
    const pointer = this.allocate(bytes.length);
    this.module.HEAPU8.set(bytes, pointer);
    this.archive = { pointer, length: bytes.length };
  }

  /** Goes through all files from the start, up to the one with the index `last`. */
  forEachEntry(visit: (entry: LibarchiveEntry) => void, last = Infinity): void {
    const { native, archive } = this;
    if (!archive) throw new Error('No archive is open');
    const handle = native.open(archive.pointer, archive.length, null, LOCALE);
    try {
      for (let index = 0; index <= last; index += 1) {
        const entry = native.nextEntry(handle);
        if (entry === 0) {
          const problem = native.error(handle);
          // No message means that this is the end.
          if (problem !== '') throw this.failure(handle, problem);
          return;
        }
        if (native.entryType(entry) !== REGULAR_FILE) continue;
        const path = this.readName(native.entryName(entry));
        const isEncrypted = native.isEncrypted(entry) !== 0;
        visit({
          index,
          path,
          size: native.entrySize(entry) >>> 0,
          read: (length) => {
            if (isEncrypted) throw new ArchiveError('encrypted', `"${path}" is encrypted`);
            return this.read(handle, length);
          },
        });
      }
    } finally {
      native.close(handle);
    }
  }

  private read(handle: number, length: number): Uint8Array {
    // The native function does not check whether it got memory.
    this.module._free(this.allocate(length));
    const pointer = this.native.readData(handle, length);
    if (pointer < 0) throw this.failure(handle, this.native.error(handle));
    const bytes = this.module.HEAPU8.slice(pointer, pointer + length);
    this.module._free(pointer);
    return bytes;
  }

  private readName(pointer: number): string {
    if (pointer === 0) return '';
    const { HEAPU8 } = this.module;
    return decodeEntryName(HEAPU8.subarray(pointer, HEAPU8.indexOf(0, pointer)));
  }

  private failure(handle: number, message: string): ArchiveError {
    const isEncrypted =
      this.native.hasEncrypted(handle) > 0 || /encrypt|passphrase|crypto/i.test(message);
    return new ArchiveError(isEncrypted ? 'encrypted' : 'damaged', message);
  }

  private allocate(length: number): number {
    const pointer = this.module._malloc(length);
    if (pointer === 0) throw new ArchiveError('too-large', OUT_OF_MEMORY);
    return pointer;
  }
}
