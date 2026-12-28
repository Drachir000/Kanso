import { App } from '@capacitor/app';
import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { writeInChunks } from '@/adapters/chunked-write';
import { SYSTEM_BRIGHTNESS } from '@/core/brightness-gesture';
import { copyToClipboard } from './clipboard';
import { errorCode, KansoNative, orFallback } from './kanso-native';
import { onPageHidden } from './page-hidden';
import { ExportUnavailableError, type LaunchFile, type NativeHooksAdapter } from './types';

/** Older versions of Android would need a permission for the whole storage. */
const PERMISSION_DENIED = 'OS-PLUG-FILE-0007';

const isPermissionProblem = (error: unknown) => errorCode(error) === PERMISSION_DENIED;

/** Bridges `KansoNativePlugin.kt` and Capacitor's system bar control. */
export class AndroidNativeHooks implements NativeHooksAdapter {
  private readonly volumeKeyListeners = new Set<object>();

  isNativeAndroid(): boolean {
    return true;
  }

  async setImmersiveMode(enabled: boolean): Promise<void> {
    await (enabled ? SystemBars.hide() : SystemBars.show());
  }

  /** The bars are transparent, so only the colour of their icons matters. */
  async setSystemBarsTheme({ isDark }: { isDark: boolean }): Promise<void> {
    // `Dark` means light icons on a dark background.
    await SystemBars.setStyle({ style: isDark ? SystemBarsStyle.Dark : SystemBarsStyle.Light });
  }

  /** Hands the image over as a file in the cache, which nobody needs afterwards. */
  async exportImageLossless(params: {
    bytes: Uint8Array;
    filename: string;
    mimeType: string;
  }): Promise<{ savedPath: string }> {
    const { bytes, filename, mimeType } = params;
    const cachePath = `export-${crypto.randomUUID()}`;
    const cacheFile = { path: cachePath, directory: Directory.Cache };
    try {
      await writeInChunks(cacheFile, bytes);
      return await KansoNative.exportImageToGallery({ cachePath, filename, mimeType });
    } finally {
      // Fails if there never was a file. If it stays for another reason, Android clears the cache.
      await Filesystem.deleteFile(cacheFile).catch(() => undefined);
    }
  }

  /**
   * Android 11 and newer let apps create files in this folder without a permission. They can only
   * replace files of the same installation, so the name must be new.
   */
  async exportTextFile(params: {
    text: string;
    filename: string;
    alternativeFilename?: string;
  }): Promise<{ savedPath: string }> {
    const { text, filename, alternativeFilename } = params;
    if (alternativeFilename === undefined) return this.writeDocument(filename, text);
    const path = `Kanso/${filename}`;
    const isFree = await Filesystem.stat({ path, directory: Directory.Documents }).then(
      () => false,
      () => true,
    );
    try {
      if (isFree) return await this.writeDocument(filename, text);
    } catch {
      // Files of an earlier installation are invisible, but their names are still taken.
    }
    return this.writeDocument(alternativeFilename, text);
  }

  private async writeDocument(filename: string, text: string): Promise<{ savedPath: string }> {
    const path = `Kanso/${filename}`;
    try {
      await Filesystem.writeFile({
        path,
        data: text,
        directory: Directory.Documents,
        encoding: Encoding.UTF8,
        recursive: true,
      });
    } catch (error) {
      if (!isPermissionProblem(error)) throw error;
      throw new ExportUnavailableError('Saving files requires Android 11', { cause: error });
    }
    return { savedPath: `Documents/${path}` };
  }

  copyText(text: string): Promise<void> {
    return copyToClipboard(text);
  }

  async setSelectionToolbar(enabled: boolean): Promise<void> {
    await orFallback(KansoNative.setSelectionToolbar({ enabled }), undefined);
  }

  /**
   * The next book may already listen when the one before stops. So the keys only change the volume
   * again once nobody listens any more.
   */
  async setVolumeKeyNavigation(
    enabled: boolean,
    onKey: (direction: 'up' | 'down') => void,
  ): Promise<() => void> {
    if (!enabled) return () => undefined;
    const handle = await KansoNative.addListener('volumeKeyPressed', ({ direction }) =>
      onKey(direction),
    );
    this.volumeKeyListeners.add(handle);
    await this.interceptVolumeKeys();
    return () => {
      if (!this.volumeKeyListeners.delete(handle)) return;
      void handle.remove();
      void this.interceptVolumeKeys();
    };
  }

  private async interceptVolumeKeys(): Promise<void> {
    const enabled = this.volumeKeyListeners.size > 0;
    await orFallback(KansoNative.setVolumeKeyInterception({ enabled }), undefined);
  }

  async getScreenBrightness(): Promise<number> {
    return (await orFallback(KansoNative.getBrightness(), { value: SYSTEM_BRIGHTNESS })).value;
  }

  async setScreenBrightness(value: number): Promise<void> {
    await orFallback(KansoNative.setBrightness({ value }), undefined);
  }

  async invokeNativeTranslate(text: string): Promise<boolean> {
    return (await orFallback(KansoNative.invokeProcessText({ text }), { available: false }))
      .available;
  }

  async getLaunchIntentFile(): Promise<LaunchFile | null> {
    return (await orFallback(KansoNative.getInitialIntentFile(), { file: null })).file;
  }

  async onLaunchIntentFile(listener: (file: LaunchFile) => void): Promise<() => void> {
    const handle = await KansoNative.addListener('launchIntentFile', listener);
    return () => void handle.remove();
  }

  async onAppHidden(listener: () => void): Promise<() => void> {
    const stopPageEvents = onPageHidden(listener);
    const appState = await App.addListener('appStateChange', ({ isActive }) => {
      if (!isActive) listener();
    });
    return () => {
      stopPageEvents();
      void appState.remove();
    };
  }

  async onAppShown(listener: () => void): Promise<() => void> {
    const appState = await App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) listener();
    });
    return () => void appState.remove();
  }
}
