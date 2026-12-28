import { z } from 'zod';
import { deleteValue, loadValue, saveValue, type Schema } from './stored-values';

/*
 * Decisions of the reader that the tables have no place for. Without them, the next import or scan
 * would undo what somebody did by hand.
 */

/** Former names of series that were renamed or merged, by `normalizeSeriesKey()`. */
export type SeriesAliases = Record<string, string[]>;

const aliasesSchema: Schema<SeriesAliases> = z.record(z.array(z.string()));
const idsSchema: Schema<string[]> = z.array(z.string());
const seenSchema: Schema<Record<string, string>> = z.record(z.string());

export const loadSeriesAliases = (): Promise<SeriesAliases> =>
  loadValue('seriesAliases', aliasesSchema, {});

export const saveSeriesAliases = (aliases: SeriesAliases): Promise<void> =>
  saveValue('seriesAliases', aliases);

/** Books that were taken out of a series, so nothing may put them back. */
export const loadStandaloneBooks = (): Promise<string[]> =>
  loadValue('standaloneBooks', idsSchema, []);

export async function setStandalone(bookId: string, isStandalone: boolean): Promise<void> {
  const before = await loadStandaloneBooks();
  if (before.includes(bookId) === isStandalone) return;
  const others = before.filter((id) => id !== bookId);
  await saveValue('standaloneBooks', isStandalone ? [...others, bookId] : others);
}

/**
 * Size and date of every file that a scan of a watched folder has looked at, by its path inside
 * the folder. Every folder has a value of its own, because Android cannot read a very long one.
 */
export const loadSeenFiles = (folderId: string): Promise<Record<string, string>> =>
  loadValue(`seenFiles:${folderId}`, seenSchema, {});

export const saveSeenFiles = (folderId: string, seen: Record<string, string>): Promise<void> =>
  saveValue(`seenFiles:${folderId}`, seen);

export const forgetSeenFiles = (folderId: string): Promise<void> =>
  deleteValue(`seenFiles:${folderId}`);
