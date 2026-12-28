import { normalizeAppPath } from '@/core/app-path';
import type { StorageKind } from '@/core/types';
import {
  BACKUP_ACCEPT,
  BOOK_ACCEPT,
  DICTIONARY_ACCEPT,
  FONT_ACCEPT,
  pickFile,
  pickFiles,
} from './file-input';
import { KeyValueStore } from './indexed-db';
import {
  FileUnavailableError,
  type DirectoryEntry,
  type FileSystemAdapter,
  type PickedBookFile,
  type PickedFile,
  type StorageRoot,
} from './types';
import { isFolderPath, WebFolders } from './web-folders';

interface FileStat {
  size: number;
  modifiedAt: number;
}

interface AppFileStore {
  read(path: string): Promise<Uint8Array | null>;
  stat(path: string): Promise<FileStat | null>;
  write(path: string, data: Uint8Array): Promise<void>;
  delete(path: string): Promise<void>;
}

/** Kept apart from the database's own OPFS folder. */
const OPFS_FOLDER = 'app-files';

const isNotFound = (error: unknown) =>
  error instanceof DOMException && error.name === 'NotFoundError';

class OpfsFileStore implements AppFileStore {
  async read(path: string): Promise<Uint8Array | null> {
    const file = await this.open(path);
    return file && new Uint8Array(await file.arrayBuffer());
  }

  async stat(path: string): Promise<FileStat | null> {
    const file = await this.open(path);
    return file && { size: file.size, modifiedAt: file.lastModified };
  }

  async write(path: string, data: Uint8Array): Promise<void> {
    const { folder, name } = await this.locate(path, true);
    const writable = await (await folder.getFileHandle(name, { create: true })).createWritable();
    try {
      await writable.write(data as Uint8Array<ArrayBuffer>);
      await writable.close();
    } catch (error) {
      // Discards the partial write, so an existing file keeps its old content.
      await writable.abort().catch(() => undefined);
      throw error;
    }
  }

  async delete(path: string): Promise<void> {
    try {
      const { folder, name } = await this.locate(path, false);
      await folder.removeEntry(name);
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
  }

  private async open(path: string): Promise<File | null> {
    try {
      const { folder, name } = await this.locate(path, false);
      return await (await folder.getFileHandle(name)).getFile();
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  private async locate(path: string, create: boolean) {
    const segments = path.split('/');
    const name = segments.pop() ?? '';
    let folder = await navigator.storage.getDirectory();
    for (const segment of [OPFS_FOLDER, ...segments]) {
      folder = await folder.getDirectoryHandle(segment, { create });
    }
    return { folder, name };
  }
}

/** For browsers without writable OPFS files. */
class IndexedDbFileStore implements AppFileStore {
  private readonly files = new KeyValueStore('kanso-files', 'files');

  async read(path: string): Promise<Uint8Array | null> {
    const value = await this.files.get(path);
    // Not `instanceof Uint8Array`: the value may have been created in another JavaScript realm.
    if (!ArrayBuffer.isView(value)) return null;
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }

  async stat(path: string): Promise<FileStat | null> {
    const bytes = await this.read(path);
    return bytes && { size: bytes.length, modifiedAt: 0 };
  }

  write(path: string, data: Uint8Array): Promise<void> {
    return this.files.set(path, data);
  }

  delete(path: string): Promise<void> {
    return this.files.delete(path);
  }
}

async function selectFileStore(): Promise<AppFileStore> {
  if (
    typeof FileSystemFileHandle !== 'undefined' &&
    'createWritable' in FileSystemFileHandle.prototype
  ) {
    try {
      await navigator.storage.getDirectory();
      return new OpfsFileStore();
    } catch {
      // Blocked by the browser, e.g. in some private windows.
    }
  }
  return new IndexedDbFileStore();
}

export class WebFileSystem implements FileSystemAdapter {
  private files: Promise<AppFileStore> | null = null;
  private readonly folders = new WebFolders();

  async readFileBytes(path: string, storageKind: StorageKind): Promise<Uint8Array> {
    if (isFolderPath(path)) {
      return new Uint8Array(await (await this.folders.getFile(path)).arrayBuffer());
    }
    checkKind(storageKind);
    const data = await (await this.store()).read(normalizeAppPath(path));
    if (!data) throw new FileUnavailableError('missing', path);
    return data;
  }

  async statFile(path: string, storageKind: StorageKind): Promise<FileStat | null> {
    if (isFolderPath(path)) {
      const { size, lastModified } = await this.folders.getFile(path);
      return { size, modifiedAt: lastModified };
    }
    checkKind(storageKind);
    return (await this.store()).stat(normalizeAppPath(path));
  }

  async writeAppFile(relativePath: string, data: Uint8Array): Promise<string> {
    const path = normalizeAppPath(relativePath);
    await (await this.store()).write(path, data);
    return path;
  }

  async copyIntoAppFiles(path: string, relativePath: string): Promise<string> {
    return this.writeAppFile(relativePath, await this.readFileBytes(path, 'external'));
  }

  async moveAppFile(from: string, to: string): Promise<string> {
    const path = await this.writeAppFile(to, await this.readFileBytes(from, 'opfs'));
    await this.deleteAppFile(from);
    return path;
  }

  async deleteAppFile(relativePath: string): Promise<void> {
    await (await this.store()).delete(normalizeAppPath(relativePath));
  }

  listDirectory(path: string): Promise<DirectoryEntry[]> {
    return this.folders.listDirectory(path);
  }

  pickBookFiles(): Promise<PickedBookFile[]> {
    return pickFiles({ accept: BOOK_ACCEPT, multiple: true });
  }

  pickFontFile(): Promise<PickedFile | null> {
    return pickFile({ accept: FONT_ACCEPT });
  }

  pickBackupFile(): Promise<PickedFile | null> {
    return pickFile({ accept: BACKUP_ACCEPT });
  }

  async pickDictionaryFile(): Promise<PickedBookFile | null> {
    const [file] = await pickFiles({ accept: DICTIONARY_ACCEPT, multiple: false });
    return file ?? null;
  }

  canPickDirectory(): boolean {
    return this.folders.isSupported;
  }

  pickDirectory(): Promise<StorageRoot | null> {
    return this.folders.pick();
  }

  releaseDirectory(path: string): Promise<void> {
    return this.folders.release(path);
  }

  hasAllFilesAccess(): Promise<boolean> {
    return Promise.resolve(false);
  }

  requestAllFilesAccess(): Promise<boolean> {
    return Promise.resolve(false);
  }

  /** Only what the user has opened. Browsers show no other part of the computer. */
  async getDefaultStorageRoots(): Promise<(StorageRoot & { isPicked: boolean })[]> {
    if (!this.folders.isSupported) return [];
    return (await this.folders.list()).map((folder) => ({ ...folder, isPicked: true }));
  }

  private store(): Promise<AppFileStore> {
    this.files ??= selectFileStore();
    return this.files;
  }
}

function checkKind(storageKind: StorageKind): void {
  if (storageKind === 'opfs') return;
  throw new Error(`Storage kind "${storageKind}" is not available in the browser`);
}
