import type { FoliateBook } from 'foliate-js/view.js';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseBook } from '@/engines/epub/book-metadata';
import { extractImage, illustrationAt } from '@/engines/epub/image-extractor';
import { PHOTO, PLATE, sha256Of } from '../fixtures/images';
import { createSyntheticEpub, ILLUSTRATED_BOOK } from '../fixtures/synthetic-epub';
import { installDomParsing } from '../helpers/dom-parsing';

beforeAll(installDomParsing);

/** Node cannot decode images. The browser tests check the real size. */
beforeEach(() => {
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 12;
      naturalHeight = 34;
      onload?: () => void;
      set src(_: string) {
        queueMicrotask(() => this.onload?.());
      }
    },
  );
});

/** Opens a book whose first chapter contains `markup`, and returns all images of that chapter. */
async function openWith(markup: string, images = ILLUSTRATED_BOOK.images) {
  const { bytes } = createSyntheticEpub({ images, firstChapterExtra: markup, chapters: 2 });
  const book = await parseBook(bytes, 'book.epub');
  const chapter = await book.sections[0]?.createDocument?.();
  if (!chapter) throw new Error('The chapter is missing');
  const shown = [...chapter.querySelectorAll('img, image')];
  // On the page, no image knows its original address any more.
  for (const image of shown) {
    for (const name of ['src', 'href', 'xlink:href']) {
      const isFromBook = image.hasAttribute(name) && !image.getAttribute(name)?.startsWith('data:');
      if (isFromBook) image.setAttribute(name, 'blob:http://127.0.0.1/id');
    }
  }
  return { book, shown };
}

async function extractOnly(markup: string, images?: Record<string, Uint8Array>) {
  const { book, shown } = await openWith(markup, images);
  const [image] = shown;
  if (!image) throw new Error('There is no image');
  return extractImage(book, 0, image);
}

const svg = (attributes: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image ${attributes}/></svg>`;

describe('extractImage', () => {
  it('returns exactly the bytes that the book contains', async () => {
    const image = await extractOnly(ILLUSTRATED_BOOK.firstChapterExtra);
    expect(sha256Of(image.bytes)).toBe(PLATE.sha256);
    expect(image).toMatchObject({
      filename: PLATE.name,
      mimeType: 'image/png',
      width: 12,
      height: 34,
    });
    expect(image.bytes.length).toBe(PLATE.bytes.length);
  });

  it.each([
    ['a relative path with detours', '<img src="./../text/../images/photo%2002.jpg"/>'],
    ['a path from the root', '<img src="/OEBPS/images/photo%2002.jpg"/>'],
    ['a space that is not encoded', '<img src="../images/photo 02.jpg"/>'],
    ['an SVG cover page', svg('xlink:href="../images/photo%2002.jpg"')],
    ['SVG without the old prefix', svg('href="../images/photo%2002.jpg"')],
  ])('finds the file behind %s', async (_, markup) => {
    const image = await extractOnly(markup);
    expect(sha256Of(image.bytes)).toBe(PHOTO.sha256);
    expect(image).toMatchObject({ filename: PHOTO.name, mimeType: 'image/jpeg' });
  });

  it('tells several images of a chapter apart', async () => {
    const plate = `<img src="../images/${PLATE.name}"/>`;
    const { book, shown } = await openWith(
      plate + svg('xlink:href="../images/photo%2002.jpg"') + plate,
    );
    const names = await Promise.all(
      shown.map(async (image) => (await extractImage(book, 0, image)).filename),
    );
    expect(names).toEqual([PLATE.name, PHOTO.name, PLATE.name]);
  });

  it('believes the content of a file rather than its name', async () => {
    const image = await extractOnly('<img src="../images/cover.png"/>', {
      'cover.png': PHOTO.bytes,
    });
    expect(image).toMatchObject({ filename: 'cover.jpg', mimeType: 'image/jpeg' });
    expect(sha256Of(image.bytes)).toBe(PHOTO.sha256);
  });

  it('reads images that are part of the chapter itself', async () => {
    // The network is off in unit tests, but this address needs none.
    vi.unstubAllGlobals();
    vi.stubGlobal(
      'Image',
      class {
        onload?: () => void;
        set src(_: string) {
          queueMicrotask(() => this.onload?.());
        }
      },
    );
    const encoded = Buffer.from(PHOTO.bytes).toString('base64');
    const image = await extractOnly(`<img src="data:image/jpeg;base64,${encoded}"/>`);
    expect(sha256Of(image.bytes)).toBe(PHOTO.sha256);
    expect(image.filename).toBe('image.jpg');
  });

  it('reads images of formats without paths through their address on the page', async () => {
    const { book, shown } = await openWith('<img src="../images/plate-01.png"/>');
    const [image] = shown;
    if (!image) throw new Error('There is no image');
    vi.stubGlobal('fetch', (url: string) => {
      expect(url).toBe('blob:http://127.0.0.1/id');
      return Promise.resolve(new Response(PLATE.bytes as Uint8Array<ArrayBuffer>));
    });
    const mobi: FoliateBook = { sections: book.sections };
    const extracted = await extractImage(mobi, 0, image);
    expect(sha256Of(extracted.bytes)).toBe(PLATE.sha256);
    expect(extracted.filename).toBe('image.png');
  });

  it('fails for files that are missing or no images', async () => {
    await expect(extractOnly('<img src="../images/lost.png"/>')).rejects.toThrow('lost.png');
    await expect(extractOnly('<img src="chapter-2.xhtml"/>')).rejects.toThrow('not an image');
  });
});

describe('illustrationAt', () => {
  const imageOf = async (markup: string, width: number, height: number) => {
    const { shown } = await openWith(markup);
    const [image] = shown;
    if (!image) throw new Error('There is no image');
    image.getBoundingClientRect = () => ({ width, height }) as DOMRect;
    return image;
  };
  const plate = `<img src="../images/${PLATE.name}"/>`;

  it('finds images in HTML and SVG', async () => {
    const image = await imageOf(plate, 300, 450);
    expect(illustrationAt(image)).toBe(image);
    const inSvg = await imageOf(svg('xlink:href="../images/photo%2002.jpg"'), 300, 450);
    expect(illustrationAt(inSvg)).toBe(inSvg);
  });

  it('treats small images as part of the text', async () => {
    expect(illustrationAt(await imageOf(plate, 20, 20))).toBeNull();
    expect(illustrationAt(await imageOf(plate, 300, 24))).toBeNull();
  });

  it('ignores everything that is not an image from the book', async () => {
    const image = await imageOf(plate, 300, 450);
    expect(illustrationAt(image.parentElement)).toBeNull();
    expect(illustrationAt(null)).toBeNull();
    image.setAttribute('src', 'https://example.com/tracker.png');
    expect(illustrationAt(image)).toBeNull();
  });
});
