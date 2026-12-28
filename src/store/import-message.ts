import type { ScanResult } from '@/services/folder-service';
import type { ImportFailure, ImportResult } from '@/services/library-service';

const FAILURE_TEXT: Readonly<Record<ImportFailure, (filename: string) => string>> = {
  unsupported: (name) => `“${name}” isn’t a book or comic Kanso can open.`,
  damaged: (name) => `“${name}” is damaged and can’t be opened.`,
  encrypted: (name) => `“${name}” is protected with a password, so Kanso can’t open it.`,
  'no-pages': (name) => `“${name}” doesn’t contain any images.`,
  'too-large': (name) => `“${name}” is too large to open on this device.`,
  unreadable: (name) => `“${name}” couldn’t be read. Try again.`,
  'not-saved': (name) => `“${name}” couldn’t be saved. Check your free storage and try again.`,
};

/** One short text about what happened to the files that were picked. */
export function describeImport(results: readonly ImportResult[]): string {
  const [only] = results;
  if (results.length === 1 && only) {
    if (only.status === 'failed') return FAILURE_TEXT[only.reason](only.filename);
    if (only.status === 'duplicate') return `“${only.book.title}” is already in your library.`;
    if (only.status === 'reconnected') {
      return `Found “${only.book.title}” again. You can go on where you left off.`;
    }
    return `Added “${only.book.title}”.`;
  }

  const added = results.filter(({ status }) => status === 'imported').length;
  const known = results.filter(({ status }) => status === 'duplicate').length;
  const found = results.filter(({ status }) => status === 'reconnected').length;
  const failed = results.flatMap((result) => (result.status === 'failed' ? [result.filename] : []));
  const parts = [];
  if (added > 0) parts.push(`Added ${added} ${added === 1 ? 'book' : 'books'}.`);
  if (found > 0) parts.push(`Found ${found} ${found === 1 ? 'book' : 'books'} again.`);
  if (known > 0) parts.push(`${known} ${known === 1 ? 'was' : 'were'} already in your library.`);
  if (failed.length > 0) parts.push(`Couldn’t add ${failed.join(', ')}.`);
  return parts.join(' ');
}

/** The same about a scan. Files that were already there are the usual case and not worth a word. */
export function describeScan({ results, unavailable, isCapped }: ScanResult): string {
  const news = results.filter(({ status }) => status !== 'duplicate');
  const parts = [news.length === 0 ? 'No new books found.' : describeImport(news)];
  if (unavailable.length > 0) parts.push(`Couldn’t open ${unavailable.join(', ')}.`);
  if (isCapped) parts.push('Some folders have more files than Kanso looks at.');
  return parts.join(' ');
}
