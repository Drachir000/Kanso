import { getAdapters } from '@/adapters';
import type { DirectoryEntry, StorageRoot } from '@/adapters/filesystem/types';
import { createQueue } from '@/core/queue';
import type { WatchedFolder } from '@/core/types';
import { importBookFiles, toBookFile, type ImportResult } from './library-service';
import { forgetSeenFiles, loadSeenFiles, saveSeenFiles } from './library-records';

export type { DirectoryEntry, StorageRoot } from '@/adapters/filesystem/types';

/** What this device lets the reader do. */
export interface FolderAccess {
  /** Android can give access to the whole storage. Browsers never do. */
  canAskForAllFiles: boolean;
  hasAllFiles: boolean;
  canPickFolder: boolean;
}

export async function getFolderAccess(): Promise<FolderAccess> {
  const { fileSystem, nativeHooks } = getAdapters();
  return {
    canAskForAllFiles: nativeHooks.isNativeAndroid(),
    hasAllFiles: await fileSystem.hasAllFilesAccess(),
    canPickFolder: fileSystem.canPickDirectory(),
  };
}

/** Leads to the settings of Android. Resolves to whether access was granted there. */
export const requestAllFilesAccess = (): Promise<boolean> =>
  getAdapters().fileSystem.requestAllFilesAccess();

/** Must be called from a user gesture. Null when the user cancels. */
export const pickFolder = (): Promise<StorageRoot | null> =>
  getAdapters().fileSystem.pickDirectory();

export const listLocations = (): Promise<(StorageRoot & { isPicked?: boolean })[]> =>
  getAdapters().fileSystem.getDefaultStorageRoots();

/** Rejects with an error that `findFileProblem()` understands if the folder cannot be read. */
export const listFolder = (path: string): Promise<DirectoryEntry[]> =>
  getAdapters().fileSystem.listDirectory(path);

/** Gives up access to a picked folder. Books that are read from there cannot be opened any more. */
export async function forgetPickedFolder(path: string): Promise<void> {
  const watched = (await listWatchedFolders()).filter((folder) => isInside(folder.path, path));
  for (const { id } of watched) await removeWatchedFolder(id);
  await getAdapters().fileSystem.releaseDirectory(path);
}

/** Whether something is a folder or lies in it. */
export const isInside = (path: string, folder: string): boolean =>
  path === folder || path.startsWith(folder.endsWith('/') ? folder : `${folder}/`);

interface WatchedFolderRow {
  id: string;
  path: string;
  display_name: string;
  last_scanned_at: number | null;
}

export async function listWatchedFolders(): Promise<WatchedFolder[]> {
  const rows = await getAdapters().database.query<WatchedFolderRow>(
    'SELECT * FROM watched_folders ORDER BY display_name, path',
  );
  return rows.map((row) => ({
    id: row.id,
    path: row.path,
    displayName: row.display_name,
    lastScannedAt: row.last_scanned_at,
  }));
}

/** Resolves to the folder that is already there if the path is watched. */
export async function addWatchedFolder(path: string, displayName: string): Promise<WatchedFolder> {
  await getAdapters().database.execute(
    `INSERT INTO watched_folders (id, path, display_name) VALUES (?, ?, ?)
     ON CONFLICT (path) DO NOTHING`,
    [crypto.randomUUID(), path, displayName],
  );
  const folder = (await listWatchedFolders()).find((watched) => watched.path === path);
  if (!folder) throw new Error('The folder could not be saved');
  return folder;
}

/** The books that came from there stay in the library. */
export async function removeWatchedFolder(id: string): Promise<void> {
  await getAdapters().database.execute('DELETE FROM watched_folders WHERE id = ?', [id]);
  await forgetSeenFiles(id);
}

export interface ScanResult {
  /** What happened to the files that were new. */
  results: ImportResult[];
  /** Folders that are gone, or that Kanso has no access to right now. */
  unavailable: string[];
  /** Ended early because of `shouldStop`. The next scan continues there. */
  isStopped: boolean;
  /** A folder has more files than a scan looks at. */
  isCapped: boolean;
}

export interface ScanOptions {
  /** Asked before every file. */
  shouldStop?: () => boolean;
}

