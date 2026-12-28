import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import { MemoryDatabase } from '@/adapters/database/web-db';
import { listGlossary, pinToGlossary } from '@/services/glossary-service';
import {
  autoGroupUngroupedBooks,
  deleteBook,
  getBookById,
  importBookFiles,
  listBooks,
  type BookFile,
} from '@/services/library-service';
import {
  addBooksToSeries,
  assignBookToNamedSeries,
  assignBookToSeries,
  deleteEmptySeries,
  listSeries,
  mergeSeries,
  renameSeries,
  reorderSeriesBooks,
} from '@/services/series-service';
import { calibreSeries, epub3Series } from '../fixtures/synthetic-epub';
import { installDomParsing } from '../helpers/dom-parsing';
import { countRows } from '../helpers/fixtures';
import { InThreadArchiveWorker } from '../helpers/in-thread-archive-worker';
import { comic, epub, imported } from '../helpers/library';
import { createTestAdapters, type TestAdapters } from '../helpers/test-adapters';

const current = vi.hoisted((): { adapters: unknown } => ({ adapters: undefined }));
vi.mock('@/adapters', () => ({ getAdapters: () => current.adapters }));

let db: MemoryDatabase;
let adapters: TestAdapters;

beforeAll(installDomParsing);

beforeEach(async () => {
  db = new MemoryDatabase();
  await db.init();
  await runMigrations(db);
  adapters = createTestAdapters(db);
  current.adapters = adapters;
  vi.stubGlobal('Worker', InThreadArchiveWorker);
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
});

afterEach(() => db.close());

const add = async (...files: BookFile[]) => (await importBookFiles(files)).map(imported);

/** Every series as `Name: 1 Title, 2 Title`. */
const overview = async () =>
  (await listSeries()).map(
    ({ name, volumes }) =>
      `${name}: ${volumes.map(({ seriesIndex, title }) => `${seriesIndex ?? '-'} ${title}`).join(', ')}`,
  );
const seriesId = async (name: string) => {
  const found = (await listSeries()).find((series) => series.name === name);
  if (!found) throw new Error(`There is no series called ${name}`);
  return found.id;
};
const bookId = async (title: string) => {
  const found = (await listBooks()).find((book) => book.title === title);
  if (!found) throw new Error(`There is no book called ${title}`);
  return found.id;
};
const isAuto = async (name: string) =>
  (await listSeries()).find((series) => series.name === name)?.autoDetected;

