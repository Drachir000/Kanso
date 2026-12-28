import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AndroidFileSystem, READ_CHUNK_BYTES } from '@/adapters/filesystem/android-fs';
import { FileUnavailableError } from '@/adapters/filesystem/types';

const { plugin, filesystem } = vi.hoisted(() => ({
  plugin: {
    hasAllFilesAccess: vi.fn(),
    requestAllFilesAccess: vi.fn(),
    listDirectory: vi.fn(),
    getDefaultStorageRoots: vi.fn(),
    statFile: vi.fn(),
    readFileChunk: vi.fn(),
    copyToAppFiles: vi.fn(),
    pickFiles: vi.fn(),
    pickDirectory: vi.fn(),
    releaseDirectory: vi.fn(),
  },
  filesystem: { stat: vi.fn(), deleteFile: vi.fn(), mkdir: vi.fn(), rename: vi.fn() },
}));

vi.mock('@capacitor/core', () => ({
  registerPlugin: () => plugin,
  // What the app does on Android. It does not encode anything.
  Capacitor: {
    convertFileSrc: (path: string) =>
      path.startsWith('content:')
        ? path.replace('content:/', 'http://localhost/_capacitor_content_')
        : `http://localhost/_capacitor_file_${path.replace('file://', '')}`,
  },
}));
vi.mock('@capacitor/filesystem', () => ({
  Filesystem: filesystem,
  Directory: { Data: 'DATA' },
}));

const files = new AndroidFileSystem();
const nativeError = (code: string) => Object.assign(new Error(code), { code });
const bytesOf = (length: number) =>
  Uint8Array.from({ length }, (_, index) => (index * 7 + (index >> 8)) % 256);

/** Serves a file of the device in parts, like the native side. */
function servePartsOf(bytes: Uint8Array) {
  plugin.readFileChunk.mockImplementation((options: { offset: number; length: number }) => {
    const part = bytes.subarray(options.offset, options.offset + options.length);
    return Promise.resolve({ data: Buffer.from(part).toString('base64') });
  });
}

const answer = vi.fn<(url: string) => Promise<Response>>();
beforeEach(() => {
  answer.mockReset().mockRejectedValue(new TypeError('Failed to fetch'));
  vi.stubGlobal('fetch', answer);
});
afterEach(() => {
  for (const method of [...Object.values(plugin), ...Object.values(filesystem)]) method.mockReset();
});

