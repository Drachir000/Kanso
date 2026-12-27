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
  /** Resolves to a function that stops listening. */
  setVolumeKeyNavigation(
    enabled: boolean,
    onKey: (direction: 'up' | 'down') => void,
  ): Promise<() => void>;
  /** 0.0..1.0, or -1 for the system default. */
  getScreenBrightness(): Promise<number>;
  setScreenBrightness(value: number): Promise<void>;
  /** False when unavailable, so the caller can fall back to the in-app sheet. */
  invokeNativeTranslate(text: string): Promise<boolean>;
  getLaunchIntentFile(): Promise<{
    path: string;
    name: string;
    storageKind: 'external' | 'saf_uri';
  } | null>;
  /**
   * Reports that the app leaves the screen and may be closed without further notice. May report
   * the same moment more than once. Resolves to a function that stops listening.
   */
  onAppHidden(listener: () => void): Promise<() => void>;
}
