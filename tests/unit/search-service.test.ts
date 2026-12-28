import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import type { DatabaseAdapter } from '@/adapters/database/types';
import { MemoryDatabase } from '@/adapters/database/web-db';
import {
  createSeriesAndPin,
  deleteGlossaryEntry,
  insertGlossaryEntry,
  listGlossary,
  pinToGlossary,
  updateGlossaryEntry,
} from '@/services/glossary-service';
import { bookIndexer, reindexBook } from '@/services/index-service';
import { deleteBook, getBookById } from '@/services/library-service';
import {
  findFirstMention,
  MAX_COUNTED_MENTIONS,
  MAX_HITS,
  searchInBook,
  type Excerpt,
  type FirstMention,
} from '@/services/search-service';
import { createSyntheticEpub, JURA_SPOILERS } from '../fixtures/synthetic-epub';
import { countRows, insertBook } from '../helpers/fixtures';
import { InThreadIndexerWorker } from '../helpers/in-thread-indexer-worker';
import { NodeFileDatabase } from '../helpers/node-file-database';
import { addEpub, addJuraSeries, addSeries, checkIndex, whenIdle } from '../helpers/search-library';
import { createTestAdapters, type TestAdapters } from '../helpers/test-adapters';

const current = vi.hoisted((): { adapters: unknown } => ({ adapters: undefined }));
vi.mock('@/adapters', () => ({ getAdapters: () => current.adapters }));

const join3 = ({ before, match, after }: Excerpt) => before + match + after;

