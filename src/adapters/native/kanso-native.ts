import { registerPlugin } from '@capacitor/core';

/**
 * TypeScript side of `KansoNativePlugin.kt` (SPEC.md §5). Methods without a native
 * implementation yet reject with the code `UNIMPLEMENTED`.
 */
export interface KansoNativePlugin {
  hasAllFilesAccess(): Promise<{ granted: boolean }>;
  requestAllFilesAccess(): Promise<{ granted: boolean }>;
  /** `value` is 0..1, or -1 when the window follows the system brightness. */
  getBrightness(): Promise<{ value: number }>;
  setBrightness(options: { value: number }): Promise<void>;
  /** `file` is null unless the app was launched through "Open with". */
  getInitialIntentFile(): Promise<{
    file: { path: string; name: string; storageKind: 'external' | 'saf_uri' } | null;
  }>;
  exportImageToGallery(options: {
    base64: string;
    filename: string;
    mimeType: string;
  }): Promise<{ savedPath: string }>;
  invokeProcessText(options: { text: string }): Promise<{ launched: boolean }>;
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
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  return code === 'UNIMPLEMENTED' || code === 'UNAVAILABLE';
}
