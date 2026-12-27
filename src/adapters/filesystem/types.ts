import type { StorageKind } from '@/core/types';

export interface DirectoryEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  modifiedAt: number;
  extension?: string;
}

export interface PickedFile {
  name: string;
  bytes: Uint8Array;
}

/** Not loaded yet, because a whole series of comics together would not fit into memory. */
export interface PickedBookFile {
  name: string;
  read: () => Promise<Uint8Array>;
}

/** Contract from SPEC.md §4. */
export interface FileSystemAdapter {
  readFileBytes(path: string, storageKind: StorageKind): Promise<Uint8Array>;
  /** Writes into the app's private storage and returns the path to pass to `readFileBytes`. */
  writeAppFile(relativePath: string, data: Uint8Array): Promise<string>;
  /** Succeeds when the file is already gone. */
  deleteAppFile(relativePath: string): Promise<void>;
  listDirectory(path: string): Promise<DirectoryEntry[]>;
  /** Resolves to an empty array when the user cancels. */
  pickBookFiles(): Promise<(PickedBookFile & { externalPath?: string })[]>;
  /** Resolves to null when the user cancels. */
  pickFontFile(): Promise<PickedFile | null>;
  hasAllFilesAccess(): Promise<boolean>;
  requestAllFilesAccess(): Promise<boolean>;
  getDefaultStorageRoots(): Promise<{ label: string; path: string }[]>;
}
