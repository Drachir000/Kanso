import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import { HIGHLIGHT_COLORS, type HighlightColor } from '@/core/highlight-colors';
import {
  copyText,
  createBookmark,
  createHighlight,
  deleteBookmark,
  deleteHighlight,
  exportAnnotations,
  insertBookmark,
  insertHighlight,
  listBookmarks,
  listHighlights,
  updateBookmarkLabel,
  updateHighlight,
} from '@/services/annotation-service';
import { deleteBook } from '@/services/library-service';
import { countRows, insertBook } from '../helpers/fixtures';
import { NodeFileDatabase } from '../helpers/node-file-database';
import { createTestAdapters, type TestAdapters } from '../helpers/test-adapters';

const current = vi.hoisted((): { adapters: unknown } => ({ adapters: undefined }));
vi.mock('@/adapters', () => ({ getAdapters: () => current.adapters }));

let folder: string;
let db: NodeFileDatabase;
let adapters: TestAdapters;

/** Opens the database file like a fresh app start. */
async function startApp(): Promise<void> {
  db = new NodeFileDatabase(join(folder, 'kanso.db'));
  await db.init();
  await runMigrations(db);
  adapters = createTestAdapters(db);
  current.adapters = adapters;
}

async function restartApp(): Promise<void> {
  await db.close();
  await startApp();
}

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'kanso-annotations-'));
  await startApp();
  await insertBook(db, 'novel');
  await insertBook(db, 'manga');
});

afterEach(async () => {
  vi.useRealTimers();
  await db.close();
  rmSync(folder, { recursive: true });
});

const cfiAt = (chapter: number, paragraph: number) =>
  `epubcfi(/6/${chapter * 2}!/4,/${paragraph}/1:0,/${paragraph}/1:9)`;

const passage = (chapter: number, paragraph: number, color: HighlightColor = 'amber') => ({
  bookId: 'novel',
  cfiRange: cfiAt(chapter, paragraph),
  chapterIndex: chapter,
  chapterTitle: `Chapter ${chapter}`,
  selectedText: `Passage ${chapter}.${paragraph}`,
  color,
});

describe('bookmarks', () => {
  it('in an ebook keep their place, label and excerpt', async () => {
    vi.useFakeTimers({ now: 5000, toFake: ['Date'] });
    const bookmark = await createBookmark({
      bookId: 'novel',
      locationCfi: cfiAt(2, 4),
      chapterTitle: 'Chapter 2',
      label: ' Harvest Festival begins ',
      excerpt: 'The lanterns were lit',
    });
    await restartApp();
    expect(await listBookmarks('novel')).toEqual([bookmark]);
    expect(bookmark).toEqual({
      id: expect.any(String) as string,
      bookId: 'novel',
      locationCfi: cfiAt(2, 4),
      pageIndex: null,
      chapterTitle: 'Chapter 2',
      label: 'Harvest Festival begins',
      excerpt: 'The lanterns were lit',
      createdAt: 5000,
    });
  });

  it('in a comic keep their page, and need no label', async () => {
    // The first page counts as well.
    const bookmark = await createBookmark({ bookId: 'manga', pageIndex: 0, chapterTitle: '' });
    expect(await listBookmarks('manga')).toEqual([bookmark]);
    expect(bookmark).toMatchObject({ locationCfi: null, pageIndex: 0, label: '', excerpt: '' });
  });

  it('belong to one book and follow its order', async () => {
    for (const [chapter, paragraph] of [
      [10, 2],
      [2, 10],
      [2, 4],
    ] as const) {
      await createBookmark({
        bookId: 'novel',
        locationCfi: cfiAt(chapter, paragraph),
        chapterTitle: '',
      });
    }
    for (const pageIndex of [12, 3]) {
      await createBookmark({ bookId: 'manga', pageIndex, chapterTitle: '' });
    }
    expect((await listBookmarks('novel')).map(({ locationCfi }) => locationCfi)).toEqual([
      cfiAt(2, 4),
      cfiAt(2, 10),
      cfiAt(10, 2),
    ]);
    expect((await listBookmarks('manga')).map(({ pageIndex }) => pageIndex)).toEqual([3, 12]);
  });

  it('can be renamed, deleted and brought back', async () => {
    const bookmark = await createBookmark({ bookId: 'manga', pageIndex: 3, chapterTitle: '' });
    await updateBookmarkLabel(bookmark.id, ' The duel ');
    expect((await listBookmarks('manga'))[0]?.label).toBe('The duel');
    await updateBookmarkLabel(bookmark.id, '');
    expect((await listBookmarks('manga'))[0]?.label).toBe('');

    await deleteBookmark(bookmark.id);
    expect(await listBookmarks('manga')).toEqual([]);
    await insertBookmark(bookmark);
    expect(await listBookmarks('manga')).toEqual([bookmark]);
  });

  it('need exactly one place', async () => {
    const both = { pageIndex: 1, locationCfi: cfiAt(1, 2) };
    for (const place of [{}, both]) {
      await expect(createBookmark({ bookId: 'novel', chapterTitle: '', ...place })).rejects.toThrow(
        'either a CFI or a page',
      );
    }
    expect(await countRows(db, 'bookmarks')).toBe(0);
  });
});

