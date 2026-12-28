import { Capacitor } from '@capacitor/core';
import { Filesystem } from '@capacitor/filesystem';
import { base64ToBytes } from '@/adapters/base64';
import { writeInChunks } from '@/adapters/chunked-write';
import { errorCode, KansoNative, orFallback } from '@/adapters/native/kanso-native';
import { readWithSize } from '@/adapters/read-response';
import { normalizeAppPath } from '@/core/app-path';
import { encodePath, isOwnFile, sortEntries } from '@/core/device-path';
import type { StorageKind } from '@/core/types';
import { appFileLocation as locate } from './app-file-location';
import { pickFile } from './file-input';
import {
  FileUnavailableError,
  type DirectoryEntry,
  type FileSystemAdapter,
  type PickedBookFile,
  type PickedFile,
  type StorageRoot,
} from './types';

/** What a message to the app can carry without trouble. The native side allows no more. */
export const READ_CHUNK_BYTES = 4 * 1024 * 1024;

/** Turns the errors of the native side into the ones that the rest of the app knows. */
async function reachable<T>(path: string, call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    const code = errorCode(error);
    if (code === 'NOT_FOUND') throw new FileUnavailableError('missing', path, { cause: error });
    if (code === 'NO_ACCESS') throw new FileUnavailableError('no-access', path, { cause: error });
    throw error;
  }
}

/**
 * Private files of the app, and files of the device. The latter are either real paths, which need
 * access to all files, or addresses in a folder that the user has picked.
 */
export class AndroidFileSystem implements FileSystemAdapter {
  async readFileBytes(path: string, storageKind: StorageKind): Promise<Uint8Array> {
    if (!isOwnFile(storageKind)) return this.readDeviceFile(path);
    const target = locate(path);
    const file = await Filesystem.stat(target).catch(() => null);
    if (!file) throw new FileUnavailableError('missing', path);
    // Served by the WebView's local server, which avoids pushing base64 through the bridge.
    const response = await fetch(Capacitor.convertFileSrc(file.uri));
    if (!response.ok) throw new FileUnavailableError('missing', path);
    return readWithSize(response, file.size);
  }

  async statFile(path: string, storageKind: StorageKind) {
    if (!isOwnFile(storageKind)) {
      return (await reachable(path, KansoNative.statFile({ path }))).file;
    }
    const file = await Filesystem.stat(locate(path)).catch(() => null);
    return file && { size: file.size, modifiedAt: file.mtime };
  }

  async writeAppFile(relativePath: string, data: Uint8Array): Promise<string> {
    const path = normalizeAppPath(relativePath);
    await writeInChunks(locate(path), data);
    return path;
  }

  async copyIntoAppFiles(path: string, relativePath: string): Promise<string> {
    const target = normalizeAppPath(relativePath);
    const destination = locate(target).path;
    await reachable(path, KansoNative.copyToAppFiles({ path, destination }));
    return target;
  }

  async moveAppFile(from: string, to: string): Promise<string> {
    const [source, target] = [locate(from), locate(to)];
    const folder = target.path.slice(0, target.path.lastIndexOf('/'));
    // Fails if the folder exists. If it does not exist afterwards either, moving the file will tell.
    await Filesystem.mkdir({ ...target, path: folder, recursive: true }).catch(() => undefined);
    await Filesystem.rename({
      from: source.path,
      directory: source.directory,
      to: target.path,
      toDirectory: target.directory,
    });
    return normalizeAppPath(to);
  }

  async deleteAppFile(relativePath: string): Promise<void> {
    const target = locate(relativePath);
    const exists = await Filesystem.stat(target).then(
      () => true,
      () => false,
    );
    if (exists) await Filesystem.deleteFile(target);
  }

  async listDirectory(path: string): Promise<DirectoryEntry[]> {
    const { entries } = await reachable(path, KansoNative.listDirectory({ path }));
    return sortEntries(entries);
  }

  /** The picker shows every file, because Android knows no type for these. */
  async pickDictionaryFile(): Promise<(PickedBookFile & { externalPath: string }) | null> {
    const [file] = await this.pickBookFiles();
    return file ?? null;
  }

  async pickBookFiles(): Promise<(PickedBookFile & { externalPath: string })[]> {
    const { files } = await KansoNative.pickFiles();
    return files.map(({ path, name }) => ({
      name,
      read: () => this.readDeviceFile(path),
      externalPath: path,
    }));
  }

  /** Android would grey out fonts whose type it does not know, so this shows every file. */
  pickFontFile(): Promise<PickedFile | null> {
    return pickFile({});
  }

  /** Files that were synced to the phone often have no type either. */
  pickBackupFile(): Promise<PickedFile | null> {
    return pickFile({});
  }

  canPickDirectory(): boolean {
    return true;
  }

  async pickDirectory(): Promise<StorageRoot | null> {
    return (await KansoNative.pickDirectory()).folder;
  }

  async releaseDirectory(path: string): Promise<void> {
    await KansoNative.releaseDirectory({ path });
  }

  async hasAllFilesAccess(): Promise<boolean> {
    return (await orFallback(KansoNative.hasAllFilesAccess(), { granted: false })).granted;
  }

  async requestAllFilesAccess(): Promise<boolean> {
    return (await orFallback(KansoNative.requestAllFilesAccess(), { granted: false })).granted;
  }

  async getDefaultStorageRoots(): Promise<(StorageRoot & { isPicked?: boolean })[]> {
    return (await orFallback(KansoNative.getDefaultStorageRoots(), { roots: [] })).roots;
  }

  /**
   * The local server of the WebView can also read files of the device, which is many times faster
   * than messages. It reports every problem in the same way, so messages take over if it fails,
   * and say what is wrong.
   */
  private async readDeviceFile(path: string): Promise<Uint8Array> {
    const { file } = await reachable(path, KansoNative.statFile({ path }));
    if (!file) throw new FileUnavailableError('missing', path);
    const isSizeKnown = file.size >= 0;
    const bytes = await streamDeviceFile(path, Math.max(0, file.size));
    if (bytes && (isSizeKnown ? bytes.length === file.size : bytes.length > 0)) return bytes;
    return readInChunks(path, Math.max(0, file.size));
  }
}

async function streamDeviceFile(path: string, size: number): Promise<Uint8Array | null> {
  // Addresses are encoded already. In a path, everything after a `#` or `?` would be lost.
  const source = path.startsWith('content:') ? path : encodePath(path);
  try {
    const response = await fetch(Capacitor.convertFileSrc(source));
    return response.ok ? await readWithSize(response, size) : null;
  } catch (error) {
    // Smaller parts would not help if there is no room for all of them together.
    if (error instanceof RangeError) throw error;
    return null;
  }
}

async function readInChunks(path: string, size: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let offset = 0;
  for (;;) {
    const length = READ_CHUNK_BYTES;
    const { data } = await reachable(path, KansoNative.readFileChunk({ path, offset, length }));
    const chunk = base64ToBytes(data);
    // One part is all there is of most files, so it does not have to be copied.
    if (offset === 0 && chunk.length < length) return chunk;
    chunks.push(chunk);
    offset += chunk.length;
    if (chunk.length < length || offset === size) break;
  }
  const bytes = new Uint8Array(offset);
  let position = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, position);
    position += chunk.length;
  }
  return bytes;
}
