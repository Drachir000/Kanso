import { isBookFilename, sortEntries } from '@/core/device-path';
import { KeyValueStore } from './indexed-db';
import { FileUnavailableError, type DirectoryEntry, type StorageRoot } from './types';

/*
 * Folders of the computer that the user has opened, through the File System Access API. Only browsers
 * based on Chromium have it.
 *
 * A web page never learns the real path, so files get one of the form `folder:<id>/Manga/a.cbz`.
 */

const SCHEME = 'folder:';

/** Parts of the API that TypeScript does not know yet, because not all browsers have them. */
interface PermissionHandle {
  queryPermission?: (options: { mode: 'read' }) => Promise<PermissionState>;
  requestPermission?: (options: { mode: 'read' }) => Promise<PermissionState>;
}
interface PickerWindow {
  showDirectoryPicker?: (options: {
    id: string;
    mode: 'read';
  }) => Promise<FileSystemDirectoryHandle>;
}

interface SavedFolder {
  id: string;
  handle: FileSystemDirectoryHandle;
}

export const isFolderPath = (path: string): boolean => path.startsWith(SCHEME);

export class WebFolders {
  /** Browsers can store the handles of folders, but not in the database of the app. */
  private readonly saved = new KeyValueStore('kanso-folders', 'folders');
  /** Used if a browser refuses to store them. They work until the page is closed. */
  private readonly current = new Map<string, SavedFolder>();

  get isSupported(): boolean {
    return typeof (window as PickerWindow).showDirectoryPicker === 'function';
  }

  /** Null when the user cancels. A folder that was opened before keeps its path. */
  async pick(): Promise<StorageRoot | null> {
    let handle: FileSystemDirectoryHandle | undefined;
    try {
      handle = await (window as PickerWindow).showDirectoryPicker?.({ id: 'books', mode: 'read' });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return null;
      throw error;
    }
    if (!handle) return null;
    for (const folder of await this.load()) {
      if (await folder.handle.isSameEntry(handle)) return describe(folder);
    }
    const folder: SavedFolder = { id: crypto.randomUUID(), handle };
    this.current.set(folder.id, folder);
    await this.saved.set(folder.id, folder).catch((error: unknown) => {
      console.info('This folder has to be opened again next time', error);
    });
    return describe(folder);
  }

  async list(): Promise<StorageRoot[]> {
    return (await this.load()).map(describe);
  }

  async release(path: string): Promise<void> {
    const { id } = parsePath(path);
    this.current.delete(id);
    await this.saved.delete(id).catch(() => undefined);
  }

  async listDirectory(path: string): Promise<DirectoryEntry[]> {
    const folder = await this.openFolder(path, parsePath(path).segments);
    const entries: DirectoryEntry[] = [];
    try {
      for await (const [name, handle] of folder.entries()) {
        const isDirectory = handle.kind === 'directory';
        if (name.startsWith('.') || !(isDirectory || isBookFilename(name))) continue;
        const file = isDirectory ? null : await (handle as FileSystemFileHandle).getFile();
        entries.push({
          name,
          path: `${path}/${name}`,
          isDirectory,
          size: file?.size ?? 0,
          modifiedAt: file?.lastModified ?? 0,
        });
      }
    } catch (error) {
      throw toUnavailable(error, path);
    }
    return sortEntries(entries);
  }

  async getFile(path: string): Promise<File> {
    const { segments } = parsePath(path);
    const folder = await this.openFolder(path, segments.slice(0, -1));
    try {
      return await (await folder.getFileHandle(segments.at(-1) ?? '')).getFile();
    } catch (error) {
      throw toUnavailable(error, path);
    }
  }

  private async openFolder(
    path: string,
    segments: readonly string[],
  ): Promise<FileSystemDirectoryHandle> {
    const { id } = parsePath(path);
    const root = (await this.load()).find((folder) => folder.id === id);
    if (!root) throw new FileUnavailableError('missing', path);
    if (!(await hasPermission(root.handle))) throw new FileUnavailableError('no-access', path);
    let folder = root.handle;
    try {
      for (const segment of segments) folder = await folder.getDirectoryHandle(segment);
    } catch (error) {
      throw toUnavailable(error, path);
    }
    return folder;
  }

  private async load(): Promise<SavedFolder[]> {
    const saved = (await this.saved.getAll().catch(() => [])) as SavedFolder[];
    for (const folder of saved) {
      if (!this.current.has(folder.id)) this.current.set(folder.id, folder);
    }
    return [...this.current.values()];
  }
}

const describe = ({ id, handle }: SavedFolder): StorageRoot => ({
  label: handle.name || 'Folder',
  path: SCHEME + id,
});

function parsePath(path: string): { id: string; segments: string[] } {
  const [id = '', ...segments] = path.slice(SCHEME.length).split('/');
  return { id, segments };
}

/** After a restart, browsers ask again. They only do so right after a tap or click. */
async function hasPermission(handle: FileSystemDirectoryHandle & PermissionHandle) {
  const options = { mode: 'read' } as const;
  if (!handle.queryPermission || (await handle.queryPermission(options)) === 'granted') return true;
  const answer = await handle.requestPermission?.(options).catch(() => 'denied');
  return answer === 'granted';
}

function toUnavailable(error: unknown, path: string): unknown {
  if (!(error instanceof DOMException)) return error;
  // A folder may have been replaced by a file of the same name.
  const isGone = error.name === 'NotFoundError' || error.name === 'TypeMismatchError';
  if (isGone) return new FileUnavailableError('missing', path, { cause: error });
  const isRefused = error.name === 'NotAllowedError' || error.name === 'NotReadableError';
  return isRefused ? new FileUnavailableError('no-access', path, { cause: error }) : error;
}
