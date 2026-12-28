import { vi, type Mock } from 'vitest';
import type { DatabaseAdapter } from '../../src/adapters/database/types';
import { WebDictionaries } from '../../src/adapters/database/web-dictionaries';
import {
  FileUnavailableError,
  type DirectoryEntry,
  type FileSystemAdapter,
  type PickedFile,
} from '../../src/adapters/filesystem/types';
import type { HttpAdapter } from '../../src/adapters/http/types';
import type { NativeHooksAdapter } from '../../src/adapters/native/types';
import { isBookFilename, sortEntries } from '../../src/core/device-path';
import type { StorageKind } from '../../src/core/types';
import { InThreadDictionaryClient } from './in-thread-dictionary-client';

interface DeviceFile {
  bytes: Uint8Array;
  modifiedAt: number;
}

/** App files and files of the device, both kept in maps. */
export class MemoryFileSystem implements Partial<FileSystemAdapter> {
  readonly files = new Map<string, Uint8Array>();
  /** Files of the reader by their full path. Nothing in here ever deletes one. */
  readonly device = new Map<string, DeviceFile>();
  /** Folders and files that Kanso is not allowed to read at the moment. */
  readonly locked = new Set<string>();
  /** The files whose content was loaded. */
  readonly reads: string[] = [];
  /** What the reader picks next. Null cancels. */
  nextFont: PickedFile | null = null;
  nextDictionary: PickedFile | null = null;
  nextBackup: PickedFile | null = null;

  pickFontFile(): Promise<PickedFile | null> {
    return Promise.resolve(this.nextFont);
  }

  pickBackupFile(): Promise<PickedFile | null> {
    return Promise.resolve(this.nextBackup);
  }

  pickDictionaryFile() {
    const file = this.nextDictionary;
    return Promise.resolve(
      file && { name: file.name, read: () => Promise.resolve(file.bytes.slice()) },
    );
  }

  async readFileBytes(path: string, storageKind: StorageKind): Promise<Uint8Array> {
    const bytes = this.find(path, storageKind);
    if (!bytes) throw new FileUnavailableError('missing', path);
    this.reads.push(path);
    // A copy, because whoever reads a file may give its bytes away.
    return Promise.resolve(bytes.slice());
  }

  async statFile(path: string, storageKind: StorageKind) {
    const bytes = this.find(path, storageKind);
    const modifiedAt = this.device.get(path)?.modifiedAt ?? 0;
    return Promise.resolve(bytes ? { size: bytes.length, modifiedAt } : null);
  }

  async copyIntoAppFiles(path: string, relativePath: string): Promise<string> {
    const bytes = this.find(path, 'external');
    if (!bytes) throw new FileUnavailableError('missing', path);
    return this.writeAppFile(relativePath, bytes);
  }

  async moveAppFile(from: string, to: string): Promise<string> {
    const bytes = this.files.get(from);
    if (!bytes) throw new FileUnavailableError('missing', from);
    this.files.delete(from);
    return this.writeAppFile(to, bytes);
  }

  /** Paths of folders are never stored, so an empty folder looks like one that does not exist. */
  async listDirectory(path: string): Promise<DirectoryEntry[]> {
    this.checkAccess(path);
    const entries = new Map<string, DirectoryEntry>();
    for (const [filePath, { bytes, modifiedAt }] of this.device) {
      if (!filePath.startsWith(`${path}/`)) continue;
      const [name = '', ...below] = filePath.slice(path.length + 1).split('/');
      const isDirectory = below.length > 0;
      if (!isDirectory && !isBookFilename(name)) continue;
      const size = isDirectory ? 0 : bytes.length;
      entries.set(name, { name, path: `${path}/${name}`, isDirectory, size, modifiedAt });
    }
    if (entries.size === 0) throw new FileUnavailableError('missing', path);
    return Promise.resolve(sortEntries([...entries.values()]));
  }

  putOnDevice(path: string, bytes: Uint8Array, modifiedAt = 1): void {
    this.device.set(path, { bytes, modifiedAt });
  }

  private find(path: string, storageKind: StorageKind): Uint8Array | undefined {
    if (storageKind === 'internal' || storageKind === 'opfs') return this.files.get(path);
    this.checkAccess(path);
    return this.device.get(path)?.bytes;
  }

  private checkAccess(path: string): void {
    const isLocked = [...this.locked].some((at) => path === at || path.startsWith(`${at}/`));
    if (isLocked) throw new FileUnavailableError('no-access', path);
  }

  writeAppFile(path: string, data: Uint8Array): Promise<string> {
    this.files.set(path, data);
    return Promise.resolve(path);
  }

  deleteAppFile(path: string): Promise<void> {
    this.files.delete(path);
    return Promise.resolve();
  }
}

export interface TestAdapters {
  database: DatabaseAdapter;
  fileSystem: MemoryFileSystem;
  /** The real ones, with SQLite in the same thread. */
  dictionaries: WebDictionaries;
  /** Fails unless a test says what a server answers. */
  http: { [Method in keyof HttpAdapter]: Mock<HttpAdapter[Method]> };
  nativeHooks: Pick<
    NativeHooksAdapter,
    | 'isNativeAndroid'
    | 'setImmersiveMode'
    | 'onAppHidden'
    | 'onAppShown'
    | 'setVolumeKeyNavigation'
    | 'getScreenBrightness'
    | 'setScreenBrightness'
    | 'exportTextFile'
    | 'copyText'
    | 'setSelectionToolbar'
    | 'invokeNativeTranslate'
  >;
  /** Acts as if the app left the screen. */
  hideApp: () => void;
  /** Acts as if it came back. */
  showApp: () => void;
  hiddenListeners: Set<() => void>;
}

/** Stand-in for `getAdapters()`. Tests pass a real SQLite database. */
export function createTestAdapters(database: DatabaseAdapter): TestAdapters {
  const hiddenListeners = new Set<() => void>();
  const shownListeners = new Set<() => void>();
  const fileSystem = new MemoryFileSystem();
  const noNetwork = () => Promise.reject(new Error('Network access is disabled in tests'));
  return {
    database,
    fileSystem,
    dictionaries: new WebDictionaries(fileSystem, () => new InThreadDictionaryClient()),
    http: {
      get: vi.fn(noNetwork),
      post: vi.fn(noNetwork),
      put: vi.fn(noNetwork),
      delete: vi.fn(noNetwork),
      getBytes: vi.fn(noNetwork),
      download: vi.fn(noNetwork),
    },
    nativeHooks: {
      isNativeAndroid: () => false,
      setImmersiveMode: vi.fn(() => Promise.resolve()),
      exportTextFile: vi.fn(({ filename }: { filename: string }) =>
        Promise.resolve({ savedPath: filename }),
      ),
      copyText: vi.fn(() => Promise.resolve()),
      setSelectionToolbar: vi.fn(() => Promise.resolve()),
      invokeNativeTranslate: vi.fn(() => Promise.resolve(false)),
      onAppHidden: (listener) => {
        hiddenListeners.add(listener);
        return Promise.resolve(() => void hiddenListeners.delete(listener));
      },
      onAppShown: (listener) => {
        shownListeners.add(listener);
        return Promise.resolve(() => void shownListeners.delete(listener));
      },
      setVolumeKeyNavigation: vi.fn(() => Promise.resolve(() => undefined)),
      getScreenBrightness: vi.fn(() => Promise.resolve(-1)),
      setScreenBrightness: vi.fn(() => Promise.resolve()),
    },
    hideApp: () => hiddenListeners.forEach((listener) => listener()),
    showApp: () => shownListeners.forEach((listener) => listener()),
    hiddenListeners,
  };
}
