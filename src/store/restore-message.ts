import type { RestoreSummary } from '@/services/backup-service';

const count = (amount: number, one: string, many: string): string[] =>
  amount === 0 ? [] : [`${amount} ${amount === 1 ? one : many}`];

/** What has become of a backup, in a sentence or two. */
export function describeRestore(summary: RestoreSummary): string {
  const news = [
    ...count(summary.progress, 'reading position', 'reading positions'),
    ...count(summary.bookmarks, 'bookmark', 'bookmarks'),
    ...count(summary.highlights, 'highlight', 'highlights'),
    ...count(summary.glossary, 'glossary entry', 'glossary entries'),
    ...count(summary.vocab, 'saved word', 'saved words'),
    ...count(summary.sessions, 'reading session', 'reading sessions'),
  ];
  const [first] = news;
  if (first === undefined) return 'Restored. There was nothing new in this backup.';
  if (news.length === 1) return `Restored ${first}.`;
  return `Restored ${news.slice(0, -1).join(', ')} and ${news.at(-1) ?? ''}.`;
}

/** Says which books of the backup are missing, or null if all of them are there. */
export function describeMissingBooks(titles: readonly string[]): string | null {
  const { length } = titles;
  if (length === 0) return null;
  return length === 1
    ? '1 book in this backup isn’t on this device yet.'
    : `${length} books in this backup aren’t on this device yet.`;
}