describe('grouping new books', () => {
  it('uses the metadata of an EPUB, then ComicInfo.xml, then the name', async () => {
    await add(
      epub('The Return', epub3Series('Slime', 10)),
      epub('The Start', epub3Series('slime ', 2)),
      epub('The Middle', calibreSeries('Slime', '3.5')),
      epub('Letters', epub3Series('Harbour', 1, '')),
      comic('a.cbz', { Title: 'Low Tide', Series: 'Tide', Number: '12' }),
      comic('b.cbz', { Title: 'High Tide', Series: 'Tide', Volume: '9' }),
      epub('Emma Vol. 3'),
      epub('Untitled', '', 'Emma v2 [Digital].epub'),
      epub('The Quiet Harbour'),
    );
    expect(await overview()).toEqual([
      'Emma: 2 Untitled, 3 Emma Vol. 3',
      'Harbour: 1 Letters',
      'Slime: 2 The Start, 3.5 The Middle, 10 The Return',
      'Tide: 9 High Tide, 12 Low Tide',
    ]);
    expect(await isAuto('Slime')).toBe(true);
    expect(await getBookById(await bookId('The Quiet Harbour'))).toMatchObject({
      seriesId: null,
      seriesIndex: null,
    });
  });

  it('waits for a second volume if the number may be a part of the title', async () => {
    await add(epub('Fahrenheit 451'), epub('Slime 2'));
    expect(await overview()).toEqual([]);
    await add(epub('Slime 3'));
    expect(await overview()).toEqual(['Slime: 2 Slime 2, 3 Slime 3']);

    // Another edition of the same book is no second volume.
    await add(epub('Fahrenheit 451', '<meta name="edition" content="2"/>'));
    expect(await countRows(db, 'series')).toBe(1);
  });

  it('takes along what was waiting when a clear volume appears', async () => {
    await add(epub('Slime 2'), epub('Slime Vol. 3'));
    expect(await overview()).toEqual(['Slime: 2 Slime 2, 3 Slime Vol. 3']);
  });

  it('keeps a novel and the manga made from it apart', async () => {
    await add(
      epub('Slime Vol. 1'),
      comic('Slime v01.cbz'),
      epub('Slime Vol. 2'),
      comic('Slime v02.cbz', { Title: 'Second' }),
    );
    expect(await overview()).toEqual([
      'Slime: 1 Slime Vol. 1, 2 Slime Vol. 2',
      'Slime: 1 Slime v01, 2 Second',
    ]);
  });

  it('adds nothing if the book cannot be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const execute = db.execute.bind(db);
    vi.spyOn(db, 'execute').mockImplementation((sql, params) =>
      sql.startsWith('UPDATE books SET series_id')
        ? Promise.reject(new Error('disk full'))
        : execute(sql, params),
    );
    const [result] = await importBookFiles([epub('Slime Vol. 1')]);
    expect(result).toMatchObject({ status: 'failed', reason: 'not-saved' });
    expect([await countRows(db, 'books'), await countRows(db, 'series')]).toEqual([0, 0]);
    expect(adapters.fileSystem.files.size).toBe(0);
  });
});

