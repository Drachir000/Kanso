import { App } from '@capacitor/app';
import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { bytesToBase64 } from '@/adapters/base64';
import { KansoNative, orFallback } from './kanso-native';
import { onPageHidden } from './page-hidden';
import type { NativeHooksAdapter } from './types';

const SYSTEM_BRIGHTNESS = -1;

/** Bridges `KansoNativePlugin.kt` and Capacitor's system bar control. */
export class AndroidNativeHooks implements NativeHooksAdapter {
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

  async exportImageLossless(params: {
    bytes: Uint8Array;
    filename: string;
    mimeType: string;
  }): Promise<{ savedPath: string }> {
    return KansoNative.exportImageToGallery({
      base64: await bytesToBase64(params.bytes),
      filename: params.filename,
      mimeType: params.mimeType,
    });
  }

  /** The native key hook does not exist yet, so the volume keys keep changing the volume. */
  setVolumeKeyNavigation(): Promise<() => void> {
    return Promise.resolve(() => undefined);
  }

  async getScreenBrightness(): Promise<number> {
    return (await orFallback(KansoNative.getBrightness(), { value: SYSTEM_BRIGHTNESS })).value;
  }

  async setScreenBrightness(value: number): Promise<void> {
    await orFallback(KansoNative.setBrightness({ value }), undefined);
  }

  async invokeNativeTranslate(text: string): Promise<boolean> {
    return (await orFallback(KansoNative.invokeProcessText({ text }), { launched: false }))
      .launched;
  }

  async getLaunchIntentFile(): ReturnType<NativeHooksAdapter['getLaunchIntentFile']> {
    return (await orFallback(KansoNative.getInitialIntentFile(), { file: null })).file;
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
}
