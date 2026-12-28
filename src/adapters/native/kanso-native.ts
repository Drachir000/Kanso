import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { DirectoryEntry } from '@/adapters/filesystem/types';
import type { LaunchFile } from './types';

/**
 * TypeScript side of `KansoNativePlugin.kt` (SPEC.md §5). An installation of the app that is older
 * than a method rejects it with the code `UNIMPLEMENTED`.
 *
 * A `path` of the device is either a real one or a `content://` address. Methods that use one reject
 * with the code `NOT_FOUND` or `NO_ACCESS`.
 */
export interface KansoNativePlugin {
  hasAllFilesAccess(): Promise<{ granted: boolean }>;
  requestAllFilesAccess(): Promise<{ granted: boolean }>;
  /** Not sorted. Only has folders and files that may be books. */
  listDirectory(options: { path: string }): Promise<{ entries: DirectoryEntry[] }>;
  getDefaultStorageRoots(): Promise<{
    roots: { label: string; path: string; isPicked: boolean }[];
  }>;
  /** `file` is null if it is gone, and `size` is -1 if nobody knows it. */
  statFile(options: { path: string }): Promise<{
    file: { size: number; modifiedAt: number } | null;
  }>;
  /** At most 4 MB in base64. Fewer bytes than asked for mean that the file ends there. */
  readFileChunk(options: {
    path: string;
    offset: number;
    length: number;
  }): Promise<{ data: string }>;
  /** `destination` is relative to the private files of the app. */
  copyToAppFiles(options: { path: string; destination: string }): Promise<void>;
  /** Access to these files ends when the app is closed. Empty if the user cancels. */
  pickFiles(): Promise<{ files: { path: string; name: string }[] }>;
  /** Access to the folder stays. Null if the user cancels. */
  pickDirectory(): Promise<{ folder: { label: string; path: string } | null }>;
  releaseDirectory(options: { path: string }): Promise<void>;
  /**
   * `value` is 0..1: what `setBrightness()` was called with, or else about what the system uses. -1 if
   * nobody knows.
   */
  getBrightness(): Promise<{ value: number }>;
  /** Only for the window of the app. A negative value gives the brightness back to the system. */
  setBrightness(options: { value: number }): Promise<void>;
  /** Whether the volume keys are reported as `volumeKeyPressed` instead of changing the volume. */
  setVolumeKeyInterception(options: { enabled: boolean }): Promise<void>;
  /** A held key is reported again every 300 ms. */
  addListener(
    event: 'volumeKeyPressed',
    listener: (key: { direction: 'up' | 'down' }) => void,
  ): Promise<PluginListenerHandle>;
  /** `file` is null unless the app was launched through "Open with". Only answers once. */
  getInitialIntentFile(): Promise<{ file: LaunchFile | null }>;
  /** Files that are opened with the app while it is running. */
  addListener(
    event: 'launchIntentFile',
    listener: (file: LaunchFile) => void,
  ): Promise<PluginListenerHandle>;
  /**
   * Copies a file from the app's cache folder into the gallery. `cachePath` is relative to that
   * folder. The image itself would be too large for a message to the native side.
   */
  exportImageToGallery(options: {
    cachePath: string;
    filename: string;
    mimeType: string;
  }): Promise<{ savedPath: string }>;
  /** Android's own toolbar above selected text, for the whole app. */
  setSelectionToolbar(options: { enabled: boolean }): Promise<void>;
  /** Lets the user choose an app for a text, such as a translator. `available` is false without one. */
  invokeProcessText(options: { text: string }): Promise<{ available: boolean }>;
  /**
   * Saves a file from the web. `destination` is relative to the private files of the app. Rejects with
   * the code `UNAUTHORIZED`, `FORBIDDEN`, `MOVED`, `NOT_FOUND`, `TIMEOUT` or `CANCELLED`, and with
   * none if there is no connection.
   */
  downloadFile(options: {
    url: string;
    destination: string;
    headers?: Record<string, string>;
    /** True unless said otherwise. If not, a redirect ends in `MOVED`. */
    followRedirects?: boolean;
  }): Promise<void>;
  /** Stops a download at once. Does nothing if there is none for this destination. */
  cancelDownload(options: { destination: string }): Promise<void>;
  /** `total` is -1 if the server does not say how large the file is. */
  addListener(
    event: 'downloadProgress',
    listener: (status: { destination: string; received: number; total: number }) => void,
  ): Promise<PluginListenerHandle>;
  /** Asks the user if `host` is in the local network and Android protects that. */
  requestLocalNetworkAccess(options: { host: string }): Promise<{ granted: boolean }>;
}

export const KansoNative = registerPlugin<KansoNativePlugin>('KansoNative');

/** Runs a plugin call and falls back when this app version or device does not support it. */
export async function orFallback<T>(call: Promise<T>, fallback: T): Promise<T> {
  try {
    return await call;
  } catch (error) {
    if (isUnsupported(error)) return fallback;
    throw error;
  }
}

function isUnsupported(error: unknown): boolean {
  const code = errorCode(error);
  return code === 'UNIMPLEMENTED' || code === 'UNAVAILABLE';
}

export const errorCode = (error: unknown): unknown =>
  error instanceof Error && 'code' in error ? error.code : undefined;
