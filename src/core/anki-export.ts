import type { SavedVocab } from './types';

/** What ends up on a card. */
export type VocabCard = Pick<
  SavedVocab,
  'word' | 'reading' | 'meaning' | 'contextSentence' | 'bookTitle'
>;

const COLUMNS = ['Word', 'Reading', 'Meaning', 'Context Sentence', 'Book'];

const fieldsOf = ({ word, reading, meaning, contextSentence, bookTitle }: VocabCard) => [
  word,
  reading,
  meaning,
  contextSentence,
  bookTitle,
];

const quote = (field: string) => `"${field.replaceAll('"', '""')}"`;

/** Tabs and line breaks separate fields and cards. A `#` at the start would be an instruction. */
function toTsvField(field: string): string {
  const line = field.replace(/\s+/g, ' ').trim();
  return line.includes('"') || line.startsWith('#') ? quote(line) : line;
}

/**
 * A text file for Anki's import. The lines at its start are for Anki and never become a card: they
 * name the columns, and say that `<` in a text is no formatting.
 */
export function exportVocabToAnkiTsv(items: readonly VocabCard[]): string {
  const lines = [
    '#separator:tab',
    '#html:false',
    `#columns:${COLUMNS.join('\t')}`,
    ...items.map((item) => fieldsOf(item).map(toTsvField).join('\t')),
  ];
  return `${lines.join('\n')}\n`;
}

const toCsvField = (field: string) => (/[",\r\n]/.test(field) ? quote(field) : field);

/** A table for spreadsheets, as described in RFC 4180. */
export function exportVocabToCsv(items: readonly VocabCard[]): string {
  return [COLUMNS, ...items.map(fieldsOf)]
    .map((fields) => `${fields.map(toCsvField).join(',')}\r\n`)
    .join('');
}
