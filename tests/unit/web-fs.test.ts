// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FileUnavailableError } from '@/adapters/filesystem/types';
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

    expect(await files.statFile(path, 'opfs')).toMatchObject({ size: 1 });

    await files.deleteAppFile(path);
    expect(await files.statFile(path, 'opfs')).toBeNull();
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
    expect(files.canPickDirectory()).toBe(false);
    expect(await files.getDefaultStorageRoots()).toEqual([]);
    await expect(files.listDirectory('/sdcard')).rejects.toThrow(FileUnavailableError);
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

describe('folders of the computer', () => {
  /** Behaves like the handles of a browser, except that nothing can store them. */
  const fileHandle = (name: string, content: string) => ({
    kind: 'file',
    name,
    getFile: () => Promise.resolve(new File([content], name, { lastModified: 7 })),
  });
  interface Entry {
    kind: string;
    name: string;
  }
  interface FolderHandle extends Entry {
    queryPermission: () => Promise<string>;
    requestPermission: () => Promise<string>;
    isSameEntry: (other: unknown) => Promise<boolean>;
    entries: () => AsyncGenerator<[string, unknown]>;
    getDirectoryHandle: (name: string) => Promise<unknown>;
    getFileHandle: (name: string) => Promise<unknown>;
  }
  function folderHandle(name: string, content: Entry[]): FolderHandle {
    const find = (kind: string, wanted: string) => {
      const entry = content.find((other) => other.name === wanted && other.kind === kind);
      return entry
        ? Promise.resolve(entry)
        : Promise.reject(new DOMException('gone', 'NotFoundError'));
    };
    const handle: FolderHandle = {
      kind: 'directory',
      name,
      queryPermission: () => Promise.resolve('granted'),
      requestPermission: () => Promise.resolve('granted'),
      isSameEntry: (other) => Promise.resolve(other === handle),
      async *entries() {
        for (const entry of content) yield await Promise.resolve([entry.name, entry] as const);
      },
      getDirectoryHandle: (wanted) => find('directory', wanted),
      getFileHandle: (wanted) => find('file', wanted),
    };
    return handle;
  }

  const offer = (pick: () => Promise<unknown>) =>
    Object.assign(window, { showDirectoryPicker: pick });
  afterEach(() => Reflect.deleteProperty(window, 'showDirectoryPicker'));

  const books = () =>
    folderHandle('Books', [
      fileHandle('Vol. 10.cbz', 'ten'),
      fileHandle('Vol. 2.cbz', 'two'),
      fileHandle('notes.txt', ''),
      fileHandle('.hidden.epub', ''),
      folderHandle('Novels', [fileHandle('100% #1.epub', 'novel')]),
    ]);

  it('can be opened, listed and read', async () => {
    vi.spyOn(console, 'info').mockReturnValue();
    const handle = books();
    offer(() => Promise.resolve(handle));
    const files = new WebFileSystem();
    expect(files.canPickDirectory()).toBe(true);
    expect(await files.getDefaultStorageRoots()).toEqual([]);

    const root = await files.pickDirectory();
    if (!root) throw new Error('No folder');
    expect(root.label).toBe('Books');
    expect(await files.getDefaultStorageRoots()).toEqual([{ ...root, isPicked: true }]);
    expect(await files.pickDirectory()).toEqual(root);

    const entries = await files.listDirectory(root.path);
    expect(entries.map(({ name }) => name)).toEqual(['Novels', 'Vol. 2.cbz', 'Vol. 10.cbz']);
    expect(entries[1]).toMatchObject({ size: 3, modifiedAt: 7, isDirectory: false });

    const [novel] = await files.listDirectory(entries[0]?.path ?? '');
    expect(novel?.name).toBe('100% #1.epub');
    const path = novel?.path ?? '';
    expect(await files.statFile(path, 'external')).toEqual({ size: 5, modifiedAt: 7 });
    const bytes = await files.readFileBytes(path, 'external');
    expect(Buffer.from(bytes).toString()).toBe('novel');

    await files.releaseDirectory(root.path);
    expect(await files.getDefaultStorageRoots()).toEqual([]);
    await expect(files.listDirectory(root.path)).rejects.toMatchObject({ reason: 'missing' });
  });

  it('may be refused, gone, or not chosen at all', async () => {
    vi.spyOn(console, 'info').mockReturnValue();
    const handle = books();
    offer(() => Promise.resolve(handle));
    const files = new WebFileSystem();
    const { path } = (await files.pickDirectory()) ?? { path: '' };
    await expect(files.listDirectory(`${path}/Gone`)).rejects.toMatchObject({ reason: 'missing' });
    await expect(files.statFile(`${path}/x.epub`, 'external')).rejects.toMatchObject({
      reason: 'missing',
    });

    handle.queryPermission = () => Promise.resolve('prompt');
    expect(await files.listDirectory(path)).toHaveLength(3);
    // Without a click, browsers do not even ask.
    handle.requestPermission = () => Promise.reject(new DOMException('no click', 'SecurityError'));
    await expect(files.listDirectory(path)).rejects.toMatchObject({ reason: 'no-access' });

    offer(() => Promise.reject(new DOMException('cancelled', 'AbortError')));
    expect(await files.pickDirectory()).toBeNull();
    offer(() => Promise.reject(new DOMException('not allowed', 'SecurityError')));
    await expect(files.pickDirectory()).rejects.toThrow('not allowed');
  });
});
