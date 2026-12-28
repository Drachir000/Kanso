// @vitest-environment jsdom
import type * as CapacitorCore from '@capacitor/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AndroidNativeHooks } from '@/adapters/native/android-native';
import { ExportUnavailableError } from '@/adapters/native/types';
import { WRITE_CHUNK_BYTES } from '@/adapters/chunked-write';

const { plugin, systemBars, app, filesystem } = vi.hoisted(() => ({
  plugin: {
    getBrightness: vi.fn(),
    setBrightness: vi.fn(),
    getInitialIntentFile: vi.fn(),
    exportImageToGallery: vi.fn(),
    invokeProcessText: vi.fn(),
    setSelectionToolbar: vi.fn(),
    setVolumeKeyInterception: vi.fn(),
    addListener: vi.fn(),
  },
  systemBars: { hide: vi.fn(), show: vi.fn(), setStyle: vi.fn() },
  app: { addListener: vi.fn() },
  filesystem: { writeFile: vi.fn(), appendFile: vi.fn(), deleteFile: vi.fn(), stat: vi.fn() },
}));

vi.mock('@capacitor/core', async (importOriginal) => ({
  registerPlugin: () => plugin,
  SystemBars: systemBars,
  SystemBarsStyle: (await importOriginal<typeof CapacitorCore>()).SystemBarsStyle,
}));
vi.mock('@capacitor/app', () => ({ App: app }));
vi.mock('@capacitor/filesystem', () => ({
  Filesystem: filesystem,
  Directory: { Cache: 'CACHE', Data: 'DATA', Documents: 'DOCUMENTS' },
  Encoding: { UTF8: 'utf8' },
}));

