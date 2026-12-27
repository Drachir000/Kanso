import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ArchiveError,
  type ArchiveManifest,
  type ExtractedEntry,
} from '../../src/workers/archive-messages';
import { ArchiveHost } from '../../src/workers/archive/archive-host';
import { sha256Of } from '../fixtures/images';
import { createRar, type RarFile, type RarOptions } from '../fixtures/rar';
import { ENCRYPTED_7Z, ENCRYPTED_NAMES_7Z, SOLID_7Z } from '../fixtures/seven-zip';
import {
  comicFiles,
  comicFilesWithInfo,
  comicPage,
  comicPageSize,
  createCbz,
  PAGE_PATHS,
} from '../fixtures/synthetic-comic';
import { createZip } from '../fixtures/zip';
import { wasmFromDisk } from '../helpers/archive-wasm';

/*
 * Unpacks real archives with the real WASM builds of libarchive and UnRAR. Only the messages
 * between the threads are missing here; the browser tests cover those.
 */

const libarchive = vi.fn(wasmFromDisk.libarchive);
const unrar = vi.fn(wasmFromDisk.unrar);
let host: ArchiveHost;

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  libarchive.mockClear();
  unrar.mockClear();
  host = new ArchiveHost({ libarchive, unrar });
});

const open = (bytes: Uint8Array, archiveId = 'a') =>
  host.handle({ type: 'openArchive', archiveId, bytes }) as Promise<ArchiveManifest>;
const extract = (path: string, archiveId = 'a') =>
  host.handle({ type: 'extractEntry', archiveId, path }) as Promise<ExtractedEntry>;
const close = (archiveId = 'a') => host.handle({ type: 'closeArchive', archiveId });

/** The beginning of a JPEG file of 500 x 700 pixels, with comments in front of its size. */
function jpegWithNote(note: string): Uint8Array {
  const segment = (marker: number, content: Buffer) =>
    Buffer.concat([
      Buffer.from([0xff, marker, (content.length + 2) >> 8, (content.length + 2) & 0xff]),
      content,
    ]);
  const comments = note.match(/.{1,60000}/g) ?? [];
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      ...comments.map((comment) => segment(0xfe, Buffer.from(comment))),
      segment(0xc0, Buffer.from([8, 700 >> 8, 700 & 0xff, 500 >> 8, 500 & 0xff, 3])),
    ]),
  );
}

const pathsOf = ({ pages }: ArchiveManifest) => pages.map(({ path }) => path);

async function errorCodeOf(bytes: Uint8Array): Promise<string> {
  const error: unknown = await open(bytes).then(
    () => null,
    (reason: unknown) => reason,
  );
  if (error === null) return 'none';
  expect(error).toBeInstanceOf(ArchiveError);
  return (error as ArchiveError).code;
}

/** Every page comes out in the right order, and exactly as it went in. */
async function expectAllPages(bytes: Uint8Array, files: readonly RarFile[] = comicFiles()) {
  const manifest = await open(bytes);
  expect(pathsOf(manifest)).toEqual(files.map(({ path }) => path));
  // From the last to the first, because readers must not depend on the order.
  for (const { path, data } of files.toReversed()) {
    const entry = await extract(path);
    expect(sha256Of(entry.bytes)).toBe(sha256Of(data));
    expect(entry).toMatchObject({ mimeType: 'image/png', format: 'png' });
  }
  return manifest;
}

