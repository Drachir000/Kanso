import { normalizeAppPath } from '@/core/app-path';
import type { StorageKind } from '@/core/types';
import { BOOK_ACCEPT, FONT_ACCEPT, pickFiles } from './file-input';
import type { DirectoryEntry, FileSystemAdapter, PickedFile } from './types';

interface AppFileStore {
  read(path: string): Promise<Uint8Array | null>;
  write(path: string, data: Uint8Array): Promise<void>;
  delete(path: string): Promise<void>;
}

/** Kept apart from the database's own OPFS folder. */
const OPFS_FOLDER = 'app-files';

const isNotFound = (error: unknown) =>
  error instanceof DOMException && error.name === 'NotFoundError';

class OpfsFileStore implements AppFileStore {
  async read(path: string): Promise<Uint8Array | null> {
    try {
      const { folder, name } = await this.locate(path, false);
      const file = await (await folder.getFileHandle(name)).getFile();
      return new Uint8Array(await file.arrayBuffer());
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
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

const IDB_NAME = 'kanso-files';
const IDB_STORE = 'files';

const settled = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });

/** Resolves once the data is stored. A successful request alone can still be rolled back. */
const committed = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('IndexedDB transaction was aborted'));
  });

/** For browsers without writable OPFS files. */
class IndexedDbFileStore implements AppFileStore {
  private connection: Promise<IDBDatabase> | null = null;

  async read(path: string): Promise<Uint8Array | null> {
    const transaction = await this.begin('readonly');
    const value = await settled<unknown>(transaction.objectStore(IDB_STORE).get(path));
    // Not `instanceof Uint8Array`: the value may have been created in another JavaScript realm.
    if (!ArrayBuffer.isView(value)) return null;
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }

  async write(path: string, data: Uint8Array): Promise<void> {
    const transaction = await this.begin('readwrite');
    transaction.objectStore(IDB_STORE).put(data, path);
    await committed(transaction);
  }

  async delete(path: string): Promise<void> {
    const transaction = await this.begin('readwrite');
    transaction.objectStore(IDB_STORE).delete(path);
    await committed(transaction);
  }

  private async begin(mode: IDBTransactionMode): Promise<IDBTransaction> {
    this.connection ??= this.open();
    return (await this.connection).transaction(IDB_STORE, mode);
  }

  private open(): Promise<IDBDatabase> {
    const request = indexedDB.open(IDB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(IDB_STORE);
    return settled(request);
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

  async readFileBytes(path: string, storageKind: StorageKind): Promise<Uint8Array> {
    if (storageKind !== 'opfs') {
      throw new Error(`Storage kind "${storageKind}" is not available in the browser`);
    }
    const data = await (await this.store()).read(normalizeAppPath(path));
    if (!data) throw new Error(`File not found: ${path}`);
    return data;
  }

  async writeAppFile(relativePath: string, data: Uint8Array): Promise<string> {
    const path = normalizeAppPath(relativePath);
    await (await this.store()).write(path, data);
    return path;
  }

  async deleteAppFile(relativePath: string): Promise<void> {
    await (await this.store()).delete(normalizeAppPath(relativePath));
  }

  pickBookFiles(): Promise<PickedFile[]> {
    return pickFiles({ accept: BOOK_ACCEPT, multiple: true });
  }

  async pickFontFile(): Promise<PickedFile | null> {
    const [font] = await pickFiles({ accept: FONT_ACCEPT, multiple: false });
    return font ?? null;
  }

  // Browsers cannot browse the device, so these report "nothing there".

  listDirectory(): Promise<DirectoryEntry[]> {
    return Promise.resolve([]);
  }

  hasAllFilesAccess(): Promise<boolean> {
    return Promise.resolve(false);
  }

  requestAllFilesAccess(): Promise<boolean> {
    return Promise.resolve(false);
  }

  getDefaultStorageRoots(): Promise<{ label: string; path: string }[]> {
    return Promise.resolve([]);
  }

  private store(): Promise<AppFileStore> {
    this.files ??= selectFileStore();
    return this.files;
  }
}
