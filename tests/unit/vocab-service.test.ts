import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/adapters/database/migrations';
import { MemoryDatabase } from '@/adapters/database/web-db';
import type { SavedVocab } from '@/core/types';
import { filterVocab } from '@/core/vocab';
import { deleteBook, getBookById } from '@/services/library-service';
import {
  deleteSavedVocab,
  exportVocab,
  listSavedVocab,
  restoreSavedVocab,
  saveWord,
  type NewVocab,
} from '@/services/vocab-service';
import { insertBook } from '../helpers/fixtures';
import { createTestAdapters, type TestAdapters } from '../helpers/test-adapters';

const current = vi.hoisted((): { adapters: unknown } => ({ adapters: undefined }));
vi.mock('@/adapters', () => ({ getAdapters: () => current.adapters }));

let db: MemoryDatabase;
let adapters: TestAdapters;

beforeEach(async () => {
  db = new MemoryDatabase();
  await db.init();
  await runMigrations(db);
  adapters = createTestAdapters(db);
  current.adapters = adapters;
});
afterEach(() => db.close());

const word = (changes: Partial<NewVocab> = {}): NewVocab => ({
  word: '食べる',
  reading: 'たべる',
  baseForm: '食べる',
  meaning: 'to eat',
  contextSentence: '何も食べられなかった。',
  ...changes,
});
const addBook = async () => {
  await insertBook(db, 'b1');
  const book = await getBookById('b1');
  if (!book) throw new Error('The book is missing');
  return book;
};

describe('saved words', () => {
  it('keep everything about where they were found', async () => {
    const book = await addBook();
    const saved = await saveWord(word({ bookId: book.id, bookTitle: book.title }));
    expect(await listSavedVocab()).toEqual([saved]);
    expect(saved).toMatchObject({ ...word(), bookId: 'b1', bookTitle: book.title });
    expect(book.title).not.toBe('');
    expect(saved.createdAt).toBeGreaterThan(0);
  });

  it('need nothing but a word and its meaning', async () => {
    await saveWord({ word: ' rain ', meaning: 'water' });
    expect(await listSavedVocab()).toMatchObject([
      { word: 'rain', reading: '', baseForm: '', contextSentence: '', bookId: null, bookTitle: '' },
    ]);
    await expect(saveWord({ word: '  ', meaning: 'x' })).rejects.toThrow(TypeError);
  });

  it('are not saved twice from the same sentence, but get the new meaning', async () => {
    const book = await addBook();
    for (const bookId of [null, book.id]) {
      const first = await saveWord(word({ bookId }));
      const second = await saveWord(word({ bookId, meaning: 'to live on' }));
      expect(second).toEqual({ ...first, meaning: 'to live on' });
    }
    expect((await listSavedVocab()).map(({ meaning }) => meaning)).toEqual([
      'to live on',
      'to live on',
    ]);
    // Another sentence shows the word in another light.
    await saveWord(word({ contextSentence: '食べる。' }));
    await saveWord(word({ word: '食う' }));
    expect(await listSavedVocab()).toHaveLength(4);
  });

  it('come back exactly as they were', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1000 });
    const first = await saveWord(word());
    vi.setSystemTime(2000);
    const second = await saveWord(word({ word: '行く' }));
    vi.useRealTimers();
    await deleteSavedVocab(first.id);
    expect(await listSavedVocab()).toEqual([second]);
    await restoreSavedVocab(first);
    expect(await listSavedVocab()).toEqual([second, first]);
  });

  it('stay when their book is deleted, together with its title', async () => {
    const book = await addBook();
    const saved = await saveWord(word({ bookId: book.id, bookTitle: book.title }));
    const other = await saveWord(word({ word: '行く', bookId: book.id, bookTitle: book.title }));
    await deleteSavedVocab(other.id);
    await deleteBook(book.id);
    expect(await listSavedVocab()).toEqual([{ ...saved, bookId: null }]);
    // The book was still there when this one was deleted.
    await restoreSavedVocab(other);
    expect(await listSavedVocab()).toContainEqual({ ...other, bookId: null });
  });
});

describe('exporting', () => {
  it.each([
    [
      'tsv',
      'text/tab-separated-values',
      '食べる\tたべる\tto eat, really\t何も食べられなかった。\t',
    ],
    ['csv', 'text/csv', '食べる,たべる,"to eat, really",何も食べられなかった。,'],
  ] as const)('writes a .%s file with every word', async (format, mimeType, line) => {
    await saveWord(word({ meaning: 'to eat, really' }));
    await saveWord(word({ word: '行く' }));
    const path = await exportVocab(format);
    expect(path).toMatch(new RegExp(`^Kanso vocabulary \\d{4}-\\d\\d-\\d\\d \\d{6}\\.${format}$`));
    const [file] = vi.mocked(adapters.nativeHooks.exportTextFile).mock.calls[0] ?? [];
    expect(file).toMatchObject({ mimeType });
    expect(file?.text).toContain(line);
    expect(file?.text).toContain('行く');
  });

  it('also works without any words', async () => {
    await exportVocab('csv');
    const [file] = vi.mocked(adapters.nativeHooks.exportTextFile).mock.calls[0] ?? [];
    expect(file?.text).toBe('Word,Reading,Meaning,Context Sentence,Book\r\n');
  });
});

describe('searching saved words', () => {
  const items = [
    {
      word: '食べる',
      reading: 'たべる',
      meaning: 'to eat',
      contextSentence: '',
      bookTitle: 'Botchan',
    },
    {
      word: 'harbour',
      reading: '',
      meaning: 'port',
      contextSentence: 'A Quiet place.',
      bookTitle: '',
    },
  ] as SavedVocab[];

  it.each([
    ['', ['食べる', 'harbour']],
    ['タベ', ['食べる']],
    ['EAT', ['食べる']],
    ['quiet  place', ['harbour']],
    ['botchan', ['食べる']],
    ['nothing', []],
  ])('finds %j', (query, words) => {
    expect(filterVocab(items, query).map((item) => item.word)).toEqual(words);
  });
});
