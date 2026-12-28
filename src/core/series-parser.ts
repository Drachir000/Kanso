import { titleFromFilename } from './book-text';
import type { ComicInfo } from './comic-info';
import { naturalCompare } from './natural-sort';

/*
 * Finds out which series a book belongs to. What a book says about itself comes first, and its name
 * is only the last resort, because names can be misleading: "Fahrenheit 451" is no volume 451.
 */

/** A group of books that an EPUB says it belongs to. Missing texts are empty. */
export interface EpubCollection {
  name: string;
  /** Such as `series` or `set`. */
  type: string;
  /** Such as `2` or `2.5`. */
  position: string;
}

/** Everything in the package of an EPUB that may name a series. */
export interface EpubSeriesMetadata {
  collections: readonly EpubCollection[];
  calibre: { name: string; index: string } | null;
}

export interface SeriesSource {
  title: string;
  /** Null if nobody knows any more what the file was called. */
  filename: string | null;
  epub?: EpubSeriesMetadata | null;
  comicInfo?: Pick<ComicInfo, 'series' | 'seriesIndex' | 'volume'> | null;
}

export interface SeriesInfo {
  name: string;
  /** May be fractional. Null if there is a series, but no number. */
  index: number | null;
  /** False if the number may just as well be a part of the title. */
  isCertain: boolean;
}

/** The series of a book, or null if nothing points to one. */
export function detectSeriesInfo(source: SeriesSource): SeriesInfo | null {
  const named = findInNames(source);
  const declared = readEpubSeries(source.epub) ?? readComicSeries(source.comicInfo);
  if (!declared) return named;

  // Many files name their series but forget the number.
  const isSameSeries =
    named !== null && normalizeSeriesKey(named.name) === normalizeSeriesKey(declared.name);
  const fallback = named?.isCertain || isSameSeries ? named.index : null;
  return { name: declared.name, index: declared.index ?? fallback, isCertain: true };
}

type Declared = Pick<SeriesInfo, 'name' | 'index'>;

function readEpubSeries(epub: EpubSeriesMetadata | null | undefined): Declared | null {
  if (!epub) return null;
  const collections = epub.collections
    .map(({ name, type, position }) => ({
      name: collapse(name),
      type: type.trim().toLowerCase(),
      index: parseIndex(position),
    }))
    .filter(({ name }) => name !== '');
  const typed = collections.filter(({ type }) => type === 'series');
  const calibre = epub.calibre && {
    name: collapse(epub.calibre.name),
    index: parseIndex(epub.calibre.index),
  };
  return (
    typed.find(({ index }) => index !== null) ??
    typed[0] ??
    (calibre?.name ? calibre : null) ??
    // Without a type, only a position tells a series from any other collection.
    collections.find(({ type, index }) => type === '' && index !== null) ??
    null
  );
}

/** Some programs write the year in which a series began into `<Volume>`. */
const FIRST_YEAR = 1900;

function readComicSeries(info: SeriesSource['comicInfo']): Declared | null {
  const name = collapse(info?.series ?? '');
  if (!info || name === '') return null;
  const volume = info.volume !== null && info.volume < FIRST_YEAR ? info.volume : null;
  return { name, index: info.seriesIndex ?? volume };
}

function parseIndex(text: string): number | null {
  // Positions such as "2.2.1" are allowed, but only their start is a number.
  const [match] = /^\d+(?:\.\d+)?/.exec(text.trim()) ?? [];
  return match === undefined ? null : Number(match);
}

function findInNames({ title, filename }: SeriesSource): SeriesInfo | null {
  const found = [title, filename === null ? '' : titleFromFilename(filename)]
    .map(parseVolumeName)
    .filter((info) => info !== null);
  return found.find(({ isCertain }) => isCertain) ?? found[0] ?? null;
}

const NUMBER = String.raw`(\d{1,4}(?:\.\d{1,2})?)(?![\dA-Za-z])`;
const WORD_START = String.raw`(?<![\p{L}\p{N}])`;

