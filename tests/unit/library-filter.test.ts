import { describe, expect, it } from 'vitest';
import {
  languageName,
  filterAndSortBooks,
  hasActiveFilter,
  DEFAULT_LIBRARY_FILTERS,
  listLanguages,
  seriesPercent,
} from '@/core/library-filter';

const BOOKS = [
  {
    title: 'The Quiet Harbour 10',
    sortTitle: 'quiet harbour 10',
    author: 'Ada Example',
    format: 'epub',
    language: 'en-GB',
    readStatus: 'reading',
    addedAt: 1,
    lastOpenedAt: 50,
    shelfIds: ['sea'],
  },
  {
    title: 'The Quiet Harbour 2',
    sortTitle: 'quiet harbour 2',
    author: 'Ada Example',
    format: 'mobi',
    language: 'en',
    readStatus: 'finished',
    addedAt: 2,
    lastOpenedAt: 40,
    shelfIds: ['sea', 'favourites'],
  },
  {
    title: 'Äpfel',
    sortTitle: 'äpfel',
    author: 'Émile Muster',
    format: 'epub',
    language: 'de',
    readStatus: 'unread',
    addedAt: 3,
    lastOpenedAt: null,
    shelfIds: [],
  },
  {
    title: '静かな港',
    sortTitle: '静かな港',
    author: '',
    format: 'cbz',
    language: 'ja',
    readStatus: 'unread',
    addedAt: 4,
    lastOpenedAt: null,
    shelfIds: ['favourites'],
  },
  {
    title: 'Zebra',
    sortTitle: 'zebra',
    author: 'Bo Sample',
    format: 'cbr',
    language: 'unknown',
    readStatus: 'reading',
    addedAt: 5,
    lastOpenedAt: 60,
    shelfIds: [],
  },
] as const;

const added = (options: Parameters<typeof filterAndSortBooks>[1]) =>
  filterAndSortBooks(BOOKS, options).map(({ addedAt }) => addedAt);

describe('filterAndSortBooks', () => {
  it('shows everything without filters, the newest first', () => {
    expect(added({})).toEqual([5, 4, 3, 2, 1]);
  });

  it.each([
    [{ format: 'ebook' }, [3, 2, 1]],
    [{ format: 'comic' }, [5, 4]],
    [{ status: 'unread' }, [4, 3]],
    [{ status: 'reading' }, [5, 1]],
    [{ status: 'finished' }, [2]],
    [{ language: 'en' }, [2, 1]],
    [{ language: 'unknown' }, [5]],
    [{ shelfId: 'favourites' }, [4, 2]],
    [{ shelfId: 'gone' }, []],
    [{ query: ' QUIET ' }, [2, 1]],
    [{ query: 'harbour ada' }, [2, 1]],
    [{ query: 'emile' }, [3]],
    [{ query: '港' }, [4]],
    [{ query: 'nothing' }, []],
    [{ format: 'ebook', status: 'reading', language: 'en', shelfId: 'sea', query: '10' }, [1]],
    [{ format: 'comic', status: 'finished' }, []],
  ] as const)('%j leaves %j', (options, expected) => {
    expect(added(options)).toEqual(expected);
  });

  it.each([
    ['added_at', [5, 4, 3, 2, 1]],
    ['last_opened', [5, 1, 2, 4, 3]],
    // Letters with accents are not behind Z, and 2 comes before 10.
    ['title', [3, 2, 1, 5, 4]],
    ['author', [2, 1, 5, 3, 4]],
  ] as const)('sorts by %s', (sort, expected) => {
    expect(added({ sort })).toEqual(expected);
  });

  it('does not change the list that it gets', () => {
    const books = [...BOOKS];
    filterAndSortBooks(books, { sort: 'title' });
    expect(books).toEqual(BOOKS);
  });

  it('tells apart Japanese letters with and without marks', () => {
    const [book] = BOOKS;
    const books = [{ ...book, title: 'ババ' }];
    expect(filterAndSortBooks(books, { query: 'ハハ' })).toEqual([]);
    expect(filterAndSortBooks(books, { query: 'ババ' })).toHaveLength(1);
    expect(filterAndSortBooks(books, { query: 'ﾊﾞﾊﾞ' })).toHaveLength(1);
  });
});

describe('what the filters offer', () => {
  it('lists every main language once', () => {
    expect(listLanguages(BOOKS)).toEqual(['de', 'en', 'ja', 'unknown']);
  });

  it('does not count the order as a filter', () => {
    expect(hasActiveFilter({ ...DEFAULT_LIBRARY_FILTERS, sort: 'title' })).toBe(false);
    expect(hasActiveFilter({ ...DEFAULT_LIBRARY_FILTERS, language: 'ja' })).toBe(true);
  });
});

describe('seriesPercent', () => {
  it('is the average of all volumes', () => {
    const volume = (readStatus: 'unread' | 'reading' | 'finished', percent: number) => ({
      readStatus,
      percent,
    });
    expect(seriesPercent([])).toBe(0);
    expect(seriesPercent([volume('finished', 99.2), volume('unread', 0)])).toBe(50);
    expect(seriesPercent([volume('reading', 30), volume('reading', 60)])).toBe(45);
  });
});

describe('the name of a language', () => {
  it.each([
    ['ja', 'Japanese'],
    ['en', 'English'],
    ['und', 'Unknown language'],
    // What Kanso itself writes down if a book does not say.
    ['unknown', 'Unknown language'],
    ['', 'Unknown language'],
    ['not a language', 'not a language'],
  ])('of "%s" is "%s"', (code, name) => {
    expect(languageName(code)).toBe(name);
  });
});
