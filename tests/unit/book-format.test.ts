import { describe, expect, it } from 'vitest';
import { detectEbookFormat } from '@/core/book-format';
import { createSyntheticEpub } from '../fixtures/synthetic-epub';
import { createZip } from '../fixtures/zip';

const text = (content: string) => new TextEncoder().encode(content);
const zip = createZip([{ name: 'page1.png', data: 'x' }]);
const mobi = text('x'.repeat(60) + 'BOOKMOBI');

describe('detectEbookFormat', () => {
  const { bytes: epub } = createSyntheticEpub({ chapters: 1, paragraphsPerChapter: 1 });

  it.each([
    ['book.epub', epub, 'epub'],
    ['book', epub, 'epub'],
    // The content wins over a wrong extension.
    ['book.cbz', epub, 'epub'],
    ['no-marker.epub', zip, 'epub'],
    ['book.mobi', mobi, 'mobi'],
    ['book.AZW3', mobi, 'azw3'],
    ['book.fb2', text('<?xml version="1.0"?><FictionBook/>'), 'fb2'],
    ['manga.cbz', zip, 'comic'],
    ['manga.CBR', text('Rar!'), 'comic'],
    ['notes.txt', text('hello'), null],
    ['fake.epub', text('hello'), null],
    ['empty.epub', new Uint8Array(), null],
  ])('%s', (name, bytes, format) => {
    expect(detectEbookFormat(name, bytes)).toBe(format);
  });
});
