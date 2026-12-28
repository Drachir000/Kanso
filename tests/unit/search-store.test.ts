// @vitest-environment jsdom
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import { bookIndexer } from '@/services/index-service';
import { getBookById } from '@/services/library-service';
import { useGlossaryStore } from '@/store/glossary-store';
import { useSearchStore } from '@/store/search-store';
import { useUiStore } from '@/store/ui-store';
import { createSyntheticEpub, JURA_SPOILERS } from '../fixtures/synthetic-epub';
import { InThreadIndexerWorker } from '../helpers/in-thread-indexer-worker';
import { NodeFileDatabase } from '../helpers/node-file-database';
import { addEpub, addJuraSeries, whenIdle } from '../helpers/search-library';
import { createTestAdapters, type TestAdapters } from '../helpers/test-adapters';

const current = vi.hoisted((): { adapters: unknown } => ({ adapters: undefined }));
vi.mock('@/adapters', () => ({ getAdapters: () => current.adapters }));

let folder: string;
let db: NodeFileDatabase;
let adapters: TestAdapters;
let close = () => {};
const search = () => useSearchStore.getState();
const glossary = () => useGlossaryStore.getState();
const ui = () => useUiStore.getState();

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'kanso-search-'));
  db = new NodeFileDatabase(join(folder, 'kanso.db'));
  await db.init();
  await runMigrations(db);
  adapters = createTestAdapters(db);
  current.adapters = adapters;
  InThreadIndexerWorker.reset();
  vi.stubGlobal('Worker', InThreadIndexerWorker);
  useUiStore.setState({ panel: null, toast: null });
  useGlossaryStore.setState({ seriesId: null, cards: null });
});

afterEach(async () => {
  close();
  await whenIdle(bookIndexer);
  await db.close();
  rmSync(folder, { recursive: true });
});

async function openBook(id: string) {
  const book = await getBookById(id);
  if (!book) throw new Error('No such book');
  close = search().openSearch(book);
  return book;
}

/** Shows a panel, as the reader does. The panel itself then asks for results. */
function show(kind: 'search' | 'first-mention', term: string, from = HERE): void {
  search().ask(kind, { term, from });
  search().enter(kind, null);
}

/** Chapter 2 of the second volume. */
const HERE = { chapterIndex: 1, chapterTitle: 'Chapter 2', charOffset: 40 };

describe('searching', () => {
  it('shows results once the book is ready, without being asked again', async () => {
    await addEpub(adapters, 'a', createSyntheticEpub({ chapters: 3 }).bytes);
    await openBook('a');
    const states: unknown[] = [];
    const stop = useSearchStore.subscribe(({ hits }, before) => {
      if (hits !== before.hits) states.push(hits?.state);
    });
    show('search', 'chapter');
    await vi.waitFor(() => expect(search().hits?.state).toBe('ready'));
    stop();
    expect(states).toContain('pending');
    expect(search().hits?.hits.length).toBeGreaterThan(0);
    expect(search()).toMatchObject({ isSearching: false, indexing: { state: 'idle' } });
  });

  it('waits until the reader stops typing', async () => {
    await addEpub(adapters, 'a', createSyntheticEpub({ chapterTexts: [['Rimuru met Al.']] }).bytes);
    bookIndexer.start();
    await whenIdle(bookIndexer);
    await openBook('a');
    show('search', '');
    const query = vi.spyOn(db, 'query');
    for (const term of ['R', 'Ri', 'Rim', 'Rimu']) search().setTerm(term);
    await vi.waitFor(() => expect(search().hits).toMatchObject({ term: 'Rimu', state: 'ready' }));
    expect(query.mock.calls.filter(([sql]) => sql.includes('book_chunks'))).toHaveLength(1);
    expect(search().hits?.hits).toHaveLength(1);

    search().setTerm(' ');
    await vi.waitFor(() => expect(search().hits).toBeNull());
  });

  it('ignores an answer that comes too late', async () => {
    await addEpub(adapters, 'a', createSyntheticEpub({ chapterTexts: [['Rimuru met Al.']] }).bytes);
    bookIndexer.start();
    await whenIdle(bookIndexer);
    await openBook('a');
    const query = db.query.bind(db);
    let release = () => {};
    const isHeld = new Promise<void>((resolve) => (release = resolve));
    vi.spyOn(db, 'query').mockImplementation(async (sql, params) => {
      if (params?.some((param) => String(param).includes('Rimuru'))) await isHeld;
      return query(sql, params);
    });
    show('search', 'Rimuru');
    show('search', 'Al');
    await vi.waitFor(() => expect(search().hits?.term).toBe('Al'));
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(search().hits?.term).toBe('Al');
  });

  it('says so if it fails, and forgets everything with the book', async () => {
    const onError = vi.spyOn(console, 'error').mockReturnValue();
    await addEpub(adapters, 'a', createSyntheticEpub().bytes);
    bookIndexer.start();
    await whenIdle(bookIndexer);
    await openBook('a');
    const query = db.query.bind(db);
    vi.spyOn(db, 'query').mockImplementation((sql, params) =>
      sql.includes('MATCH') ? Promise.reject(new Error('disk')) : query(sql, params),
    );
    show('search', 'chapter');
    await vi.waitFor(() => expect(search().hasFailed).toBe(true));
    expect(onError).toHaveBeenCalledTimes(1);
    close();
    expect(search()).toMatchObject({ book: null, term: '', askedFrom: null, hasFailed: false });
  });
});

