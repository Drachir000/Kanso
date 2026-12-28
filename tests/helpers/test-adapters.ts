import { vi } from 'vitest';
import type { DatabaseAdapter } from '../../src/adapters/database/types';
import type { FileSystemAdapter, PickedFile } from '../../src/adapters/filesystem/types';
import type { NativeHooksAdapter } from '../../src/adapters/native/types';

/** App files kept in a map. Device access is not available. */
export class MemoryFileSystem implements Partial<FileSystemAdapter> {
  readonly files = new Map<string, Uint8Array>();
  /** What the reader picks next. Null cancels. */
  nextFont: PickedFile | null = null;

  pickFontFile(): Promise<PickedFile | null> {
    return Promise.resolve(this.nextFont);
  }

  readFileBytes(path: string): Promise<Uint8Array> {
    const bytes = this.files.get(path);
    // A copy, because whoever reads a file may give its bytes away.
    return bytes
      ? Promise.resolve(bytes.slice())
      : Promise.reject(new Error(`File not found: ${path}`));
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
  nativeHooks: Pick<
    NativeHooksAdapter,
    | 'isNativeAndroid'
    | 'setImmersiveMode'
    | 'onAppHidden'
    | 'exportTextFile'
    | 'copyText'
    | 'setSelectionToolbar'
  >;
  /** Acts as if the app left the screen. */
  hideApp: () => void;
  hiddenListeners: Set<() => void>;
}

/** Stand-in for `getAdapters()`. Tests pass a real SQLite database. */
export function createTestAdapters(database: DatabaseAdapter): TestAdapters {
  const hiddenListeners = new Set<() => void>();
  return {
    database,
    fileSystem: new MemoryFileSystem(),
    nativeHooks: {
      isNativeAndroid: () => false,
      setImmersiveMode: vi.fn(() => Promise.resolve()),
      exportTextFile: vi.fn(({ filename }: { filename: string }) =>
        Promise.resolve({ savedPath: filename }),
      ),
      copyText: vi.fn(() => Promise.resolve()),
      setSelectionToolbar: vi.fn(() => Promise.resolve()),
      onAppHidden: (listener) => {
        hiddenListeners.add(listener);
        return Promise.resolve(() => void hiddenListeners.delete(listener));
      },
    },
    hideApp: () => hiddenListeners.forEach((listener) => listener()),
    hiddenListeners,
  };
}
