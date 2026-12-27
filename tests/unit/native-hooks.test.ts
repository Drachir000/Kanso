// @vitest-environment jsdom
import type * as CapacitorCore from '@capacitor/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AndroidNativeHooks } from '@/adapters/native/android-native';
import { WebNativeHooks } from '@/adapters/native/web-native';

const { plugin, systemBars, app } = vi.hoisted(() => ({
  plugin: {
    getBrightness: vi.fn(),
    setBrightness: vi.fn(),
    getInitialIntentFile: vi.fn(),
    exportImageToGallery: vi.fn(),
    invokeProcessText: vi.fn(),
  },
  systemBars: { hide: vi.fn(), show: vi.fn(), setStyle: vi.fn() },
  app: { addListener: vi.fn() },
}));

vi.mock('@capacitor/core', async (importOriginal) => ({
  registerPlugin: () => plugin,
  SystemBars: systemBars,
  SystemBarsStyle: (await importOriginal<typeof CapacitorCore>()).SystemBarsStyle,
}));
vi.mock('@capacitor/app', () => ({ App: app }));

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('WebNativeHooks', () => {
  const hooks = new WebNativeHooks();

  it('falls back gracefully for everything only Android can do', async () => {
    expect(hooks.isNativeAndroid()).toBe(false);
    expect(await hooks.invokeNativeTranslate()).toBe(false);
    expect(await hooks.getLaunchIntentFile()).toBeNull();
    expect(await hooks.getScreenBrightness()).toBe(-1);
    await expect(hooks.setScreenBrightness()).resolves.toBeUndefined();
    const stop = await hooks.setVolumeKeyNavigation();
    expect(() => stop()).not.toThrow();
  });

  it('reports when the page is hidden or closed, until told to stop', async () => {
    const listener = vi.fn();
    const stop = await hooks.onAppHidden(listener);
    setVisibility('hidden');
    expect(listener).toHaveBeenCalledTimes(1);
    setVisibility('visible');
    expect(listener).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('pagehide'));
    expect(listener).toHaveBeenCalledTimes(2);

    stop();
    setVisibility('hidden');
    window.dispatchEvent(new Event('pagehide'));
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('ignores immersive mode when the browser has no fullscreen support', async () => {
    await expect(hooks.setImmersiveMode(true)).resolves.toBeUndefined();
  });

  it('colours the window of the browser like the app', async () => {
    document.head.innerHTML =
      '<meta name="theme-color" media="(prefers-color-scheme: light)" content="#faf8f4">' +
      '<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#000000">';
    await hooks.setSystemBarsTheme({ background: '#123456' });
    const colors = [...document.querySelectorAll('meta')].map((meta) => meta.content);
    expect(colors).toEqual(['#123456', '#123456']);
  });

  it('downloads the exact bytes under the given name', async () => {
    let exported: Blob | undefined;
    URL.createObjectURL = vi.fn((blob: Blob) => {
      exported = blob;
      return 'blob:test';
    });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    const bytes = new Uint8Array([255, 216, 255, 0]);
    const result = await hooks.exportImageLossless({
      bytes,
      filename: 'page.jpg',
      mimeType: 'image/jpeg',
    });

    expect(result).toEqual({ savedPath: 'page.jpg' });
    expect(click).toHaveBeenCalledTimes(1);
    expect(exported?.type).toBe('image/jpeg');
    expect(exported?.size).toBe(bytes.length);
  });
});

describe('AndroidNativeHooks', () => {
  const hooks = new AndroidNativeHooks();
  const unimplemented = Object.assign(new Error('not implemented'), { code: 'UNIMPLEMENTED' });

  beforeEach(() => {
    for (const method of Object.values(plugin)) method.mockRejectedValue(unimplemented);
  });

  it('falls back when the native side does not support a method', async () => {
    expect(hooks.isNativeAndroid()).toBe(true);
    expect(await hooks.invokeNativeTranslate('本')).toBe(false);
    expect(await hooks.getScreenBrightness()).toBe(-1);
    expect(await hooks.getLaunchIntentFile()).toBeNull();
    await expect(hooks.setScreenBrightness(0.5)).resolves.toBeUndefined();
  });

  it('reports real failures instead of hiding them', async () => {
    plugin.getBrightness.mockRejectedValue(new Error('window is gone'));
    await expect(hooks.getScreenBrightness()).rejects.toThrow('window is gone');
    // Pretending that an image was saved would be worse than an error.
    await expect(
      hooks.exportImageLossless({ bytes: new Uint8Array(), filename: 'a', mimeType: 'b' }),
    ).rejects.toThrow();
  });

  it('also reports when Android moves the app to the background', async () => {
    const remove = vi.fn();
    app.addListener.mockResolvedValue({ remove });
    const listener = vi.fn();
    const stop = await hooks.onAppHidden(listener);

    const [event, onChange] = app.addListener.mock.calls[0] as [
      string,
      (state: { isActive: boolean }) => void,
    ];
    expect(event).toBe('appStateChange');
    onChange({ isActive: true });
    expect(listener).not.toHaveBeenCalled();
    onChange({ isActive: false });
    expect(listener).toHaveBeenCalledTimes(1);

    stop();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('hides and shows the system bars', async () => {
    await hooks.setImmersiveMode(true);
    expect(systemBars.hide).toHaveBeenCalledTimes(1);
    await hooks.setImmersiveMode(false);
    expect(systemBars.show).toHaveBeenCalledTimes(1);
  });

  it('keeps the icons in the system bars readable', async () => {
    await hooks.setSystemBarsTheme({ isDark: true });
    // Capacitor names the style after the background, so this one has light icons.
    expect(systemBars.setStyle).toHaveBeenLastCalledWith({ style: 'DARK' });
    await hooks.setSystemBarsTheme({ isDark: false });
    expect(systemBars.setStyle).toHaveBeenLastCalledWith({ style: 'LIGHT' });
  });
});
