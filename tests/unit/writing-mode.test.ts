import { beforeAll, describe, expect, it, vi } from 'vitest';
import { parseBook } from '@/engines/epub/book-metadata';
import { detectBookLayout } from '@/engines/epub/writing-mode';
import { createSyntheticEpub, VERTICAL_BOOK } from '../fixtures/synthetic-epub';
import { installDomParsing } from '../helpers/dom-parsing';

/* tests/e2e/epub-writing-mode.spec.ts compares the result with what browsers really show. */
beforeAll(installDomParsing);

const parse = (options: Parameters<typeof createSyntheticEpub>[0]) =>
  parseBook(
    createSyntheticEpub({ chapters: 3, paragraphsPerChapter: 2, ...options }).bytes,
    'b.epub',
  );

describe('detecting the layout of a book', () => {
  it('finds vertical text behind imports, whatever the package says', async () => {
    for (const direction of ['rtl', 'ltr', null] as const) {
      expect(await detectBookLayout(await parse({ ...VERTICAL_BOOK, direction }))).toBe(
        'vertical-rl',
      );
    }
  });

  it('copes with nonsense', async () => {
    const styles = { 'main.css': '}{ @import "x; body:unknown(( { writing-mode: vertical-rl }' };
    expect(await detectBookLayout(await parse({ direction: null, styles }))).toBe('ltr');
    const language = 'not a language';
    expect(await detectBookLayout(await parse({ ...VERTICAL_BOOK, language }))).toBe('vertical-rl');
    expect(await detectBookLayout(await parse({ direction: null, language }))).toBe('ltr');
  });

  it('falls back to the package if the main chapter cannot be read', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const book = await parse({ direction: 'rtl' });
    for (const section of book.sections) {
      section.createDocument = () => Promise.reject(new Error('damaged'));
    }
    expect(await detectBookLayout(book)).toBe('rtl');
  });

  it('judges by the longest chapter of the reading order', async () => {
    const book = await parse(VERTICAL_BOOK);
    const [cover, , notes] = book.sections;
    const vertical = book.sections[1];
    if (!cover || !vertical || !notes) throw new Error('Chapters are missing');
    const horizontal = () => Promise.resolve(new DOMParser().parseFromString('<p/>', 'text/html'));
    cover.createDocument = horizontal;
    Object.assign(notes, { createDocument: horizontal, size: 1e6, linear: 'no' });
    vertical.size = 1e5;
    expect(await detectBookLayout(book)).toBe('vertical-rl');
    notes.linear = 'yes';
    expect(await detectBookLayout(book)).toBe('rtl');
  });
});
