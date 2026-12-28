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

/** A folder that can be opened with `listDirectory()`. */
export interface StorageRoot {
  label: string;
  path: string;
}

export type FileProblem =
  /** Moved, renamed or deleted. */
  | 'missing'
  /** It may still be there, but Kanso is not allowed to look. */
  | 'no-access';

/** Files of the device can disappear at any time, or the permission to read them. */
export class FileUnavailableError extends Error {
  override readonly name = 'FileUnavailableError';

  constructor(
    readonly reason: FileProblem,
    path: string,
    options?: ErrorOptions,
  ) {
    super(`${reason === 'missing' ? 'File not found' : 'No access to'}: ${path}`, options);
  }
}

/** Not loaded yet, because a whole series of comics together would not fit into memory. */
export interface PickedBookFile {
  name: string;
  read: () => Promise<Uint8Array>;
}

/**
 * Contract from SPEC.md §4. There is deliberately no way to change or delete a file that belongs to
 * the reader.
 */
export interface FileSystemAdapter {
  /** Rejects with a `FileUnavailableError` if the file is gone or cannot be accessed. */
  readFileBytes(path: string, storageKind: StorageKind): Promise<Uint8Array>;
  /** Null if the file is gone. Rejects with a `FileUnavailableError` if it cannot be accessed. */
  statFile(
    path: string,
    storageKind: StorageKind,
  ): Promise<{ size: number; modifiedAt: number } | null>;
  /** Writes into the app's private storage and returns the path to pass to `readFileBytes`. */
  writeAppFile(relativePath: string, data: Uint8Array): Promise<string>;
  /** Copies a file of the device there, without loading it into memory if possible. */
  copyIntoAppFiles(path: string, relativePath: string): Promise<string>;
  /** Both are app files. Whatever was there before is replaced. Returns the new path. */
  moveAppFile(from: string, to: string): Promise<string>;
  /** Succeeds when the file is already gone. */
  deleteAppFile(relativePath: string): Promise<void>;
  /**
   * Folders and files that may be books, folders first. Rejects with a `FileUnavailableError` if
   * the folder is gone or cannot be read.
   */
  listDirectory(path: string): Promise<DirectoryEntry[]>;
  /**
   * Resolves to an empty array when the user cancels. A file with an `externalPath` can be passed to
   * `copyIntoAppFiles()`. Access to it may end soon, so it cannot stay where it is.
   */
  pickBookFiles(): Promise<(PickedBookFile & { externalPath?: string })[]>;
  /** Resolves to null when the user cancels. */
  pickFontFile(): Promise<PickedFile | null>;
  /** A backup of Kanso, or whatever the user takes for one. Resolves to null when they cancel. */
  pickBackupFile(): Promise<PickedFile | null>;
  /** A dictionary pack, or null when the user cancels. The same rules as for books apply. */
  pickDictionaryFile(): Promise<(PickedBookFile & { externalPath?: string }) | null>;
  /** False in browsers that cannot open folders. */
  canPickDirectory(): boolean;
  /**
   * Lets the user choose one folder that stays accessible. Null when they cancel. Must be called
   * from a user gesture.
   */
  pickDirectory(): Promise<StorageRoot | null>;
  /** Gives up access to a picked folder. */
  releaseDirectory(path: string): Promise<void>;
  hasAllFilesAccess(): Promise<boolean>;
  /** Resolves when the user returns from the settings of the system. */
  requestAllFilesAccess(): Promise<boolean>;
  /** Where browsing can start, including the folders that were picked before. */
  getDefaultStorageRoots(): Promise<(StorageRoot & { isPicked?: boolean })[]>;
}
