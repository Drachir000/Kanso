import { getAdapters } from '@/adapters';
import { exportVocabToAnkiTsv, exportVocabToCsv } from '@/core/anki-export';
import { datedFileName } from '@/core/file-name';
import type { SavedVocab } from '@/core/types';

export interface NewVocab {
  word: string;
  reading?: string;
  baseForm?: string;
  meaning: string;
  contextSentence?: string;
  bookId?: string | null;
  bookTitle?: string;
}

export type VocabFormat = 'tsv' | 'csv';

interface VocabRow {
  id: string;
  word: string;
  reading: string;
  base_form: string;
  meaning: string;
  context_sentence: string;
  book_id: string | null;
  book_title: string;
  created_at: number;
}

const toVocab = (row: VocabRow): SavedVocab => ({
  id: row.id,
  word: row.word,
  reading: row.reading,
  baseForm: row.base_form,
  meaning: row.meaning,
  contextSentence: row.context_sentence,
  bookId: row.book_id,
  bookTitle: row.book_title,
  createdAt: row.created_at,
});

/** The latest one first. */
export async function listSavedVocab(): Promise<SavedVocab[]> {
  const rows = await getAdapters().database.query<VocabRow>(
    'SELECT * FROM saved_vocab ORDER BY created_at DESC, id',
  );
  return rows.map(toVocab);
}

/**
 * Saves a word together with where it was found. The same word from the same sentence of a book stays
 * a single one, and only gets its new meaning.
 */
export async function saveWord(word: NewVocab): Promise<SavedVocab> {
  const { database } = getAdapters();
  const created: SavedVocab = {
    id: crypto.randomUUID(),
    word: word.word.trim(),
    reading: word.reading?.trim() ?? '',
    baseForm: word.baseForm?.trim() ?? '',
    meaning: word.meaning.trim(),
    contextSentence: word.contextSentence?.trim() ?? '',
    bookId: word.bookId ?? null,
    bookTitle: word.bookTitle?.trim() ?? '',
    createdAt: Date.now(),
  };
  if (created.word === '') throw new TypeError('There is no word to save');

  return database.transaction(async () => {
    const [known] = await database.query<VocabRow>(
      'SELECT * FROM saved_vocab WHERE word = ? AND book_id IS ? AND context_sentence = ?',
      [created.word, created.bookId, created.contextSentence],
    );
    if (!known) {
      await restoreSavedVocab(created);
      return created;
    }
    const { reading, baseForm, meaning } = created;
    await database.execute(
      'UPDATE saved_vocab SET reading = ?, base_form = ?, meaning = ? WHERE id = ?',
      [reading, baseForm, meaning, known.id],
    );
    return { ...toVocab(known), reading, baseForm, meaning };
  });
}

/** Brings back a deleted word exactly as it was. */
export async function restoreSavedVocab(item: SavedVocab): Promise<void> {
  await getAdapters().database.execute(
    // Its book may have been deleted in the meantime.
    `INSERT INTO saved_vocab (id, word, reading, base_form, meaning, context_sentence, book_id,
       book_title, created_at)
     VALUES (?, ?, ?, ?, ?, ?, (SELECT id FROM books WHERE id = ?), ?, ?)`,
    [
      item.id,
      item.word,
      item.reading,
      item.baseForm,
      item.meaning,
      item.contextSentence,
      item.bookId,
      item.bookTitle,
      item.createdAt,
    ],
  );
}

export async function deleteSavedVocab(id: string): Promise<void> {
  await getAdapters().database.execute('DELETE FROM saved_vocab WHERE id = ?', [id]);
}

const EXPORTS = {
  tsv: { write: exportVocabToAnkiTsv, mimeType: 'text/tab-separated-values' },
  csv: { write: exportVocabToCsv, mimeType: 'text/csv' },
} as const;

/**
 * Saves all words as a file, `tsv` for Anki and `csv` for spreadsheets: into `Documents/Kanso` on
 * Android, as a download in a browser. Resolves to where it is now, for people to read.
 */
export async function exportVocab(format: VocabFormat): Promise<string> {
  const { write, mimeType } = EXPORTS[format];
  const { savedPath } = await getAdapters().nativeHooks.exportTextFile({
    text: write(await listSavedVocab()),
    filename: datedFileName('Kanso vocabulary', format, new Date()),
    mimeType,
  });
  return savedPath;
}