describe('ZIP', () => {
  it('finds the pages between chapters and junk, and reads ComicInfo.xml', async () => {
    const manifest = await expectAllPages(createCbz());

    expect(manifest.archiveType).toBe('zip');
    expect(manifest.comicInfo).toMatchObject({ title: 'The Paper Lantern', direction: 'rtl' });
    expect(manifest.pages[0]).toEqual({
      path: 'cover.png',
      size: comicPage(1).length,
      mimeType: 'image/png',
      format: 'png',
      ...comicPageSize(1),
    });
    expect(manifest.pages.map(({ width, height }) => ({ width, height }))).toEqual(
      [1, 2, 3, 4].map(comicPageSize),
    );
  });

  it('finds the size of an image behind a long note', async () => {
    const note = randomBytes(40_000).toString('base64url');
    const late = jpegWithNote(note);
    const manifest = await open(
      createZip([
        { name: '1.jpg', data: late },
        { name: '2.jpg', data: late, stored: true },
        { name: '3.jpg', data: jpegWithNote(note + note) },
      ]),
    );
    const size = { width: 500, height: 700 };
    // The third one would take unpacking too much of the file.
    const unknown = { width: null, height: null };
    expect(manifest.pages).toMatchObject([size, size, unknown]);
  });

  it('does not load any WASM', async () => {
    await open(createCbz());

    expect(libarchive).not.toHaveBeenCalled();
    expect(unrar).not.toHaveBeenCalled();
  });

  it('reads files without compression', async () => {
    const files = comicFiles();
    await expectAllPages(
      createZip(files.map(({ path, data }) => ({ name: path, data, stored: true }))),
    );
  });

  it('judges a page by its content, not by its extension', async () => {
    await open(createZip([{ name: 'page.jpg', data: comicPage(1) }]));

    expect(await extract('page.jpg')).toMatchObject({ mimeType: 'image/png', format: 'png' });
  });

  it('skips a damaged file, but keeps the others', async () => {
    const archive = createZip([
      { name: '1.png', data: comicPage(1) },
      { name: '2.png', data: comicPage(2) },
    ]);
    const start = 30 + '1.png'.length;
    archive.fill(0xff, start, start + 20);

    expect(pathsOf(await open(archive))).toEqual(['2.png']);
  });

  it('recognizes archives with a password', async () => {
    const archive = createZip([{ name: '1.png', data: comicPage(1) }]);
    const directory = Buffer.from(archive).indexOf('PK\x01\x02', 0, 'latin1');
    archive[directory + 8] = (archive[directory + 8] ?? 0) | 1;

    expect(await errorCodeOf(archive)).toBe('encrypted');
  });

  it('reports archives without images', async () => {
    expect(await errorCodeOf(createZip([]))).toBe('no-pages');
    expect(await errorCodeOf(createZip([{ name: 'fake.jpg', data: 'text' }]))).toBe('no-pages');
  });
});

describe.each(['rar4', 'rar5'] as const)('%s', (format) => {
  const kinds: [string, Omit<RarOptions, 'format'>][] = [
    ['stored', {}],
    ['compressed', { isCompressed: true }],
    ['solid', { isSolid: true }],
  ];

  it.each(kinds)('reads %s files', async (_, options) => {
    const manifest = await expectAllPages(createRar(comicFilesWithInfo(), { format, ...options }));

    expect(manifest.archiveType).toBe(format);
    expect(manifest.comicInfo?.title).toBe('The Paper Lantern');
  });

  it('needs UnRAR only for what libarchive cannot read', async () => {
    await open(createRar(comicFiles(), { format, isCompressed: true }), 'b');
    expect(unrar).not.toHaveBeenCalled();

    await open(createRar(comicFiles(), { format, isSolid: true }), 'c');
    expect(unrar).toHaveBeenCalledTimes(format === 'rar4' ? 1 : 0);
  });

  it.each(kinds)('keeps Japanese names in %s archives', async (_, options) => {
    const files = [
      { path: '第2話/表紙.png', data: comicPage(1) },
      { path: '第10話/ページ 1.png', data: comicPage(2) },
    ];
    await expectAllPages(createRar(files, { format, ...options }), files);
  });

  it('skips files that only look like images', async () => {
    const files = [
      { path: '1.jpg', data: Buffer.from('<html></html>') },
      { path: '2.png', data: comicPage(1) },
      { path: '__MACOSX/._2.png', data: comicPage(2) },
    ];
    expect(pathsOf(await open(createRar(files, { format })))).toEqual(['2.png']);
  });

  it.each(['content', 'names'] as const)('recognizes encrypted %s', async (encrypted) => {
    expect(await errorCodeOf(createRar(comicFiles(), { format, encrypted }))).toBe('encrypted');
  });

  it('reports archives without images', async () => {
    const files = [{ path: 'readme.txt', data: Buffer.from('Hello') }];
    expect(await errorCodeOf(createRar(files, { format }))).toBe('no-pages');
  });
});

describe('7z', () => {
  it('reads all pages of a solid archive', async () => {
    const manifest = await open(SOLID_7Z.bytes);

    expect(manifest.archiveType).toBe('7z');
    expect(manifest.comicInfo).toMatchObject({ title: 'The Glass Orchard', author: 'Aki Sora' });
    expect(pathsOf(manifest)).toEqual(PAGE_PATHS);
    for (const { path, sha256 } of SOLID_7Z.pages) {
      expect(sha256Of((await extract(path)).bytes)).toBe(sha256);
    }
  });

  it('recognizes archives with a password', async () => {
    expect(await errorCodeOf(ENCRYPTED_7Z)).toBe('encrypted');
    expect(await errorCodeOf(ENCRYPTED_NAMES_7Z)).toBe('encrypted');
  });
});