/** Against folders that lead back to themselves, and against scanning a whole storage forever. */
const MAX_DEPTH = 8;
const MAX_FILES = 5000;
/** Writing the list of files down takes longer than deciding to skip one of them. */
const FILES_PER_SAVE = 10;

/** Two scans at once would only get into each other's way. */
const oneAtATime = createQueue();

/** Adds what is new in a folder and everything below it. */
export function scanWatchedFolder(folderId: string, options?: ScanOptions): Promise<ScanResult> {
  return scan(({ id }) => id === folderId, options);
}

export function scanAllWatchedFolders(options?: ScanOptions): Promise<ScanResult> {
  return scan(() => true, options);
}

function scan(
  isWanted: (folder: WatchedFolder) => boolean,
  { shouldStop = () => false }: ScanOptions = {},
): Promise<ScanResult> {
  return oneAtATime(async () => {
    const total: ScanResult = { results: [], unavailable: [], isStopped: false, isCapped: false };
    for (const folder of (await listWatchedFolders()).filter(isWanted)) {
      if (shouldStop()) return { ...total, isStopped: true };
      await scanFolder(folder, shouldStop, total);
    }
    return total;
  });
}

async function scanFolder(
  folder: WatchedFolder,
  shouldStop: () => boolean,
  total: ScanResult,
): Promise<void> {
  const found = await findFiles(folder.path);
  if (!found) {
    // Maybe only for now. Nothing is forgotten, so the books are not added twice later.
    total.unavailable.push(folder.displayName);
    return;
  }
  total.isCapped ||= found.isCapped;

  const seen = await loadSeenFiles(folder.id);
  const { database } = getAdapters();
  const known = new Set(
    (await database.query<{ file_path: string }>('SELECT file_path FROM books')).map(
      ({ file_path }) => file_path,
    ),
  );
  const keyOf = ({ path }: DirectoryEntry) =>
    path.startsWith(folder.path) ? path.slice(folder.path.length) : path;
  const now: Record<string, string> = {};
  let unsaved = 0;

  for (const file of found.files) {
    const key = keyOf(file);
    const stamp = `${file.size}:${file.modifiedAt}`;
    // Also skips what the reader has removed, what is damaged, and copies of other books.
    if (seen[key] === stamp || known.has(file.path)) {
      now[key] = stamp;
      continue;
    }
    if (shouldStop()) {
      total.isStopped = true;
      break;
    }
    const [result] = await importBookFiles([toBookFile(file)]);
    if (!result) continue;
    total.results.push(result);
    // Trying again may help here, but not with a file that is broken.
    if (result.status === 'failed' && isTemporary(result.reason)) continue;
    now[key] = stamp;
    unsaved += 1;
    if (unsaved % FILES_PER_SAVE === 0) await saveSeenFiles(folder.id, { ...seen, ...now });
  }

  // Forgets files that are gone, but only if the scan has looked at everything.
  const isComplete = !total.isStopped && !found.isCapped;
  await saveSeenFiles(folder.id, isComplete ? now : { ...seen, ...now });
  if (total.isStopped) return;
  await database.execute('UPDATE watched_folders SET last_scanned_at = ? WHERE id = ?', [
    Date.now(),
    folder.id,
  ]);
}

const isTemporary = (reason: Extract<ImportResult, { status: 'failed' }>['reason']) =>
  reason === 'unreadable' || reason === 'not-saved' || reason === 'too-large';

/** Null if the folder itself cannot be read. Folders inside it are left out in that case. */
async function findFiles(
  root: string,
): Promise<{ files: DirectoryEntry[]; isCapped: boolean } | null> {
  const files: DirectoryEntry[] = [];
  let isCapped = false;
  let level = [root];
  for (let depth = 0; depth <= MAX_DEPTH && level.length > 0; depth += 1) {
    const next: string[] = [];
    for (const path of level) {
      const entries = await listFolder(path).catch((error: unknown) => {
        console.info(`Could not look into ${path}`, error);
        return null;
      });
      if (!entries && path === root) return null;
      for (const entry of entries ?? []) {
        if (entry.isDirectory) next.push(entry.path);
        else if (files.length < MAX_FILES) files.push(entry);
        else return { files, isCapped: true };
      }
    }
    level = next;
  }
  if (level.length > 0) isCapped = true;
  return { files, isCapped };
}