/** What a volume number looks like, the clearest signs first. */
const MARKERS: readonly { pattern: RegExp; isCertain: boolean }[] = [
  { pattern: new RegExp(String.raw`第\s*(\d{1,4}(?:\.\d{1,2})?)\s*[巻卷]`, 'u'), isCertain: true },
  { pattern: new RegExp(String.raw`(\d{1,4}(?:\.\d{1,2})?)\s*[巻卷]`, 'u'), isCertain: true },
  {
    pattern: new RegExp(String.raw`${WORD_START}(?:volume|vol|band|bd)\.?\s*${NUMBER}`, 'iu'),
    isCertain: true,
  },
  { pattern: new RegExp(String.raw`${WORD_START}v\.?${NUMBER}`, 'iu'), isCertain: true },
  { pattern: new RegExp(String.raw`#\s*${NUMBER}`, 'u'), isCertain: true },
  // "Mistborn, Book 2", but not "The Jungle Book 2".
  {
    pattern: new RegExp(String.raw`[,:;–—-]\s*(?:book|part|buch|teil)\s+${NUMBER}`, 'iu'),
    isCertain: true,
  },
  { pattern: /\[(\d{1,3}(?:\.\d{1,2})?)\]$/u, isCertain: true },
  {
    pattern: new RegExp(String.raw`${WORD_START}(?:book|part|buch|teil)\s+${NUMBER}`, 'iu'),
    isCertain: false,
  },
  // Browsers add this to the second download of a file as well.
  { pattern: /\((\d{1,3}(?:\.\d{1,2})?)\)$/u, isCertain: false },
  // Four digits are a year, and "Catch-22" has no space before its number.
  { pattern: /(?<=\s)(\d{1,3}(?:\.\d{1,2})?)$/u, isCertain: false },
];

/** "Vol. 3" alone does not say of what. */
const MARKER_WORD = /^(?:volume|vol|v|band|bd|book|part|buch|teil)\.?$/i;

const BRACKETS = /\[([^[\]]*)\]|\(([^()]*)\)|\{([^{}]*)\}/g;
const ONLY_NUMBER = /^\d{1,3}(?:\.\d{1,2})?$/;
const BOOK_FILE = /\.(?:epub|cbz|cbr|cb7|mobi|azw3|fb2)$/i;

/** Splits a name such as `Slime Vol. 03 [Digital]` into the series and the number. */
export function parseVolumeName(name: string): SeriesInfo | null {
  const text = collapse(
    name
      // Japanese titles often end like this. Normalizing makes it look like "(3)".
      .replace(/（\s*([\d０-９.．]{1,5})\s*）/g, ' #$1 ')
      .normalize('NFKC')
      .replaceAll('_', ' ')
      .replace(BOOK_FILE, ''),
  );

  // "The Final Empire (Mistborn, #1)" names the series in brackets.
  for (const [, square, round, curly] of text.matchAll(BRACKETS)) {
    const inside = findMarker(collapse(square ?? round ?? curly ?? ''));
    if (inside?.isCertain) return inside;
  }

  const withoutJunk = text.replace(BRACKETS, (group, ...parts: (string | undefined)[]) => {
    const inside = collapse(parts.slice(0, 3).find((part) => part !== undefined) ?? '');
    if (ONLY_NUMBER.test(inside)) return ` ${group} `;
    // "(Vol. 3)" is a number, "(2024)" and "[Digital]" are not.
    return MARKERS.some(({ pattern }) => pattern.test(`, ${inside}`)) ? `, ${inside} ` : ' ';
  });
  return findMarker(collapse(withoutJunk));
}

function findMarker(text: string): SeriesInfo | null {
  for (const { pattern, isCertain } of MARKERS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const name = cleanName(text.slice(0, match.index));
    // "86 Vol. 3" is fine, but "86 3" says nothing.
    if (!(isCertain ? /[\p{L}\p{N}]/u : /\p{L}/u).test(name) || MARKER_WORD.test(name)) continue;
    return { name, index: Number(match[1]), isCertain };
  }
  return null;
}

/** Without what connected the name to its number. */
const cleanName = (text: string) =>
  collapse(text)
    .replace(/[\s,:;|~–—([-]+$/u, '')
    .replace(/^[\s,:;|~–—-]+/u, '');

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * Two names with the same key mean the same series. Ignores case, width, spaces and punctuation.
 */
export function normalizeSeriesKey(name: string): string {
  const plain = collapse(name.normalize('NFKC').toLowerCase());
  return plain.replace(/[^\p{L}\p{M}\p{N}]+/gu, '') || plain;
}

interface Volume {
  seriesIndex: number | null;
  sortTitle: string;
}

/** The order of a series: by number, then by title. Books without a number come last. */
export function compareVolumes(a: Volume, b: Volume): number {
  if (a.seriesIndex !== b.seriesIndex) {
    if (a.seriesIndex === null) return 1;
    if (b.seriesIndex === null) return -1;
    return a.seriesIndex - b.seriesIndex;
  }
  return naturalCompare(a.sortTitle, b.sortTitle);
}

/**
 * New numbers for volumes that were put into another order. Takes their numbers before that, in the
 * new order. Whoever only has the volumes 3 to 5 keeps these numbers, so that volume 6 still fits
 * behind them. If numbers are missing or not unique, the volumes are counted from 1.
 */
export function renumberVolumes(before: readonly (number | null)[]): number[] {
  const known = before.filter((index) => index !== null);
  const isUsable = known.length === before.length && new Set(known).size === before.length;
  return isUsable ? known.sort((a, b) => a - b) : before.map((_, position) => position + 1);
}
