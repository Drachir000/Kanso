// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebNativeHooks } from '@/adapters/native/web-native';
import { PLATE, sha256Of } from '../fixtures/images';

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

  describe('exporting an image', () => {
    const image = { bytes: PLATE.bytes, filename: 'plate.png', mimeType: 'image/png' };

    /** jsdom has no object URLs, and does not download anything. */
    function watchDownloads() {
      vi.useFakeTimers();
      const blobs: Blob[] = [];
      const links: { href: string; download: string }[] = [];
      const revoke = vi.fn();
      URL.createObjectURL = (blob: Blob) => `blob:test-${blobs.push(blob)}`;
      URL.revokeObjectURL = revoke;
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        links.push({ href: this.href, download: this.download });
      });
      return { blobs, links, revoke };
    }

    afterEach(() => {
      vi.useRealTimers();
    });

    it('downloads the exact bytes under the given name', async () => {
      const { blobs, links } = watchDownloads();
      expect(await hooks.exportImageLossless(image)).toEqual({ savedPath: 'plate.png' });

      expect(links).toEqual([{ href: 'blob:test-1', download: 'plate.png' }]);
      const [exported] = blobs;
      if (!exported) throw new Error('Nothing was downloaded');
      expect(blobs).toHaveLength(1);
      expect(exported.type).toBe('image/png');
      expect(exported.size).toBe(PLATE.bytes.length);
      expect(sha256Of(new Uint8Array(await exported.arrayBuffer()))).toBe(PLATE.sha256);
    });

    it('frees the memory, but only after the browser has read it', async () => {
      const { revoke } = watchDownloads();
      await hooks.exportImageLossless(image);
      vi.advanceTimersByTime(1000);
      expect(revoke).not.toHaveBeenCalled();
      vi.runAllTimers();
      expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:test-1');
    });
  });
});
