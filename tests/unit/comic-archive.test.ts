import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ArchiveClient, type ArchiveWorker } from '@/engines/comic/archive-client';
import { ArchiveError, ComicArchive } from '@/engines/comic/comic-archive';
import { readComicMetadata } from '@/engines/comic/comic-metadata';
import type { ArchiveRequest, ArchiveResponse } from '@/workers/archive-messages';
import { sha256Of } from '../fixtures/images';
import { createRar } from '../fixtures/rar';
import { ENCRYPTED_7Z, SOLID_7Z } from '../fixtures/seven-zip';
import {
  comicFiles,
  comicFilesWithInfo,
  comicPage,
  createCbz,
  createComicInfo,
  LANTERN_INFO,
  PAGE_PATHS,
} from '../fixtures/synthetic-comic';
import { createZip } from '../fixtures/zip';
import { InThreadArchiveWorker } from '../helpers/in-thread-archive-worker';

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  InThreadArchiveWorker.reset();
  vi.stubGlobal('Worker', InThreadArchiveWorker);
});

const workers = () => InThreadArchiveWorker.instances;
const errorCode = (promise: Promise<unknown>) =>
  promise.then(
    () => 'none',
    (error: unknown) => (error instanceof ArchiveError ? error.code : String(error)),
  );

describe('ComicArchive', () => {
  it.each([
    ['zip', createCbz()],
    ['rar4', createRar(comicFilesWithInfo(), { format: 'rar4', isCompressed: true })],
    ['rar5', createRar(comicFilesWithInfo(), { format: 'rar5', isSolid: true })],
  ])('reads %s, chosen by content alone', async (archiveType, bytes) => {
    const archive = await ComicArchive.open(bytes);

    const { pages, comicInfo, ...rest } = archive.getManifest();
    expect(rest).toEqual({ archiveType });
    expect(pages.map(({ path }) => path)).toEqual(PAGE_PATHS);
    expect(comicInfo?.series).toBe('Lantern & Tide');
    for (const [index, { data }] of comicFiles().entries()) {
      const page = await archive.extractRawPage(index);
      expect(sha256Of(page.bytes)).toBe(sha256Of(data));
    }
    expect(await archive.extractRawPage(2)).toMatchObject({
      filename: 'page10.png',
      mimeType: 'image/png',
    });
    await expect(archive.extractRawPage(4)).rejects.toThrow(RangeError);
    await archive.close();
  });

  it.each([
    ['the first page', undefined, 1],
    ['the marked page', 2, 3],
    ['the first page if the mark is wrong', 99, 1],
  ])('takes %s as cover', async (_, frontCover, page) => {
    const info = frontCover === undefined ? LANTERN_INFO : { ...LANTERN_INFO, frontCover };
    const archive = await ComicArchive.open(createCbz(info));
    expect((await archive.extractCover()).bytes).toEqual(comicPage(page));
    await archive.close();
  });

  it('corrects the extension of exported pages', async () => {
    const archive = await ComicArchive.open(createZip([{ name: 'a/1.jpg', data: comicPage(1) }]));
    expect((await archive.extractRawPage(0)).filename).toBe('1.png');
    await archive.close();
  });

  it('keeps the bytes of the caller, unless they may be transferred', async () => {
    const bytes = createCbz();
    const size = bytes.length;
    await (await ComicArchive.open(bytes)).close();
    expect(bytes.length).toBe(size);

    await (await ComicArchive.open(bytes, { transfer: true })).close();
    expect(bytes.length).toBe(0);
  });

  it('does not touch the rest of a larger buffer', async () => {
    const bytes = createCbz();
    const buffer = new Uint8Array(bytes.length + 10);
    buffer.set(bytes, 10);
    const archive = await ComicArchive.open(buffer.subarray(10), { transfer: true });
    expect(archive.getManifest().pages).toHaveLength(4);
    expect(buffer.length).toBe(bytes.length + 10);
    expect(workers()[0]?.requests[0]).toMatchObject({ bytes: { length: bytes.length } });
    await archive.close();
  });

  it('explains what is wrong with an archive', async () => {
    expect(await errorCode(ComicArchive.open(ENCRYPTED_7Z))).toBe('encrypted');
    expect(await errorCode(ComicArchive.open(createZip([])))).toBe('no-pages');
    expect(await errorCode(ComicArchive.open(createCbz().slice(0, 500)))).toBe('damaged');
    expect(await errorCode(ComicArchive.open(new Uint8Array()))).toBe('damaged');
  });
});