/** The app uses SQLite WASM on the web. Node.js has a different build of a different version. */
describe.each(['SQLite WASM', 'Node.js SQLite'])('with %s', (build) => {
  let folder: string;
  let db: DatabaseAdapter;
  let adapters: TestAdapters;

  beforeEach(async () => {
    folder = mkdtempSync(join(tmpdir(), 'kanso-search-'));
    db =
      build === 'SQLite WASM' ? new MemoryDatabase() : new NodeFileDatabase(join(folder, 'k.db'));
    await db.init();
    await runMigrations(db);
    adapters = createTestAdapters(db);
    current.adapters = adapters;
    InThreadIndexerWorker.reset();
    vi.stubGlobal('Worker', InThreadIndexerWorker);
  });

  afterEach(async () => {
    await whenIdle(bookIndexer);
    await db.close();
    rmSync(folder, { recursive: true });
  });

  async function indexAll(): Promise<void> {
    bookIndexer.start();
    await whenIdle(bookIndexer);
  }

  /** Where a text starts in the second volume. */
  async function placeOf(chapterIndex: number, text: string, bookId = 'vol2') {
    const rows = await db.query<{ char_offset: number; text_content: string }>(
      'SELECT char_offset, text_content FROM book_chunks WHERE book_id = ? AND chapter_index = ?',
      [bookId, chapterIndex],
    );
    const row = rows.find(({ text_content }) => text_content.includes(text));
    if (!row) throw new Error(`"${text}" was not found`);
    return { chapterIndex, charOffset: row.char_offset + row.text_content.indexOf(text) };
  }

  describe('searching a book', () => {
    beforeEach(async () => {
      await addJuraSeries(adapters);
      await indexAll();
    });

    it('finds every place in reading order, in any case', async () => {
      const { state, hits, isCapped } = await searchInBook('vol2', ' veldora ');
      expect({ state, isCapped }).toEqual({ state: 'ready', isCapped: false });
      expect(hits.map(({ chapterIndex, chapterTitle }) => [chapterIndex, chapterTitle])).toEqual([
        [0, 'Chapter 1'],
        [1, 'Chapter 2'],
        [1, 'Chapter 2'],
        [1, 'Chapter 2'],
        [3, 'Chapter 4'],
      ]);
      expect(hits[0]?.excerpt).toEqual({
        before: 'Spring came. ',
        match: 'Veldora',
        after: ' had learned to play chess. He lost every game.',
      });
      expect(hits[1]).toMatchObject(await placeOf(1, 'Veldora?'));
      expect(hits[1]?.locationCfi).toBe('epubcfi(/6/4!/4/6/1:0)');
    });

    it('finds Japanese below its readings, no matter how short', async () => {
      for (const term of ['転生したら', '転生した', '転生']) {
        const { hits } = await searchInBook('vol1', term);
        expect(hits.map(({ excerpt }) => join3(excerpt))).toEqual([
          'その村では、転生したら竜に会うと言われていた。誰も信じなかった。',
        ]);
        expect(hits[0]?.excerpt.match).toBe(term);
      }
      expect((await searchInBook('vol1', 'てんせい')).hits).toEqual([]);
    });

    it('finds parts of words', async () => {
      const matches = async (term: string) =>
        (await searchInBook('vol1', term)).hits.map(({ excerpt }) => excerpt.match);
      expect(new Set(await matches('al'))).toEqual(new Set(['Al', 'al']));
      expect(await matches('eldor')).toEqual(['eldor', 'eldor']);
    });

    it('takes every character literally', async () => {
      for (const term of [
        '"',
        '"Veldora"',
        'Veldora*',
        'Vel%',
        'Veldora OR smith',
        '%',
        '_',
        "'",
      ]) {
        expect((await searchInBook('vol2', term)).hits).toEqual([]);
      }
      expect((await searchInBook('vol2', '')).hits).toEqual([]);
    });

    it('stops at a reasonable number', async () => {
      const { hits, isCapped } = await searchInBook('vol1', 'e');
      expect(hits).toHaveLength(MAX_HITS);
      expect(isCapped).toBe(true);
    });

    it('says why a book cannot be searched', async () => {
      await addEpub(adapters, 'old', new Uint8Array(1), { format: 'mobi' });
      await addEpub(adapters, 'new', createSyntheticEpub().bytes);
      expect(await searchInBook('old', 'lamp')).toEqual({
        state: 'unsupported',
        hits: [],
        isCapped: false,
      });
      expect((await searchInBook('new', 'lamp')).state).toBe('pending');
      expect((await searchInBook('missing', 'lamp')).state).toBe('unsupported');

      vi.spyOn(console, 'error').mockReturnValue();
      await addEpub(adapters, 'broken', new Uint8Array(40));
      await indexAll();
      expect((await searchInBook('broken', 'lamp')).state).toBe('failed');
      expect((await searchInBook('new', 'lamp')).state).toBe('ready');
    });
  });

  describe('the first mention in a series', () => {
    beforeEach(async () => {
      await addJuraSeries(adapters);
      await indexAll();
    });

    const placesOf = ({ firstFive }: FirstMention) =>
      firstFive.map(({ bookId, chapterIndex }) => `${bookId} ${chapterIndex}`);

    /** Everything in a result that the reader might see. */
    const expectNoSpoilers = (result: FirstMention) => {
      const shown = JSON.stringify(result);
      for (const spoiler of Object.values(JURA_SPOILERS)) expect(shown).not.toContain(spoiler);
      expect(shown).not.toContain('vol3');
    };

    it('is in the first volume, with the sentences around it', async () => {
      const cursor = await placeOf(1, 'Veldora?');
      const result = await findFirstMention({ bookId: 'vol2', term: 'Veldora', cursor });
      expect(result).toMatchObject({
        earliest: {
          bookId: 'vol1',
          bookTitle: 'Chronicles of Jura Vol. 1',
          seriesIndex: 1,
          chapterIndex: 0,
          chapterTitle: 'Chapter 1',
          isHere: false,
          excerpt: {
            before: 'The cave was dark. Deep below it, the storm dragon ',
            match: 'Veldora',
            after: ' had been asleep for three hundred years. Nobody remembered why.',
          },
        },
        totalEarlierCount: 3,
        isCapped: false,
        searchedBookCount: 2,
        pendingIndexCount: 0,
        unsearchableBookCount: 0,
      });
      expect(placesOf(result)).toEqual(['vol1 0', 'vol1 2', 'vol2 0', 'vol2 1']);
      expect(result.firstFive.map(({ isHere }) => isHere)).toEqual([false, false, false, true]);
      expectNoSpoilers(result);
    });

    it.each([
      ['the start of the book', 0, 0, ['vol1 0', 'vol1 2']],
      ['the end of the first chapter', 0, 1e6, ['vol1 0', 'vol1 2', 'vol2 0']],
      ['the start of the second chapter', 1, 0, ['vol1 0', 'vol1 2', 'vol2 0']],
      ['the third chapter', 2, 0, ['vol1 0', 'vol1 2', 'vol2 0', 'vol2 1', 'vol2 1']],
    ])('counts only what comes before %s', async (_name, chapterIndex, charOffset, expected) => {
      const result = await findFirstMention({
        bookId: 'vol2',
        term: 'veldora',
        cursor: { chapterIndex, charOffset },
      });
      expect(placesOf(result)).toEqual(expected);
      expect(JSON.stringify(result)).not.toContain(JURA_SPOILERS.laterInVolume);
      expect(JSON.stringify(result)).not.toContain('vol3');
    });

    it('stops within a paragraph, and hides the rest of it', async () => {
      const { chapterIndex, charOffset } = await placeOf(1, 'Veldora?');
      const search = (cursor: number) =>
        findFirstMention({
          bookId: 'vol2',
          term: 'Veldora',
          cursor: { chapterIndex, charOffset: cursor },
        });

      // One character before the word: it does not exist yet.
      expect(placesOf(await search(charOffset - 1))).toEqual(['vol1 0', 'vol1 2', 'vol2 0']);
      const here = await search(charOffset);
      expect(here.firstFive[3]?.excerpt).toEqual({
        before: '“Where is ',
        match: 'Veldora',
        after: '?” asked the smith.',
      });
      expectNoSpoilers(here);
      expectNoSpoilers(await search(charOffset + 20));
    });

    it('hides what follows even if the first mention is right here', async () => {
      await addEpub(
        adapters,
        'alone',
        createSyntheticEpub({
          chapterTexts: [['One. Two.', 'Then Veldora came. He dies soon.', 'He is dead.']],
        }).bytes,
      );
      await indexAll();
      const cursor = await placeOf(0, 'Veldora', 'alone');
      const { earliest, totalEarlierCount } = await findFirstMention({
        bookId: 'alone',
        term: 'Veldora',
        cursor,
      });
      expect(earliest).toMatchObject({ isHere: true, bookId: 'alone' });
      expect(earliest && join3(earliest.excerpt)).toBe('One. Two.\nThen Veldora came.');
      expect(totalEarlierCount).toBe(0);
    });

    it('finds short names, but not the words that contain them', async () => {
      const cursor = { chapterIndex: 3, charOffset: 0 };
      const al = await findFirstMention({ bookId: 'vol2', term: 'Al', cursor });
      expect(placesOf(al)).toEqual(['vol1 1', 'vol1 2']);
      expect(al.earliest && join3(al.earliest.excerpt)).toMatch(
        /^Chapter 2\nA young smith called Al/,
      );

      const japanese = await findFirstMention({ bookId: 'vol2', term: '転生', cursor });
      expect(placesOf(japanese)).toEqual(['vol1 0', 'vol2 2']);
      expect(japanese.earliest?.excerpt.match).toBe('転生');
    });

    it('protects short names from spoilers in the same way', async () => {
      const cursor = { chapterIndex: 1, charOffset: 1e6 };
      const result = await findFirstMention({ bookId: 'vol2', term: '転生', cursor });
      expect(placesOf(result)).toEqual(['vol1 0']);
      const first = await findFirstMention({
        bookId: 'vol1',
        term: 'Al',
        cursor: { chapterIndex: 0, charOffset: 1e6 },
      });
      expect(first).toMatchObject({ earliest: null, firstFive: [], totalEarlierCount: 0 });
    });

    it('ignores volumes whose number is unknown', async () => {
      const search = async (bookId: string) =>
        placesOf(
          await findFirstMention({
            bookId,
            term: 'Veldora',
            cursor: { chapterIndex: 1, charOffset: 0 },
          }),
        );
      await db.execute("UPDATE books SET series_index = NULL WHERE id = 'vol1'");
      expect(await search('vol2')).toEqual(['vol2 0']);
      await db.execute("UPDATE books SET series_index = 1 WHERE id = 'vol1'");
      await db.execute("UPDATE books SET series_index = NULL WHERE id = 'vol2'");
      expect(await search('vol2')).toEqual(['vol2 0']);
      await db.execute("UPDATE books SET series_index = 1 WHERE id = 'vol2'");
      expect(await search('vol2')).toEqual(['vol2 0']);
    });

    it('stays in the book if it belongs to no series', async () => {
      await db.execute('UPDATE books SET series_id = NULL');
      const cursor = { chapterIndex: 1, charOffset: 0 };
      const result = await findFirstMention({ bookId: 'vol2', term: 'Veldora', cursor });
      expect(placesOf(result)).toEqual(['vol2 0']);
      expect(result.searchedBookCount).toBe(1);
    });

    it('does not give up while other words are in the way', async () => {
      const others = Array.from({ length: 1200 }, (_, index) => `The deveiled number ${index}.`);
      await addEpub(
        adapters,
        'long',
        createSyntheticEpub({ chapterTexts: [[...others, 'Here is Veil.'], ['Veil again.']] })
          .bytes,
      );
      await indexAll();
      const { earliest, totalEarlierCount } = await findFirstMention({
        bookId: 'long',
        term: 'Veil',
        cursor: { chapterIndex: 1, charOffset: 1e6 },
      });
      expect(earliest?.excerpt.match).toBe('Veil');
      expect(totalEarlierCount).toBe(2);
    });

    it('stops counting at a reasonable number', async () => {
      const text = 'Veil and Veil. '.repeat(20);
      await addEpub(
        adapters,
        'long',
        createSyntheticEpub({ chapterTexts: [Array.from({ length: 60 }, () => text)] }).bytes,
      );
      await indexAll();
      const result = await findFirstMention({
        bookId: 'long',
        term: 'Veil',
        cursor: { chapterIndex: 5, charOffset: 0 },
      });
      expect(result).toMatchObject({ isCapped: true, totalEarlierCount: MAX_COUNTED_MENTIONS });
      expect(result.firstFive).toHaveLength(5);
    });

    it('finds nothing for an empty term or a missing book', async () => {
      const cursor = { chapterIndex: 3, charOffset: 0 };
      const nothing = { earliest: null, firstFive: [], totalEarlierCount: 0 };
      expect(await findFirstMention({ bookId: 'vol2', term: ' ', cursor })).toMatchObject(nothing);
      expect(await findFirstMention({ bookId: 'x', term: 'Al', cursor })).toMatchObject(nothing);
    });
  });

  it('indexes earlier volumes first if somebody asks for them', async () => {
    await addJuraSeries(adapters);
    await db.execute("UPDATE books SET added_at = 99 WHERE id = 'vol3'");
    await addEpub(adapters, 'comic', new Uint8Array(1), {
      seriesId: 'jura',
      seriesIndex: 0,
      format: 'mobi',
    });
    const search = () =>
      findFirstMention({
        bookId: 'vol2',
        term: 'Veldora',
        cursor: { chapterIndex: 0, charOffset: 1e6 },
      });
    const titles: string[] = [];
    const stop = bookIndexer.onChange((status) => {
      if (status.state === 'indexing' && titles.at(-1) !== status.bookId)
        titles.push(status.bookId);
    });
    expect(await search()).toMatchObject({
      earliest: null,
      pendingIndexCount: 2,
      searchedBookCount: 0,
      unsearchableBookCount: 1,
    });
    await whenIdle(bookIndexer);
    stop();
    expect(titles).toEqual(['vol2', 'vol1', 'vol3']);
    expect(await search()).toMatchObject({
      earliest: { bookId: 'vol1', chapterIndex: 0 },
      pendingIndexCount: 0,
      searchedBookCount: 2,
      unsearchableBookCount: 1,
    });
  });

  describe('deleting a book', () => {
    const search = (term: string, bookId = 'vol2') =>
      findFirstMention({ bookId, term, cursor: { chapterIndex: 2, charOffset: 0 } });

    it('removes its text from the search and leaves all others alone', async () => {
      await addJuraSeries(adapters);
      await indexAll();
      expect((await search('Veldora')).earliest?.bookId).toBe('vol1');

      await deleteBook('vol1');
      await checkIndex(db);
      expect(await getBookById('vol1')).toBeNull();
      const { earliest, totalEarlierCount } = await search('Veldora');
      expect(earliest).toMatchObject({ bookId: 'vol2', chapterIndex: 0 });
      expect(totalEarlierCount).toBe(4);
      expect((await searchInBook('vol2', '転生した')).hits).toHaveLength(1);
      expect((await searchInBook('vol3', 'Veldora')).hits).toHaveLength(1);

      await deleteBook('vol3');
      await deleteBook('vol2');
      await checkIndex(db);
      expect(await countRows(db, 'book_chunks')).toBe(0);
      expect(await db.query('SELECT rowid FROM book_text_fts_docsize')).toEqual([]);
    });

    it('works while its text is still being read', async () => {
      await addJuraSeries(adapters);
      const isReading = new Promise<void>((resolve) => {
        InThreadIndexerWorker.beforeAnswer = (request) => {
          if (request.type === 'readChapter' && request.chapterIndex === 2) resolve();
        };
      });
      bookIndexer.start({ first: ['vol1'] });
      await isReading;
      await deleteBook('vol1');
      await whenIdle(bookIndexer);
      await checkIndex(db);
      expect(InThreadIndexerWorker.instances[0]?.isTerminated).toBe(true);
      expect((await search('Veldora')).earliest?.bookId).toBe('vol2');
      expect(await db.query("SELECT id FROM book_chunks WHERE book_id = 'vol1'")).toEqual([]);
    });

    it('works if only a part of its text has made it into the index', async () => {
      await addJuraSeries(adapters);
      await indexAll();
      // The app was closed between two statements.
      await db.execute(
        `INSERT INTO book_chunks (book_id, chapter_index, paragraph_index, char_offset, text_content)
         VALUES ('vol1', 9, 0, 0, 'Veldora was never indexed')`,
      );
      await deleteBook('vol1');
      await checkIndex(db);
      expect((await search('Veldora')).earliest?.bookId).toBe('vol2');
    });

    it('would break the search if it forgot about the index', async () => {
      // Not a wish, but the reason for all of the above. SQLite may handle this one day.
      await addJuraSeries(adapters);
      await indexAll();
      await db.execute("DELETE FROM books WHERE id = 'vol1'");
      await expect(checkIndex(db)).rejects.toThrow();
    });

    it('does nothing if there is no such book', async () => {
      await insertBook(db, 'a');
      await deleteBook('b');
      expect(await countRows(db, 'books')).toBe(1);
      await deleteBook('a');
    });
  });

  it('can read the text of a book again', async () => {
    await addJuraSeries(adapters);
    await indexAll();
    const before = await countRows(db, 'book_chunks');
    await reindexBook('vol2');
    expect((await getBookById('vol2'))?.ftsIndexed).toBe(false);
    await whenIdle(bookIndexer);
    await checkIndex(db);
    expect((await getBookById('vol2'))?.ftsIndexed).toBe(true);
    expect(await countRows(db, 'book_chunks')).toBe(before);
    expect((await searchInBook('vol2', 'Veldora')).hits).toHaveLength(5);
  });

  describe('the glossary of a series', () => {
    beforeEach(async () => {
      await addSeries(db, 'jura', 'Chronicles of Jura');
      await insertBook(db, 'b');
      await db.execute("UPDATE books SET series_id = 'jura', series_index = 2 WHERE id = 'b'");
    });

    it('keeps entries with their source, in alphabetical order', async () => {
      const source = { sourceBookId: 'b', sourceChapterIndex: 3, sourceCfi: 'epubcfi(/6/8!/4/2)' };
      await pinToGlossary({
        seriesId: 'jura',
        term: ' Veldora ',
        definition: ' A dragon.\n',
        ...source,
      });
      await pinToGlossary({ seriesId: 'jura', term: 'al', definition: '' });
      expect(await listGlossary('jura')).toMatchObject([
        { term: 'al', definition: '', sourceBookId: null, sourceTitle: null },
        {
          term: 'Veldora',
          definition: 'A dragon.',
          ...source,
          sourceTitle: 'Title b',
        },
      ]);
      expect(await listGlossary('other')).toEqual([]);
    });

    it('can be changed, and a deleted entry can come back', async () => {
      const entry = await pinToGlossary({ seriesId: 'jura', term: 'Al', definition: 'A smith.' });
      await updateGlossaryEntry(entry.id, { term: 'Albert', definition: 'A traitor. ' });
      const changed = { ...entry, term: 'Albert', definition: 'A traitor.' };
      expect(await listGlossary('jura')).toMatchObject([changed]);
      await deleteGlossaryEntry(entry.id);
      expect(await listGlossary('jura')).toEqual([]);
      await insertGlossaryEntry(changed);
      expect(await listGlossary('jura')).toMatchObject([changed]);
    });

    it('refuses entries without a term', async () => {
      const entry = await pinToGlossary({ seriesId: 'jura', term: 'Al', definition: '' });
      const empty = { term: ' ', definition: 'x' };
      await expect(pinToGlossary({ seriesId: 'jura', ...empty })).rejects.toThrow(TypeError);
      await expect(updateGlossaryEntry(entry.id, empty)).rejects.toThrow(TypeError);
      await expect(
        pinToGlossary({ seriesId: 'none', term: 'a', definition: '' }),
      ).rejects.toThrow();
    });

    it('survives the removal of the source', async () => {
      await pinToGlossary({ seriesId: 'jura', term: 'Al', definition: '', sourceBookId: 'b' });
      await deleteBook('b');
      expect(await listGlossary('jura')).toMatchObject([{ sourceBookId: null, sourceTitle: null }]);
    });

    it('starts with a new series for a book without one', async () => {
      await insertBook(db, 'c');
      const entry = { term: 'Rudo', definition: 'A cat.', sourceBookId: 'c' };
      const { seriesId } = await createSeriesAndPin({ bookId: 'c', seriesName: ' Cats ', entry });
      expect(await getBookById('c')).toMatchObject({ seriesId, seriesIndex: null });
      expect(
        await db.query('SELECT name, auto_detected FROM series WHERE id = ?', [seriesId]),
      ).toEqual([{ name: 'Cats', auto_detected: 0 }]);
      expect(await listGlossary(seriesId)).toMatchObject([entry]);
    });

    it('uses a series that already exists', async () => {
      await insertBook(db, 'c');
      const entry = { term: 'Al', definition: '' };
      const same = { bookId: 'c', seriesName: 'chronicles  of jura', entry };
      expect((await createSeriesAndPin(same)).seriesId).toBe('jura');
      // The book itself knows better.
      const other = { bookId: 'b', seriesName: 'Something else', entry };
      expect((await createSeriesAndPin(other)).seriesId).toBe('jura');
      expect(await countRows(db, 'series')).toBe(1);
    });

    it('creates nothing if something is wrong', async () => {
      await insertBook(db, 'c');
      const create = (seriesName: string, term: string) =>
        createSeriesAndPin({ bookId: 'c', seriesName, entry: { term, definition: '' } });
      await expect(create(' ', 'Al')).rejects.toThrow(TypeError);
      await expect(create('Cats', ' ')).rejects.toThrow(TypeError);
      await expect(
        createSeriesAndPin({
          bookId: 'c',
          seriesName: 'Cats',
          entry: { term: 'Al', definition: '', sourceBookId: 'missing' },
        }),
      ).rejects.toThrow();
      expect(await countRows(db, 'series')).toBe(1);
      expect(await getBookById('c')).toMatchObject({ seriesId: null });
    });
  });
});