describe('AndroidNativeHooks', () => {
  const hooks = new AndroidNativeHooks();
  const unimplemented = Object.assign(new Error('not implemented'), { code: 'UNIMPLEMENTED' });

  beforeEach(() => {
    for (const method of Object.values(plugin)) method.mockReset().mockRejectedValue(unimplemented);
    for (const method of Object.values(filesystem)) method.mockReset().mockResolvedValue({});
  });

  it('falls back when the native side does not support a method', async () => {
    expect(hooks.isNativeAndroid()).toBe(true);
    expect(await hooks.invokeNativeTranslate('本')).toBe(false);
    expect(await hooks.getScreenBrightness()).toBe(-1);
    expect(await hooks.getLaunchIntentFile()).toBeNull();
    await expect(hooks.setScreenBrightness(0.5)).resolves.toBeUndefined();
  });

  it('hands a text to other apps, and says if there is one', async () => {
    plugin.invokeProcessText
      .mockResolvedValueOnce({ available: true })
      .mockResolvedValueOnce({ available: false });
    expect(await hooks.invokeNativeTranslate('海は静かだった。')).toBe(true);
    expect(plugin.invokeProcessText).toHaveBeenCalledExactlyOnceWith({ text: '海は静かだった。' });
    expect(await hooks.invokeNativeTranslate('海')).toBe(false);
  });

  it('hands over the file that the app was opened with', async () => {
    const file = { path: 'content://downloads/17', name: 'Slime 3.cbz', storageKind: 'saf_uri' };
    plugin.getInitialIntentFile.mockResolvedValueOnce({ file }).mockResolvedValue({ file: null });
    expect(await hooks.getLaunchIntentFile()).toEqual(file);
    expect(await hooks.getLaunchIntentFile()).toBeNull();
  });

  it('reports files that are opened while the app is running, until nobody listens', async () => {
    const remove = vi.fn(() => Promise.resolve());
    plugin.addListener.mockResolvedValue({ remove });
    const listener = vi.fn();
    const stop = await hooks.onLaunchIntentFile(listener);
    const [event, report] = plugin.addListener.mock.calls[0] as [string, (file: unknown) => void];
    expect(event).toBe('launchIntentFile');
    const file = { path: '/storage/emulated/0/a.epub', name: 'a.epub', storageKind: 'external' };
    report(file);
    expect(listener).toHaveBeenCalledExactlyOnceWith(file);
    stop();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('tells when the app is on the screen again', async () => {
    const remove = vi.fn(() => Promise.resolve());
    app.addListener.mockResolvedValue({ remove });
    const listener = vi.fn();
    const stop = await hooks.onAppShown(listener);
    const [event, report] = app.addListener.mock.lastCall as [
      string,
      (state: { isActive: boolean }) => void,
    ];
    expect(event).toBe('appStateChange');
    report({ isActive: false });
    expect(listener).not.toHaveBeenCalled();
    report({ isActive: true });
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('reports real failures instead of hiding them', async () => {
    plugin.getBrightness.mockRejectedValue(new Error('window is gone'));
    await expect(hooks.getScreenBrightness()).rejects.toThrow('window is gone');
    // Pretending that an image was saved would be worse than an error.
    await expect(
      hooks.exportImageLossless({ bytes: new Uint8Array(), filename: 'a', mimeType: 'b' }),
    ).rejects.toThrow();
  });

  describe('exporting an image', () => {
    const bytes = Uint8Array.from({ length: WRITE_CHUNK_BYTES * 2 + 5 }, (_, index) => index % 251);
    const image = { bytes, filename: 'plate.png', mimeType: 'image/png' };

    it('hands the exact bytes over in a file, since they are too large for a message', async () => {
      plugin.exportImageToGallery.mockResolvedValue({ savedPath: 'Pictures/Kanso/plate.png' });
      expect(await hooks.exportImageLossless(image)).toEqual({
        savedPath: 'Pictures/Kanso/plate.png',
      });

      const writes = [...filesystem.writeFile.mock.calls, ...filesystem.appendFile.mock.calls].map(
        ([options]) => options as { path: string; directory: string; data: string },
      );
      const written = Buffer.concat(writes.map(({ data }) => Buffer.from(data, 'base64')));
      expect(written.equals(Buffer.from(bytes))).toBe(true);
      expect(writes).toHaveLength(3);

      const [first] = writes;
      const cacheFile = { path: first?.path, directory: 'CACHE' };
      for (const write of writes) expect(write).toMatchObject(cacheFile);
      expect(plugin.exportImageToGallery).toHaveBeenCalledExactlyOnceWith({
        cachePath: cacheFile.path,
        filename: 'plate.png',
        mimeType: 'image/png',
      });
      expect(filesystem.deleteFile).toHaveBeenCalledExactlyOnceWith(cacheFile);
      const [deleted = 0] = filesystem.deleteFile.mock.invocationCallOrder;
      expect(deleted).toBeGreaterThan(plugin.exportImageToGallery.mock.invocationCallOrder[0] ?? 0);
    });

    it('never uses the same file twice', async () => {
      plugin.exportImageToGallery.mockResolvedValue({ savedPath: '' });
      await Promise.all([hooks.exportImageLossless(image), hooks.exportImageLossless(image)]);
      const paths = plugin.exportImageToGallery.mock.calls.map(
        ([options]) => (options as { cachePath: string }).cachePath,
      );
      expect(new Set(paths).size).toBe(2);
    });

    it('removes the file and reports the problem if saving fails', async () => {
      plugin.exportImageToGallery.mockRejectedValue(new Error('no space left'));
      await expect(hooks.exportImageLossless(image)).rejects.toThrow('no space left');
      expect(filesystem.deleteFile).toHaveBeenCalledTimes(1);

      // Also if that problem kept the file from being written at all.
      filesystem.writeFile.mockRejectedValue(new Error('cache is full'));
      filesystem.deleteFile.mockRejectedValue(new Error('no such file'));
      await expect(hooks.exportImageLossless(image)).rejects.toThrow('cache is full');
      expect(plugin.exportImageToGallery).toHaveBeenCalledTimes(1);
    });
  });

  describe('exporting text', () => {
    const file = {
      text: '# 灯台',
      filename: '灯台 2026-12-28 143005.md',
      mimeType: 'text/markdown',
    };

    it('creates a file that other apps can open', async () => {
      expect(await hooks.exportTextFile(file)).toEqual({
        savedPath: 'Documents/Kanso/灯台 2026-12-28 143005.md',
      });
      expect(filesystem.writeFile).toHaveBeenCalledExactlyOnceWith({
        path: 'Kanso/灯台 2026-12-28 143005.md',
        data: '# 灯台',
        directory: 'DOCUMENTS',
        encoding: 'utf8',
        recursive: true,
      });
    });

    describe('under a name that may be taken', () => {
      const backup = {
        text: '{}',
        filename: 'kanso-backup-2026-12-28.json',
        alternativeFilename: 'kanso-backup-2026-12-28 143005.json',
        mimeType: 'application/json',
      };
      const written = () =>
        filesystem.writeFile.mock.calls.map(([options]) => (options as { path: string }).path);

      it('uses that name if it is free', async () => {
        filesystem.stat.mockRejectedValue(new Error('no such file'));
        const { savedPath } = await hooks.exportTextFile(backup);
        expect(savedPath).toBe('Documents/Kanso/kanso-backup-2026-12-28.json');
        expect(filesystem.writeFile).toHaveBeenCalledTimes(1);
      });

      it('never replaces the file that has it', async () => {
        const { savedPath } = await hooks.exportTextFile(backup);
        expect(savedPath).toBe('Documents/Kanso/kanso-backup-2026-12-28 143005.json');
        expect(written()).toEqual(['Kanso/kanso-backup-2026-12-28 143005.json']);
      });

      it('takes the other one if the file belongs to an earlier installation', async () => {
        const denied = Object.assign(new Error('denied'), { code: 'OS-PLUG-FILE-0007' });
        filesystem.stat.mockRejectedValue(denied);
        filesystem.writeFile.mockRejectedValueOnce(denied);
        const { savedPath } = await hooks.exportTextFile(backup);
        expect(savedPath).toBe('Documents/Kanso/kanso-backup-2026-12-28 143005.json');
        // If that does not work either, the device cannot do it at all.
        filesystem.writeFile.mockRejectedValue(denied);
        await expect(hooks.exportTextFile(backup)).rejects.toBeInstanceOf(ExportUnavailableError);
      });
    });

    it('tells a missing permission from other problems', async () => {
      const denied = Object.assign(new Error('denied'), { code: 'OS-PLUG-FILE-0007' });
      filesystem.writeFile.mockRejectedValue(denied);
      await expect(hooks.exportTextFile(file)).rejects.toBeInstanceOf(ExportUnavailableError);
      filesystem.writeFile.mockRejectedValue(new Error('no space left'));
      await expect(hooks.exportTextFile(file)).rejects.toThrow('no space left');
    });
  });

  describe('the volume keys', () => {
    /** Android's side: hands out listeners, and reports a key to all that are left. */
    function watchKeys() {
      const listeners = new Set<(key: { direction: 'up' | 'down' }) => void>();
      plugin.addListener.mockImplementation(
        (_event: string, listener: (key: { direction: 'up' | 'down' }) => void) => {
          listeners.add(listener);
          return Promise.resolve({ remove: () => Promise.resolve(listeners.delete(listener)) });
        },
      );
      plugin.setVolumeKeyInterception.mockResolvedValue(undefined);
      return (direction: 'up' | 'down') => listeners.forEach((listener) => listener({ direction }));
    }
    const switched = () =>
      plugin.setVolumeKeyInterception.mock.calls.map(
        ([options]) => (options as { enabled: boolean }).enabled,
      );

    it('are reported until the book is closed, and then change the volume again', async () => {
      const press = watchKeys();
      const onKey = vi.fn();
      const stop = await hooks.setVolumeKeyNavigation(true, onKey);
      expect(plugin.addListener).toHaveBeenCalledWith('volumeKeyPressed', expect.any(Function));
      expect(switched()).toEqual([true]);
      press('down');
      press('up');
      expect(onKey.mock.calls).toEqual([['down'], ['up']]);

      stop();
      stop();
      expect(switched()).toEqual([true, false]);
      press('down');
      expect(onKey).toHaveBeenCalledTimes(2);
    });

    it('stay with the next book, whichever order the two are closed and opened in', async () => {
      const press = watchKeys();
      const [before, after] = [vi.fn(), vi.fn()];
      const stopBefore = await hooks.setVolumeKeyNavigation(true, before);
      const stopAfter = await hooks.setVolumeKeyNavigation(true, after);
      stopBefore();
      expect(switched().at(-1)).toBe(true);
      press('down');
      expect(before).not.toHaveBeenCalled();
      expect(after).toHaveBeenCalledTimes(1);
      stopAfter();
      expect(switched().at(-1)).toBe(false);
    });

    it('are left alone if nobody wants them', async () => {
      const stop = await hooks.setVolumeKeyNavigation(false, vi.fn());
      stop();
      expect(plugin.addListener).not.toHaveBeenCalled();
      expect(plugin.setVolumeKeyInterception).not.toHaveBeenCalled();
    });
  });

  it('changes the brightness and gives it back to the system', async () => {
    plugin.getBrightness.mockResolvedValue({ value: 0.4 });
    plugin.setBrightness.mockResolvedValue(undefined);
    expect(await hooks.getScreenBrightness()).toBe(0.4);
    await hooks.setScreenBrightness(0.3);
    await hooks.setScreenBrightness(-1);
    expect(plugin.setBrightness.mock.calls).toEqual([[{ value: 0.3 }], [{ value: -1 }]]);
  });

  it("switches Android's toolbar for selected text", async () => {
    // Older installations of the app do not know this method.
    await expect(hooks.setSelectionToolbar(false)).resolves.toBeUndefined();
    plugin.setSelectionToolbar.mockResolvedValue(undefined);
    await hooks.setSelectionToolbar(true);
    expect(plugin.setSelectionToolbar).toHaveBeenLastCalledWith({ enabled: true });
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