describe('the worker', () => {
  it('runs only while an archive is open', async () => {
    const first = await ComicArchive.open(createCbz());
    const second = await ComicArchive.open(SOLID_7Z.bytes);
    expect(workers()).toHaveLength(1);

    await first.close();
    await first.close();
    expect(workers()[0]?.isTerminated).toBe(false);
    expect((await second.extractRawPage(0)).bytes.length).toBeGreaterThan(0);
    await expect(first.extractRawPage(0)).rejects.toThrow('closed');

    await second.close();
    expect(workers()[0]?.isTerminated).toBe(true);
    await (await ComicArchive.open(createCbz())).close();
    expect(workers()).toHaveLength(2);
  });

  it('ends after an archive that cannot be opened', async () => {
    await errorCode(ComicArchive.open(ENCRYPTED_7Z));
    expect(workers()[0]?.isTerminated).toBe(true);
  });

  it('may answer in any order', async () => {
    const { client, worker } = scriptedClient();
    const opening = Promise.all([
      client.open('a', new Uint8Array(1), { transfer: false }),
      client.open('b', new Uint8Array(1), { transfer: false }),
    ]);
    const [a, b] = worker().requests;
    worker().answer({ id: b?.id ?? 0, ok: true, value: 'second' });
    worker().answer({ id: 999, ok: true, value: 'unknown' });
    worker().answer({ id: a?.id ?? 0, ok: true, value: 'first' });
    expect(await opening).toEqual(['first', 'second']);
  });

  it.each(['error', 'messageerror'])('is replaced after an "%s" event', async (type) => {
    const { client, worker, count } = scriptedClient();
    const results = Promise.all(
      ['a', 'b'].map((id) => errorCode(client.open(id, new Uint8Array(1), { transfer: false }))),
    );
    const crashed = worker();
    crashed.emit(type);
    // Everything that waits for an answer is told, instead of waiting forever.
    expect(await results).toEqual([expect.stringContaining('Error'), expect.any(String)]);
    expect(crashed.terminate).toHaveBeenCalled();

    const opening = client.open('c', new Uint8Array(1), { transfer: false });
    expect(count()).toBe(2);
    // The old one has nothing to say any more.
    crashed.emit(type);
    worker().answer({ id: worker().requests[0]?.id ?? 0, ok: true, value: 'fine' });
    expect(await opening).toBe('fine');
  });

  it('reports archives that cannot be copied', async () => {
    const { client, worker } = scriptedClient();
    const opening = client.open('a', new Uint8Array(1), { transfer: false });
    worker().answer({ id: worker().requests[0]?.id ?? 0, ok: true, value: 'fine' });
    await opening;
    worker().postMessage = () => {
      throw new DOMException('Out of memory', 'DataCloneError');
    };
    expect(await errorCode(client.open('b', new Uint8Array(1), { transfer: false }))).toBe(
      'too-large',
    );
  });
});

class ScriptedWorker implements ArchiveWorker {
  readonly requests: ArchiveRequest[] = [];
  readonly terminate = vi.fn();
  private readonly events = new EventTarget();
  postMessage = (request: unknown) => void this.requests.push(request as ArchiveRequest);
  addEventListener = (type: string, listener: unknown) =>
    this.events.addEventListener(type, listener as EventListener);
  answer = (data: ArchiveResponse) =>
    void this.events.dispatchEvent(new MessageEvent('message', { data }));
  emit = (type: string) => void this.events.dispatchEvent(new Event(type));
}

/** A client whose workers only answer when the test tells them to. */
function scriptedClient() {
  const created: ScriptedWorker[] = [];
  const client = new ArchiveClient(() => {
    const worker = new ScriptedWorker();
    created.push(worker);
    return worker;
  });
  const worker = () => {
    const latest = created.at(-1);
    if (!latest) throw new Error('No worker was started');
    return latest;
  };
  return { client, worker, count: () => created.length };
}

describe('readComicMetadata', () => {
  it('prefers ComicInfo.xml', async () => {
    const metadata = await readComicMetadata(createCbz(), 'x.cbz');
    expect(metadata).toEqual({
      title: 'The Paper Lantern',
      author: 'Mio Kanda, Ren Abe',
      language: 'ja',
      pageCount: 4,
      cover: { bytes: comicPage(1), filename: 'cover.png', mimeType: 'image/png' },
      // Decides about the series of the comic.
      comicInfo: expect.objectContaining({ series: 'Lantern & Tide', seriesIndex: 2 }) as unknown,
    });
    expect(workers()[0]?.isTerminated).toBe(true);
  });

  it('falls back to the file name', async () => {
    const expected = { title: 'Night Train Vol. 2', author: '', language: 'unknown' };
    expect(await readComicMetadata(createCbz(null), 'Night_Train Vol. 2.cbz')).toMatchObject(
      expected,
    );
    const broken = createZip([
      { name: 'ComicInfo.xml', data: 'not XML' },
      { name: '1.png', data: comicPage(1) },
    ]);
    expect(await readComicMetadata(broken, 'Night_Train Vol. 2.cbz')).toMatchObject(expected);
  });

  it('reads ComicInfo.xml in other encodings and folders, the outermost one first', async () => {
    const utf16 = Buffer.from(`\ufeff${createComicInfo({ Title: '夜汽車' })}`, 'utf16le');
    const bytes = createZip([
      { name: 'x/ch1/COMICINFO.XML', data: createComicInfo({ Title: 'Only a chapter' }) },
      { name: 'x/comicinfo.xml', data: utf16 },
      { name: 'x/ch1/1.png', data: comicPage(1) },
    ]);
    expect((await readComicMetadata(bytes, 'x.cbz')).title).toBe('夜汽車');
  });

  it('accepts a comic whose cover is damaged', async () => {
    // Two blocks of data in the format of Deflate, and then a kind of block that does not exist.
    // The start is intact, which is enough to recognize an image.
    const block = (data: Uint8Array) => {
      const header = Buffer.alloc(5);
      header.writeUInt16LE(data.length, 1);
      header.writeUInt16LE(data.length ^ 0xffff, 3);
      return Buffer.concat([header, data]);
    };
    const packed = Buffer.concat([block(comicPage(1)), block(Buffer.alloc(3000)), Buffer.of(0xff)]);
    const bytes = Buffer.from(createZip([{ name: '1.png', data: packed, stored: true }]));
    const deflate = 8;
    bytes.writeUInt16LE(deflate, 8);
    bytes.writeUInt16LE(deflate, bytes.indexOf('PK\x01\x02', 0, 'latin1') + 10);
    expect(await readComicMetadata(bytes, 'x.cbz')).toMatchObject({ pageCount: 1, cover: null });
  });
});
