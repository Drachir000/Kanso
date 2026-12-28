import { copyToClipboard } from './clipboard';
import { onPageHidden } from './page-hidden';
import type { NativeHooksAdapter } from './types';

const SYSTEM_BRIGHTNESS = -1;
/** Browsers start reading a download a moment after the click. */
const DOWNLOAD_START_MS = 10_000;

/** Browser equivalents where they exist, harmless no-ops where they do not. */
export class WebNativeHooks implements NativeHooksAdapter {
  isNativeAndroid(): boolean {
    return false;
  }

  async setImmersiveMode(enabled: boolean): Promise<void> {
    const isFullscreen = Boolean(document.fullscreenElement);
    if (enabled === isFullscreen || !document.fullscreenEnabled) return;
    try {
      await (enabled ? document.documentElement.requestFullscreen() : document.exitFullscreen());
    } catch {
      // Browsers refuse fullscreen without a user gesture. Reading works without it.
    }
  }

  /** Colours the title bar of the installed web app, and the browser's own on phones. */
  setSystemBarsTheme({ background }: { background: string }): Promise<void> {
    for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
      meta.content = background;
    }
    return Promise.resolve();
  }

  exportImageLossless(params: {
    bytes: Uint8Array;
    filename: string;
    mimeType: string;
  }): Promise<{ savedPath: string }> {
    return download(params.bytes as Uint8Array<ArrayBuffer>, params);
  }

  exportTextFile(params: {
    text: string;
    filename: string;
    mimeType: string;
  }): Promise<{ savedPath: string }> {
    return download(params.text, params);
  }

  copyText(text: string): Promise<void> {
    return copyToClipboard(text);
  }

  setSelectionToolbar(): Promise<void> {
    return Promise.resolve();
  }

  setVolumeKeyNavigation(): Promise<() => void> {
    return Promise.resolve(() => undefined);
  }

  getScreenBrightness(): Promise<number> {
    return Promise.resolve(SYSTEM_BRIGHTNESS);
  }

  setScreenBrightness(): Promise<void> {
    return Promise.resolve();
  }

  invokeNativeTranslate(): Promise<boolean> {
    return Promise.resolve(false);
  }

  getLaunchIntentFile(): Promise<null> {
    return Promise.resolve(null);
  }

  onLaunchIntentFile(): Promise<() => void> {
    return Promise.resolve(() => undefined);
  }

  onAppHidden(listener: () => void): Promise<() => void> {
    return Promise.resolve(onPageHidden(listener));
  }

  onAppShown(listener: () => void): Promise<() => void> {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') listener();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return Promise.resolve(() =>
      document.removeEventListener('visibilitychange', onVisibilityChange),
    );
  }
}

function download(
  content: BlobPart,
  { filename, mimeType }: { filename: string; mimeType: string },
): Promise<{ savedPath: string }> {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_START_MS);
  return Promise.resolve({ savedPath: filename });
}
