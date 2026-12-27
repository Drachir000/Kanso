import { describe, expect, it } from 'vitest';
import { describeComic, detectBookFormat, isComicFormat } from '@/core/book-format';
import { createSyntheticEpub } from '../fixtures/synthetic-epub';
import { createRar } from '../fixtures/rar';
import { SOLID_7Z } from '../fixtures/seven-zip';
import { comicFiles, createCbz } from '../fixtures/synthetic-comic';
import { createZip } from '../fixtures/zip';

const text = (content: string) => new TextEncoder().encode(content);
const cbz = createCbz();
const rar4 = createRar(comicFiles(), { format: 'rar4' });
const rar5 = createRar(comicFiles(), { format: 'rar5' });
const epubWithoutMarker = createZip([
  { name: 'cover.png', data: 'x' },
  { name: 'META-INF/container.xml', data: '<container/>' },
]);
const mobi = text('x'.repeat(60) + 'BOOKMOBI');

describe('detectBookFormat', () => {
  const { bytes: epub } = createSyntheticEpub({ chapters: 1, paragraphsPerChapter: 1 });

  it.each([
    ['book.epub', epub, 'epub'],
    ['book', epub, 'epub'],
    // The content wins over a wrong extension.
    ['book.cbz', epub, 'epub'],
    ['book.cbr', epubWithoutMarker, 'epub'],
    ['book.mobi', mobi, 'mobi'],
    ['book.AZW3', mobi, 'azw3'],
    ['book.fb2', text('<?xml version="1.0"?><FictionBook/>'), 'fb2'],
    ['book.fb2.zip', createZip([{ name: 'book.fb2', data: '<FictionBook/>' }]), 'fb2'],
    ['manga.cbz', cbz, 'cbz'],
    ['manga.cbr', rar4, 'cbr'],
    ['manga.cbr', rar5, 'cbr'],
    ['manga.cb7', SOLID_7Z.bytes, 'cb7'],
    // Many comics have the wrong extension, or none.
    ['manga.cbr', cbz, 'cbz'],
    ['manga.cbz', rar5, 'cbr'],
    ['manga.cbz', SOLID_7Z.bytes, 'cb7'],
    ['manga.epub', rar4, 'cbr'],
    ['manga.epub', cbz, 'cbz'],
    ['manga', cbz, 'cbz'],
    // Cut off, so there is no table of contents. The comic engine explains what is wrong.
    ['manga.cbz', cbz.subarray(0, 200), 'cbz'],
    ['fake.cbz', text('hello'), null],
    ['fake.cbr', text('Rar!'), null],
    ['notes.txt', text('hello'), null],
    ['fake.epub', text('hello'), null],
    ['empty.epub', new Uint8Array(), null],
  ])('%s', (name, bytes, format) => {
    expect(detectBookFormat(name, bytes)).toBe(format);
  });
});

it('keeps comics and ebooks apart', () => {
  expect((['cbz', 'cbr', 'cb7'] as const).every(isComicFormat)).toBe(true);
  expect((['epub', 'mobi', 'azw3', 'fb2'] as const).some(isComicFormat)).toBe(false);
});

describe('describeComic', () => {
  it('names the format and the number of pages', () => {
    expect(describeComic({ format: 'cbz', pageCount: 24 })).toBe('CBZ · 24 pages');
    expect(describeComic({ format: 'cb7', pageCount: 1 })).toBe('CB7 · 1 page');
    expect(describeComic({ format: 'cbr', pageCount: null })).toBe('CBR');
    expect(describeComic({ format: 'epub', pageCount: null })).toBeNull();
  });
});