describe('changing a series by hand', () => {
  beforeEach(() => add(epub('Slime Vol. 1'), epub('Slime Vol. 2'), epub('Slime Vol. 3')));

  it('renames it, and new volumes still find it', async () => {
    const id = await seriesId('Slime');
    await renameSeries(id, '  Tensura ');
    expect(await isAuto('Tensura')).toBe(false);
    await add(epub('Slime Vol. 4'));
    expect(await overview()).toEqual([
      'Tensura: 1 Slime Vol. 1, 2 Slime Vol. 2, 3 Slime Vol. 3, 4 Slime Vol. 4',
    ]);
    // The new name works as well, and the former one of the former one.
    await renameSeries(id, 'TenSura!');
    await renameSeries(id, 'Reincarnated');
    await add(epub('Tensura Vol. 5'), epub('Slime Vol. 6'));
    expect(await countRows(db, 'series')).toBe(1);

    await expect(renameSeries(id, ' ')).rejects.toThrow(TypeError);
    await expect(renameSeries('gone', 'x')).rejects.toThrow();
  });

  it('merges books and glossary into another series', async () => {
    await add(comic('Slime Manga v01.cbz'), epub('Other Vol. 1'));
    const [novel, manga] = [await seriesId('Slime'), await seriesId('Slime Manga')];
    await pinToGlossary({ seriesId: manga, term: 'Rimuru', definition: 'A slime.' });
    await pinToGlossary({ seriesId: novel, term: 'Al', definition: '' });

    await mergeSeries(manga, novel);
    expect(await overview()).toEqual([
      'Other: 1 Other Vol. 1',
      'Slime: 1 Slime Manga v01, 1 Slime Vol. 1, 2 Slime Vol. 2, 3 Slime Vol. 3',
    ]);
    expect((await listGlossary(novel)).map(({ term }) => term)).toEqual(['Al', 'Rimuru']);
    expect(await countRows(db, 'series_glossary')).toBe(2);
    expect(await isAuto('Slime')).toBe(false);

    // From now on, both kinds belong together, also under the name that is gone.
    await add(
      comic('Slime Manga v02.cbz', { Title: 'Second' }),
      comic('Slime v03.cbz', { Title: 'Third' }),
    );
    expect(await overview()).toHaveLength(2);
    await expect(mergeSeries(novel, novel)).rejects.toThrow(TypeError);
    await expect(mergeSeries(novel, 'gone')).rejects.toThrow();
    expect(await countRows(db, 'series')).toBe(2);
  });

  it('merges a series that had been merged before', async () => {
    await add(epub('A Vol. 1'), epub('B Vol. 1'));
    await mergeSeries(await seriesId('A'), await seriesId('B'));
    await mergeSeries(await seriesId('B'), await seriesId('Slime'));
    await add(epub('A Vol. 7'), epub('B Vol. 8'));
    expect(await countRows(db, 'series')).toBe(1);
  });

  it('takes a book out for good', async () => {
    const id = await bookId('Slime Vol. 2');
    await assignBookToSeries(id, null);
    expect(await getBookById(id)).toMatchObject({ seriesId: null, seriesIndex: null });
    expect(await isAuto('Slime')).toBe(false);

    await add(epub('Slime Vol. 4'));
    expect(await autoGroupUngroupedBooks()).toBe(0);
    expect(await overview()).toEqual(['Slime: 1 Slime Vol. 1, 3 Slime Vol. 3, 4 Slime Vol. 4']);

    // Putting it back by hand lifts that, and finds the number again.
    await assignBookToSeries(id, await seriesId('Slime'));
    expect((await getBookById(id))?.seriesIndex).toBe(2);
  });

  it('moves a book to another series and changes its number', async () => {
    const id = await bookId('Slime Vol. 3');
    const created = await assignBookToNamedSeries(id, 'Slime Diaries', 1);
    expect(await overview()).toEqual([
      'Slime: 1 Slime Vol. 1, 2 Slime Vol. 2',
      'Slime Diaries: 1 Slime Vol. 3',
    ]);
    await assignBookToSeries(id, created, 1.5);
    await assignBookToSeries(id, created);
    expect((await getBookById(id))?.seriesIndex).toBe(1.5);
    await assignBookToSeries(id, created, null);
    // Its title belongs to another series, but it says clearly which volume it is.
    await assignBookToSeries(id, created);
    expect((await getBookById(id))?.seriesIndex).toBe(3);

    // An existing name leads to the existing series, and the empty one disappears.
    expect(await assignBookToNamedSeries(id, 'SLIME', 3)).toBe(await seriesId('Slime'));
    expect(await overview()).toEqual(['Slime: 1 Slime Vol. 1, 2 Slime Vol. 2, 3 Slime Vol. 3']);
  });

  it('adds several books at once', async () => {
    await add(epub('Extra'), epub('Fahrenheit 451'));
    const ids = [await bookId('Extra'), await bookId('Fahrenheit 451')];
    await addBooksToSeries(await seriesId('Slime'), ids);
    // No doubtful number of something else.
    expect((await overview())[0]).toMatch(/3 Slime Vol\. 3, - Extra, - Fahrenheit 451$/);
  });

  it('brings volumes into another order and keeps their numbers', async () => {
    const id = await seriesId('Slime');
    const [one, two, three] = await Promise.all(
      [1, 2, 3].map((index) => bookId(`Slime Vol. ${index}`)),
    );
    if (!one || !two || !three) throw new Error('Books are missing');
    await reorderSeriesBooks(id, [three, one, two]);
    expect(await overview()).toEqual(['Slime: 1 Slime Vol. 3, 2 Slime Vol. 1, 3 Slime Vol. 2']);
    expect(await isAuto('Slime')).toBe(false);

    await assignBookToSeries(two, id, null);
    await reorderSeriesBooks(id, [two, one, three]);
    expect(await overview()).toEqual(['Slime: 1 Slime Vol. 2, 2 Slime Vol. 1, 3 Slime Vol. 3']);

    for (const wrong of [
      [one, two],
      [one, two, two],
      [one, two, 'gone'],
    ]) {
      await expect(reorderSeriesBooks(id, wrong)).rejects.toThrow();
    }
    // A new volume comes after them, and changes nothing about their order.
    await add(epub('Slime Vol. 4'));
    expect((await overview())[0]).toMatch(/^Slime: 1 Slime Vol\. 2, .*4 Slime Vol\. 4$/);
  });

  it('removes a series with its last book, unless it has a glossary', async () => {
    const id = await seriesId('Slime');
    const books = await listBooks();
    await pinToGlossary({ seriesId: id, term: 'Rimuru', definition: '' });
    await deleteEmptySeries(id);
    expect(await countRows(db, 'series')).toBe(1);

    for (const book of books) await deleteBook(book.id);
    expect(await overview()).toEqual(['Slime: ']);
    expect(await listGlossary(id)).toHaveLength(1);
    // Reading on later continues with the same glossary.
    const [again] = await add(epub('Slime Vol. 1'));
    expect(again?.seriesId).toBe(id);

    await deleteBook(again?.id ?? '');
    await deleteEmptySeries(id);
    expect(await countRows(db, 'series')).toBe(0);

    const [other] = await add(epub('Other Vol. 1'));
    await deleteBook(other?.id ?? '');
    expect(await countRows(db, 'series')).toBe(0);
  });
});