describe('reading files of the device', () => {
  const PATH = '/storage/emulated/0/Manga #3/100%? 港.cbz';

  it('streams them, whatever they are called', async () => {
    const bytes = bytesOf(1000);
    plugin.statFile.mockResolvedValue({ file: { size: 1000, modifiedAt: 5 } });
    answer.mockResolvedValue(new Response(bytes));
    expect(await files.readFileBytes(PATH, 'external')).toEqual(bytes);

    const { pathname, search, hash } = new URL(answer.mock.calls[0]?.[0] ?? '');
    expect(decodeURIComponent(pathname)).toBe(`/_capacitor_file_${PATH}`);
    expect([search, hash]).toEqual(['', '']);
    expect(plugin.readFileChunk).not.toHaveBeenCalled();
  });

  it('streams picked files without encoding their address once more', async () => {
    const uri = 'content://documents/tree/primary%3AManga/document/primary%3AManga%2Fa%20%231.cbz';
    plugin.statFile.mockResolvedValue({ file: { size: -1, modifiedAt: 0 } });
    answer.mockResolvedValue(new Response(bytesOf(10)));
    expect(await files.readFileBytes(uri, 'saf_uri')).toEqual(bytesOf(10));
    expect(answer).toHaveBeenCalledExactlyOnceWith(
      uri.replace('content:/', 'http://localhost/_capacitor_content_'),
    );
  });

  it.each([
    ['cannot be reached', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['knows no such file', () => Promise.resolve(new Response(null, { status: 404 }))],
    ['stops too early', () => Promise.resolve(new Response(bytesOf(5)))],
  ])('reads small parts if the local server %s', async (_, respond) => {
    const bytes = bytesOf(READ_CHUNK_BYTES * 2 + 123);
    plugin.statFile.mockResolvedValue({ file: { size: bytes.length, modifiedAt: 5 } });
    answer.mockImplementation(respond);
    servePartsOf(bytes);
    const read = await files.readFileBytes(PATH, 'external');
    expect(Buffer.compare(read, bytes)).toBe(0);
    expect(plugin.readFileChunk.mock.calls.map(([options]) => options as unknown)).toEqual(
      [0, 1, 2].map((part) => ({
        path: PATH,
        offset: part * READ_CHUNK_BYTES,
        length: READ_CHUNK_BYTES,
      })),
    );
    // More would not fit into one message to the app.
    expect(READ_CHUNK_BYTES).toBeLessThanOrEqual(4 * 1024 * 1024);
  });

  it('reads parts until the end if nobody knows the size', async () => {
    plugin.statFile.mockResolvedValue({ file: { size: -1, modifiedAt: 0 } });
    servePartsOf(bytesOf(READ_CHUNK_BYTES));
    expect(await files.readFileBytes('content://a/1', 'saf_uri')).toHaveLength(READ_CHUNK_BYTES);
    servePartsOf(new Uint8Array());
    expect(await files.readFileBytes('content://a/1', 'saf_uri')).toHaveLength(0);
  });

  it('says whether a file is gone or out of reach', async () => {
    plugin.statFile.mockResolvedValue({ file: null });
    const read = () => files.readFileBytes(PATH, 'external');
    await expect(read()).rejects.toMatchObject({ reason: 'missing' });
    expect(await files.statFile(PATH, 'external')).toBeNull();

    plugin.statFile.mockRejectedValue(nativeError('NO_ACCESS'));
    await expect(read()).rejects.toBeInstanceOf(FileUnavailableError);
    await expect(read()).rejects.toMatchObject({ reason: 'no-access' });
    await expect(files.statFile(PATH, 'external')).rejects.toMatchObject({ reason: 'no-access' });

    // It may disappear in between, too.
    plugin.statFile.mockResolvedValue({ file: { size: 9, modifiedAt: 0 } });
    plugin.readFileChunk.mockRejectedValue(nativeError('NOT_FOUND'));
    await expect(read()).rejects.toMatchObject({ reason: 'missing' });
    plugin.readFileChunk.mockRejectedValue(new Error('disk error'));
    await expect(read()).rejects.toThrow('disk error');
  });

  it('does not try again if there is not enough memory', async () => {
    plugin.statFile.mockResolvedValue({ file: { size: Number.MAX_SAFE_INTEGER, modifiedAt: 0 } });
    answer.mockResolvedValue(new Response(bytesOf(5)));
    await expect(files.readFileBytes(PATH, 'external')).rejects.toThrow(RangeError);
    expect(plugin.readFileChunk).not.toHaveBeenCalled();
  });
});

describe('private files', () => {
  it('are read from their own folder', async () => {
    filesystem.stat.mockResolvedValue({ uri: 'file:///data/app-files/a.epub', size: 3, mtime: 8 });
    answer.mockResolvedValue(new Response(bytesOf(3)));
    expect(await files.readFileBytes('a.epub', 'internal')).toEqual(bytesOf(3));
    expect(await files.statFile('a.epub', 'internal')).toEqual({ size: 3, modifiedAt: 8 });
    expect(filesystem.stat).toHaveBeenCalledWith({ path: 'app-files/a.epub', directory: 'DATA' });
    expect(plugin.statFile).not.toHaveBeenCalled();

    filesystem.stat.mockRejectedValue(new Error('no such file'));
    expect(await files.statFile('a.epub', 'internal')).toBeNull();
    await expect(files.readFileBytes('a.epub', 'internal')).rejects.toMatchObject({
      reason: 'missing',
    });
  });

  it('can be copied from the device without loading them', async () => {
    plugin.copyToAppFiles.mockResolvedValue(undefined);
    expect(await files.copyIntoAppFiles('content://a/1', 'books//1.epub')).toBe('books/1.epub');
    expect(plugin.copyToAppFiles).toHaveBeenCalledExactlyOnceWith({
      path: 'content://a/1',
      destination: 'app-files/books/1.epub',
    });
    await expect(files.copyIntoAppFiles('content://a/1', '../databases/x')).rejects.toThrow();
    expect(answer).not.toHaveBeenCalled();
  });

  it('moves its own files instead of copying them', async () => {
    // The folder is there already.
    filesystem.mkdir.mockRejectedValue(nativeError('OS-PLUG-FILE-0010'));
    filesystem.rename.mockResolvedValue(undefined);
    expect(await files.moveAppFile('incoming/book', 'books//1.cbz')).toBe('books/1.cbz');
    expect(filesystem.mkdir).toHaveBeenCalledExactlyOnceWith({
      path: 'app-files/books',
      directory: 'DATA',
      recursive: true,
    });
    expect(filesystem.rename).toHaveBeenCalledExactlyOnceWith({
      from: 'app-files/incoming/book',
      directory: 'DATA',
      to: 'app-files/books/1.cbz',
      toDirectory: 'DATA',
    });
    await expect(files.moveAppFile('incoming/book', '../databases/x')).rejects.toThrow();
  });

  it('are the only ones that can be deleted', async () => {
    await expect(files.deleteAppFile('/storage/emulated/0/Books/a.epub')).rejects.toThrow();
    await expect(files.deleteAppFile('content://documents/a')).rejects.toThrow();
    expect(filesystem.deleteFile).not.toHaveBeenCalled();
  });
});

describe('browsing the device', () => {
  it('lists folders first, and volume 2 before volume 10', async () => {
    const entry = (name: string, isDirectory = false) => ({
      name,
      path: `/storage/emulated/0/${name}`,
      isDirectory,
      size: 1,
      modifiedAt: 1,
    });
    plugin.listDirectory.mockResolvedValue({
      entries: [entry('Vol. 10.cbz'), entry('Vol. 2.cbz'), entry('Books', true)],
    });
    const names = (await files.listDirectory('/storage/emulated/0')).map(({ name }) => name);
    expect(names).toEqual(['Books', 'Vol. 2.cbz', 'Vol. 10.cbz']);

    plugin.listDirectory.mockRejectedValue(nativeError('NO_ACCESS'));
    await expect(files.listDirectory('/data')).rejects.toMatchObject({ reason: 'no-access' });
  });

  it('asks for access and tells where to start', async () => {
    plugin.hasAllFilesAccess.mockResolvedValue({ granted: false });
    plugin.requestAllFilesAccess.mockResolvedValue({ granted: true });
    expect(await files.hasAllFilesAccess()).toBe(false);
    expect(await files.requestAllFilesAccess()).toBe(true);
    const roots = [{ label: 'Books', path: '/storage/emulated/0/Books', isPicked: false }];
    plugin.getDefaultStorageRoots.mockResolvedValue({ roots });
    expect(await files.getDefaultStorageRoots()).toEqual(roots);

    // Before Android 11, nobody can grant this.
    plugin.requestAllFilesAccess.mockRejectedValue(nativeError('UNAVAILABLE'));
    expect(await files.requestAllFilesAccess()).toBe(false);
  });

  it('works with a single folder as well', async () => {
    const folder = { label: 'Manga', path: 'content://documents/tree/primary%3AManga' };
    plugin.pickDirectory.mockResolvedValueOnce({ folder }).mockResolvedValueOnce({ folder: null });
    expect(files.canPickDirectory()).toBe(true);
    expect(await files.pickDirectory()).toEqual(folder);
    expect(await files.pickDirectory()).toBeNull();
    await files.releaseDirectory(folder.path);
    expect(plugin.releaseDirectory).toHaveBeenCalledExactlyOnceWith({ path: folder.path });
  });

  it('loads picked files only when they are needed, and says where they are', async () => {
    plugin.pickFiles.mockResolvedValue({ files: [{ path: 'content://a/1', name: 'a.cbz' }] });
    const [picked] = await files.pickBookFiles();
    expect(picked).toMatchObject({ name: 'a.cbz', externalPath: 'content://a/1' });
    expect(plugin.statFile).not.toHaveBeenCalled();
    plugin.statFile.mockResolvedValue({ file: { size: 4, modifiedAt: 0 } });
    answer.mockResolvedValue(new Response(bytesOf(4)));
    expect(await picked?.read()).toEqual(bytesOf(4));
  });
});
