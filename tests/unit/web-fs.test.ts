// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { WebFileSystem } from '@/adapters/filesystem/web-fs';

// jsdom has no OPFS, so this covers the IndexedDB fallback. tests/e2e/storage.spec.ts runs the
// same round-trip on real OPFS.
describe('WebFileSystem', () => {
  it('writes, reads, overwrites and deletes app files', async () => {
    const files = new WebFileSystem();
    const path = await files.writeAppFile('./covers//a.bin', new Uint8Array([0, 1, 254, 255]));
    expect(path).toBe('covers/a.bin');
    expect(await files.readFileBytes(path, 'opfs')).toEqual(new Uint8Array([0, 1, 254, 255]));

    await files.writeAppFile(path, new Uint8Array([9]));
    // A second instance proves that the data is stored and not just cached.
    expect(await new WebFileSystem().readFileBytes(path, 'opfs')).toEqual(new Uint8Array([9]));

    await files.deleteAppFile(path);
    await expect(files.readFileBytes(path, 'opfs')).rejects.toThrow(/not found/i);
    await expect(files.deleteAppFile(path)).resolves.toBeUndefined();
  });

  it('refuses paths outside the app folder', async () => {
    const files = new WebFileSystem();
    await expect(files.writeAppFile('../x', new Uint8Array())).rejects.toThrow();
    await expect(files.readFileBytes('/etc/passwd', 'opfs')).rejects.toThrow();
  });

  it('reports device storage as unavailable', async () => {
    const files = new WebFileSystem();
    expect(await files.hasAllFilesAccess()).toBe(false);
    expect(await files.requestAllFilesAccess()).toBe(false);
    expect(await files.listDirectory()).toEqual([]);
    expect(await files.getDefaultStorageRoots()).toEqual([]);
    await expect(files.readFileBytes('/sdcard/a.epub', 'external')).rejects.toThrow(/external/);
  });

  it('returns the picked files and cleans up the input', async () => {
    const picking = new WebFileSystem().pickBookFiles();
    const input = document.querySelector('input');
    expect(input?.accept).toContain('.cbz');
    expect(input?.multiple).toBe(true);

    const file = new File([new Uint8Array([80, 75])], 'a.epub');
    Object.defineProperty(input, 'files', { value: [file] });
    input?.dispatchEvent(new Event('change'));

    const load = vi.spyOn(file, 'arrayBuffer');
    const [picked] = await picking;
    expect(picked?.name).toBe('a.epub');
    // Nothing is loaded before it is needed.
    expect(load).not.toHaveBeenCalled();
    expect(await picked?.read()).toEqual(new Uint8Array([80, 75]));
    expect(document.querySelector('input')).toBeNull();
  });

  it('treats a cancelled picker as "nothing picked"', async () => {
    const picking = new WebFileSystem().pickFontFile();
    document.querySelector('input')?.dispatchEvent(new Event('cancel'));
    expect(await picking).toBeNull();
  });
});