describe('looking for the series of older books', () => {
  /** Like books from before there was any grouping. */
  const forgetSeries = async () => {
    await db.execute('UPDATE books SET series_id = NULL, series_index = NULL');
    await db.execute('DELETE FROM series');
  };

  it('reads the files again and tells how far it is', async () => {
    await add(
      epub('The Return', epub3Series('Slime', 2)),
      comic('a.cbz', { Title: 'Low Tide', Series: 'Tide', Number: '1' }),
      epub('Emma 1'),
      epub('Emma 2'),
      epub('Alone'),
    );
    await forgetSeries();
    const steps: string[] = [];
    const grouped = await autoGroupUngroupedBooks((done, total) => steps.push(`${done}/${total}`));
    expect(grouped).toBe(4);
    expect(steps).toEqual(['0/5', '1/5', '2/5', '3/5', '4/5']);
    expect(await overview()).toEqual([
      'Emma: 1 Emma 1, 2 Emma 2',
      'Slime: 2 The Return',
      'Tide: 1 Low Tide',
    ]);
  });

  it('goes by the title if a file is gone', async () => {
    await add(epub('Emma Vol. 1'));
    await forgetSeries();
    adapters.fileSystem.files.clear();
    expect(await autoGroupUngroupedBooks()).toBe(1);
    expect(await overview()).toEqual(['Emma: 1 Emma Vol. 1']);
  });

  it('changes nothing about books that are in a series', async () => {
    await add(epub('Emma Vol. 1'), epub('Emma Vol. 2'));
    const id = await seriesId('Emma');
    await renameSeries(id, 'Something else');
    await reorderSeriesBooks(id, [await bookId('Emma Vol. 2'), await bookId('Emma Vol. 1')]);
    const before = await listSeries();
    adapters.fileSystem.reads.length = 0;
    expect(await autoGroupUngroupedBooks()).toBe(0);
    expect(await listSeries()).toEqual(before);
    expect(adapters.fileSystem.reads).toEqual([]);
  });
});

describe('the progress of a series', () => {
  it('counts finished volumes completely', async () => {
    const [first, second] = await add(epub('Emma Vol. 1'), epub('Emma Vol. 2'));
    if (!first || !second) throw new Error('Expected two books');
    const insert = 'INSERT INTO progress (book_id, percent, updated_at) VALUES (?, ?, 1)';
    await db.execute(insert, [first.id, 98]);
    await db.execute("UPDATE books SET read_status = 'finished' WHERE id = ?", [first.id]);
    await db.execute(insert, [second.id, 20]);
    expect((await listSeries())[0]?.percent).toBe(60);
  });
});