describe('first mentions', () => {
  it('get complete while earlier volumes are still being prepared', async () => {
    await addJuraSeries(adapters);
    // Nothing is known about the first volume at first.
    await openBook('vol2');
    const answers: unknown[] = [];
    const stop = useSearchStore.subscribe(({ mentions }, before) => {
      if (mentions !== before.mentions) answers.push(mentions);
    });
    show('first-mention', 'Veldora');
    await vi.waitFor(() => {
      expect(search().mentions).toMatchObject({ pendingIndexCount: 0, searchedBookCount: 2 });
    });
    stop();
    expect(search().mentions?.earliest).toMatchObject({ bookId: 'vol1', chapterIndex: 0 });
    // No answer in between gave anything away either.
    for (const spoiler of Object.values(JURA_SPOILERS))
      expect(JSON.stringify(answers)).not.toContain(spoiler);
  });
});

describe('the glossary', () => {
  const entry = { term: 'Veldora', definition: 'A dragon.', sourceBookId: 'vol1' };

  it('can be changed, and brings back what was deleted', async () => {
    await addJuraSeries(adapters);
    const book = await openBook('vol2');
    expect(await glossary().pin(book, entry, '')).toBe(true);
    await glossary().load('jura');
    expect(glossary().cards).toMatchObject([entry]);
    const id = glossary().cards?.[0]?.id ?? '';

    // Closing the fields saves both at once, right before the entry is deleted.
    void glossary().change(id, { term: 'Veldora Tempest' });
    void glossary().change(id, { definition: 'A storm dragon.' });
    void glossary().change(id, { term: ' ' });
    await glossary().remove(id);
    expect(glossary().cards).toEqual([]);
    expect(ui().toast?.message).toBe('Glossary entry deleted.');
    ui().toast?.action?.run();
    await vi.waitFor(() =>
      expect(glossary().cards).toMatchObject([
        { id, term: 'Veldora Tempest', definition: 'A storm dragon.' },
      ]),
    );
  });

  it('starts with a new series if the book belongs to none', async () => {
    await addEpub(adapters, 'a', createSyntheticEpub().bytes);
    const book = await openBook('a');
    expect(await glossary().pin(book, { ...entry, sourceBookId: 'a' }, 'My Series')).toBe(true);
    const seriesId = search().book?.seriesId ?? '';
    expect(seriesId).not.toBe('');
    await glossary().load(seriesId);
    expect(glossary().cards).toHaveLength(1);
  });

  it('tells if something could not be saved', async () => {
    vi.spyOn(console, 'error').mockReturnValue();
    await addJuraSeries(adapters);
    const book = await openBook('vol2');
    expect(await glossary().pin(book, { ...entry, term: ' ' }, '')).toBe(false);
    expect(ui().toast?.message).toBe('Couldn’t save the glossary entry.');
  });
});
