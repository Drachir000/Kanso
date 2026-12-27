// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AndroidNativeHooks } from '@/adapters/native/android-native';
import { WebNativeHooks } from '@/adapters/native/web-native';

const { plugin, systemBars } = vi.hoisted(() => ({
  plugin: {
    getBrightness: vi.fn(),
    setBrightness: vi.fn(),
    getInitialIntentFile: vi.fn(),
    exportImageToGallery: vi.fn(),
    invokeProcessText: vi.fn(),
  },
  systemBars: { hide: vi.fn(), show: vi.fn() },
}));

vi.mock('@capacitor/core', () => ({ registerPlugin: () => plugin, SystemBars: systemBars }));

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

  it('ignores immersive mode when the browser has no fullscreen support', async () => {
    await expect(hooks.setImmersiveMode(true)).resolves.toBeUndefined();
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

  it('hides and shows the system bars', async () => {
    await hooks.setImmersiveMode(true);
    expect(systemBars.hide).toHaveBeenCalledTimes(1);
    await hooks.setImmersiveMode(false);
    expect(systemBars.show).toHaveBeenCalledTimes(1);
  });
});