describe('highlights', () => {
  it('exist in five colours, with or without a note', async () => {
    const created = [];
    for (const [index, color] of HIGHLIGHT_COLORS.entries()) {
      const note = index === 1 ? ' Remember this ' : undefined;
      created.push(await createHighlight({ ...passage(index + 1, 2, color), note }));
    }
    await restartApp();
    expect(await listHighlights('novel')).toEqual(created);
    expect(created.map(({ color, note }) => [color, note])).toEqual([
      ['amber', ''],
      ['green', 'Remember this'],
      ['blue', ''],
      ['pink', ''],
      ['purple', ''],
    ]);
  });

  it('refuse other colours, and so does the database', async () => {
    const red = 'red' as HighlightColor;
    await expect(createHighlight(passage(1, 2, red))).rejects.toThrow('Unknown highlight colour');
    const highlight = await createHighlight(passage(1, 2));
    await expect(updateHighlight(highlight.id, { color: red })).rejects.toThrow(
      'Unknown highlight colour',
    );
    await expect(
      db.execute("UPDATE highlights SET color = 'red' WHERE id = ?", [highlight.id]),
    ).rejects.toThrow('CHECK');
    expect(await listHighlights('novel')).toEqual([highlight]);
  });

  it('are listed by chapter, then by position', async () => {
    for (const [chapter, paragraph] of [
      [10, 2],
      [2, 10],
      [1, 6],
      [2, 4],
    ] as const) {
      await createHighlight(passage(chapter, paragraph));
    }
    expect((await listHighlights('novel')).map(({ selectedText }) => selectedText)).toEqual([
      'Passage 1.6',
      'Passage 2.4',
      'Passage 2.10',
      'Passage 10.2',
    ]);
    expect(await listHighlights('manga')).toEqual([]);
  });

  it('change colour and note separately', async () => {
    vi.useFakeTimers({ now: 1000, toFake: ['Date'] });
    const { id } = await createHighlight({ ...passage(1, 2), note: 'First' });
    vi.setSystemTime(2000);
    await updateHighlight(id, { color: 'blue' });
    expect((await listHighlights('novel'))[0]).toMatchObject({
      color: 'blue',
      note: 'First',
      createdAt: 1000,
      updatedAt: 2000,
    });
    await updateHighlight(id, { note: 'Second' });
    expect((await listHighlights('novel'))[0]).toMatchObject({ color: 'blue', note: 'Second' });
    await updateHighlight(id, { note: '' });
    expect((await listHighlights('novel'))[0]).toMatchObject({ color: 'blue', note: '' });
  });

  it('can be deleted and brought back', async () => {
    const highlight = await createHighlight({ ...passage(1, 2), note: 'Keep me' });
    await deleteHighlight(highlight.id);
    expect(await listHighlights('novel')).toEqual([]);
    await insertHighlight(highlight);
    expect(await listHighlights('novel')).toEqual([highlight]);
  });
});

it('everything goes when its book is deleted, and nothing else', async () => {
  await createBookmark({ bookId: 'novel', locationCfi: cfiAt(1, 2), chapterTitle: '' });
  await createBookmark({ bookId: 'manga', pageIndex: 3, chapterTitle: '' });
  await createHighlight(passage(1, 2));
  await deleteBook('novel');
  expect(await countRows(db, 'highlights')).toBe(0);
  expect(await countRows(db, 'bookmarks')).toBe(1);
  expect(await listBookmarks('manga')).toHaveLength(1);
});

it('sends one statement at a time', async () => {
  const execute = vi.spyOn(db, 'execute');
  const query = vi.spyOn(db, 'query');
  const bookmark = await createBookmark({ bookId: 'manga', pageIndex: 3, chapterTitle: '' });
  await updateBookmarkLabel(bookmark.id, 'x');
  await deleteBookmark(bookmark.id);
  const highlight = await createHighlight(passage(1, 2));
  await updateHighlight(highlight.id, { color: 'pink', note: 'x' });
  await deleteHighlight(highlight.id);
  await listBookmarks('novel');
  await listHighlights('novel');
  const statements = [...execute.mock.calls, ...query.mock.calls].map(([sql]) => sql);
  expect(statements).toHaveLength(8);
  for (const sql of statements) expect(sql).not.toContain(';');
});

describe('export', () => {
  const book = { id: 'novel', title: 'The Harbour: 灯台', author: 'Mio Tanaka' };

  it('saves a Markdown file with everything in it', async () => {
    await createHighlight({ ...passage(2, 4, 'green'), note: 'Remember this' });
    await createBookmark({
      bookId: 'novel',
      locationCfi: cfiAt(2, 4),
      chapterTitle: 'Chapter 2',
      label: 'Harvest Festival begins',
    });
    vi.mocked(adapters.nativeHooks.exportTextFile).mockResolvedValue({ savedPath: 'saved here' });
    expect(await exportAnnotations(book)).toBe('saved here');

    const [params] = vi.mocked(adapters.nativeHooks.exportTextFile).mock.calls[0] ?? [];
    expect(params?.mimeType).toBe('text/markdown');
    expect(params?.filename).toMatch(/^The Harbour_ 灯台 \d{4}-\d\d-\d\d \d{6}\.md$/);
    expect(params?.text).toContain('# The Harbour: 灯台\n\nBy Mio Tanaka\n');
    expect(params?.text).toContain('### Chapter 2\n\n> Passage 2.4\n\n**Note:** Remember this\n');
    expect(params?.text).toContain('- **Harvest Festival begins** (Chapter 2, ');
  });

  it('reports a problem', async () => {
    vi.mocked(adapters.nativeHooks.exportTextFile).mockRejectedValue(new Error('disk full'));
    await expect(exportAnnotations(book)).rejects.toThrow('disk full');
  });

  it('copies text', async () => {
    await copyText('灯台');
    expect(adapters.nativeHooks.copyText).toHaveBeenCalledExactlyOnceWith('灯台');
  });
});
