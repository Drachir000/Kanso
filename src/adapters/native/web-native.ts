import { SYSTEM_BRIGHTNESS } from '@/core/brightness-gesture';
import { copyToClipboard } from './clipboard';
import { onPageHidden } from './page-hidden';
import type { NativeHooksAdapter } from './types';

/** How dark the pages of a book are, 0..1. `BrightnessGesture.tsx` draws that. */
const DIM_PROPERTY = '--screen-dim';
/** Even the darkest setting leaves something to see. */
const MAX_DIM = 0.9;
/** Browsers start reading a download a moment after the click. */
const DOWNLOAD_START_MS = 10_000;

/** Browser equivalents where they exist, harmless no-ops where they do not. */
export class WebNativeHooks implements NativeHooksAdapter {
  private brightness = SYSTEM_BRIGHTNESS;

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
    return Promise.resolve(this.brightness);
  }

  /** The screen itself is out of reach, so the pages get darker instead. */
  setScreenBrightness(value: number): Promise<void> {
    const { style } = document.documentElement;
    if (value < 0) {
      this.brightness = SYSTEM_BRIGHTNESS;
      style.removeProperty(DIM_PROPERTY);
    } else {
      this.brightness = Math.min(1, value);
      style.setProperty(DIM_PROPERTY, String((1 - this.brightness) * MAX_DIM));
    }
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
