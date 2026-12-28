export class ExportUnavailableError extends Error {
  override readonly name = 'ExportUnavailableError';
}

/** A file that another app asked Kanso to open. */
export interface LaunchFile {
  path: string;
  name: string;
  storageKind: 'external' | 'saf_uri';
}

/** Contract from SPEC.md §4. */
export interface NativeHooksAdapter {
  isNativeAndroid(): boolean;
  setImmersiveMode(enabled: boolean): Promise<void>;
  /** Keeps the clock and icons of the system readable on top of the app's background. */
  setSystemBarsTheme(theme: { background: string; isDark: boolean }): Promise<void>;
  /** Saves the exact bytes it is given, without re-encoding. */
  exportImageLossless(params: {
    bytes: Uint8Array;
    filename: string;
    mimeType: string;
  }): Promise<{ savedPath: string }>;
  /**
   * Saves a new file where the reader finds it. The name must not be in use, unless there is an
   * `alternativeFilename` for that case. Rejects with `ExportUnavailableError` if this device cannot
   * do that.
   */
  exportTextFile(params: {
    text: string;
    filename: string;
    alternativeFilename?: string;
    mimeType: string;
  }): Promise<{ savedPath: string }>;
  /** Must be called from a user gesture. Rejects if there is no access to the clipboard. */
  copyText(text: string): Promise<void>;
  /** Shows or hides the system's own toolbar for selected text. Only Android has one. */
  setSelectionToolbar(enabled: boolean): Promise<void>;
  /**
   * With `enabled`, the volume keys are reported and leave the volume alone, until the function that
   * this resolves to is called. Does nothing in a browser.
   */
  setVolumeKeyNavigation(
    enabled: boolean,
    onKey: (direction: 'up' | 'down') => void,
  ): Promise<() => void>;
  /** 0.0..1.0, or -1 for the system default if that is not known. */
  getScreenBrightness(): Promise<number>;
  /** -1 gives the brightness back to the system. A browser can only make pages darker. */
  setScreenBrightness(value: number): Promise<void>;
  /** False when unavailable, so the caller can fall back to the in-app sheet. */
  invokeNativeTranslate(text: string): Promise<boolean>;
  /** The file that the app was opened with. Only reported once. */
  getLaunchIntentFile(): Promise<LaunchFile | null>;
  /**
   * Reports files that other apps open while this one is running. Each file is reported either here
   * or by `getLaunchIntentFile()`, never by both. Resolves to a function that stops listening.
   */
  onLaunchIntentFile(listener: (file: LaunchFile) => void): Promise<() => void>;
  /**
   * Reports that the app leaves the screen and may be closed without further notice. May report
   * the same moment more than once. Resolves to a function that stops listening.
   */
  onAppHidden(listener: () => void): Promise<() => void>;
  /** Reports that the app is on the screen again. Resolves to a function that stops listening. */
  onAppShown(listener: () => void): Promise<() => void>;
}
