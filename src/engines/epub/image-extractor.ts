import type { FoliateBook } from 'foliate-js/view.js';
import { describeImageFile, type ImageFile } from '@/core/image-file';

/** Elements that show an image file. The second one only exists inside of SVG. */
const IMAGES = 'img, image';
const XLINK = 'http://www.w3.org/1999/xlink';

/**
 * Smaller images belong to the text: rare characters that Japanese books draw as an image,
 * ornaments between scenes, icons.
 */
const MIN_ILLUSTRATION_PX = 48;

/** The illustration that was touched, if it was one and its file is in the book. */
export function illustrationAt(target: EventTarget | null): Element | null {
  const image = (target as Partial<Element> | null)?.closest?.(IMAGES);
  if (!image) return null;
  const { width, height } = image.getBoundingClientRect();
  if (Math.min(width, height) < MIN_ILLUSTRATION_PX) return null;
  // Everything that comes from the book was given such an address while the chapter was unpacked.
  return /^(blob|data):/.test(readReference(image) ?? '') ? image : null;
}

/**
 * Reads the file behind an image on the page, exactly as it is stored in the book. Rejects if it
 * is missing or not an image that can be shown.
 */
export async function extractImage(
  book: FoliateBook,
  chapterIndex: number,
  image: Element,
): Promise<ImageFile> {
  const path = await findPath(book, chapterIndex, image);
  const blob =
    path === null
      ? // The address leads to the original bytes, too. Only the name is lost.
        await (await fetch(readReference(image) ?? '')).blob()
      : await book.loadBlob?.(path);
  if (!blob) throw new Error(`The book does not contain "${path ?? ''}"`);

  const bytes = new Uint8Array(await blob.arrayBuffer());
  const description = describeImageFile(bytes, path ?? '');
  if (!description) throw new Error(`"${path ?? ''}" is not an image`);
  return { bytes, ...description, ...(await measure(bytes, description.mimeType)) };
}

/**
 * The place of the file in the archive. The chapter on the page does not know it any more, because
 * foliate-js replaced all addresses with object URLs. But the same image is at the same position in
 * the original chapter. Null if the file has no place of its own, such as in MOBI and FB2 books.
 */
async function findPath(
  book: FoliateBook,
  chapterIndex: number,
  image: Element,
): Promise<string | null> {
  const section = book.sections[chapterIndex];
  if (!book.loadBlob || !section?.createDocument || !section.resolveHref) return null;
  const position = findImages(image.ownerDocument).indexOf(image);
  const original = findImages(await section.createDocument())[position];
  const reference = original && readReference(original);
  if (!reference) throw new Error('The image is not in the original chapter');
  // The same function that foliate-js uses for showing the image.
  return reference.startsWith('data:') ? null : section.resolveHref(reference);
}

const findImages = (doc: Document) => [...doc.querySelectorAll(IMAGES)];

const readReference = (image: Element) =>
  image.getAttribute('src') ?? image.getAttribute('href') ?? image.getAttributeNS(XLINK, 'href');

/** Asks the browser for the size, without drawing the image. This also tells if it can be shown. */
async function measure(
  bytes: Uint8Array,
  mimeType: string,
): Promise<{ width: number; height: number }> {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mimeType }));
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('The image is damaged or of an unknown kind'));
      image.src = url;
    });
    return { width: image.naturalWidth, height: image.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}