describe('damaged archives', () => {
  const archives: [string, Uint8Array][] = [
    ['ZIP', createCbz()],
    ['RAR4', createRar(comicFiles(), { format: 'rar4', isCompressed: true })],
    ['solid RAR4', createRar(comicFiles(), { format: 'rar4', isSolid: true })],
    ['RAR5', createRar(comicFiles(), { format: 'rar5', isCompressed: true })],
    ['solid RAR5', createRar(comicFiles(), { format: 'rar5', isSolid: true })],
    ['7z', SOLID_7Z.bytes],
  ];

  it.each(archives)('never shows a cut-off %s archive as complete', async (_, archive) => {
    // Without the last bytes, which are the end marker of a RAR archive.
    for (let length = 0; length < archive.length - 8; length += 37) {
      expect(await errorCodeOf(archive.slice(0, length)), `${length} bytes`).toBe('damaged');
    }
  });

  it.each(archives)('always answers for %s with flipped bits', async (_, archive) => {
    for (let position = 0; position < archive.length; position += 13) {
      const damaged = archive.slice();
      damaged[position] = (damaged[position] ?? 0) ^ 0x55;
      // Either works or fails with a proper error. Anything else makes the test fail.
      if ((await errorCodeOf(damaged)) === 'none') {
        await extract(PAGE_PATHS[0] ?? '').catch((error: unknown) => {
          expect(error).toBeInstanceOf(ArchiveError);
        });
      }
    }
  });

  it('refuses files that are no archives', async () => {
    expect(await errorCodeOf(comicPage(1))).toBe('damaged');
    expect(await errorCodeOf(new Uint8Array())).toBe('damaged');
  });
});

describe('when the WASM files cannot be used', () => {
  const rar = createRar(comicFiles(), { format: 'rar5' });

  it('fails instead of waiting forever, and works again later', async () => {
    vi.resetModules();
    const { ArchiveHost: FreshHost } = await import('../../src/workers/archive/archive-host');
    const offline = (): Promise<ArrayBuffer> => Promise.reject(new Error('offline'));
    const loads = vi.fn(offline);
    const open7z = (instance: ArchiveHost) =>
      instance.handle({ type: 'openArchive', archiveId: 'a', bytes: SOLID_7Z.bytes });

    const fresh = new FreshHost({ libarchive: loads, unrar: offline });
    await expect(open7z(fresh)).rejects.toThrow('offline');
    loads.mockImplementation(wasmFromDisk.libarchive);
    await expect(open7z(fresh)).resolves.toMatchObject({ archiveType: '7z' });
  });

  it('fails if there is no memory for libarchive', async () => {
    vi.spyOn(WebAssembly, 'instantiate').mockRejectedValue(new RangeError('Out of memory'));
    await expect(open(SOLID_7Z.bytes)).rejects.toThrow('Out of memory');
  });

  it('uses UnRAR if only libarchive fails', async () => {
    const instantiate = WebAssembly.instantiate.bind(WebAssembly);
    vi.spyOn(WebAssembly, 'instantiate')
      .mockRejectedValueOnce(new RangeError('Out of memory'))
      .mockImplementation(instantiate);
    expect(pathsOf(await open(rar))).toEqual(PAGE_PATHS);
    expect(unrar).toHaveBeenCalledTimes(1);
  });
});

describe('open archives', () => {
  it('are independent of each other', async () => {
    await open(createCbz(), 'zip');
    await open(createRar(comicFiles(), { format: 'rar5' }), 'rar');
    await open(SOLID_7Z.bytes, '7z');
    await close('rar');

    await expect(extract('cover.png', 'rar')).rejects.toThrow('not open');
    expect((await extract('cover.png', 'zip')).bytes).toEqual(comicPage(1));
    expect((await extract('cover.png', '7z')).bytes.length).toBeGreaterThan(0);
  });

  it('give away copies, so the same page can be read again', async () => {
    for (const archive of [
      createCbz(),
      createRar(comicFiles(), { format: 'rar4', isSolid: true }),
    ]) {
      await open(archive);
      const first = await extract('cover.png');
      structuredClone(first.bytes, { transfer: [first.bytes.buffer] });

      expect((await extract('cover.png')).bytes).toEqual(comicPage(1));
    }
  });

  it('report unknown pages', async () => {
    await open(createCbz());

    await expect(extract('ch01/fake.jpg')).rejects.toThrow('not a page');
  });
});
