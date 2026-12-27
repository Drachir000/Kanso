/** What a comic says about itself in `ComicInfo.xml`. Missing texts are empty, missing numbers null. */
export interface ComicInfo {
  title: string;
  series: string;
  /** Position in the series. May be fractional, such as 4.5 for a side story. */
  seriesIndex: number | null;
  volume: number | null;
  writer: string;
  penciller: string;
  /** Writer and artist, or the one that is known. */
  author: string;
  /** Such as `ja` or `en-US`. */
  languageIso: string;
  /** `auto` if the file does not say. */
  direction: 'rtl' | 'ltr' | 'auto';
  /** Null if the file does not say. Some mangas were flipped, so this is no direction yet. */
  isManga: boolean | null;
  pageCount: number | null;
  /** Which page is the front cover, counted from 0. */
  coverIndex: number | null;
}

const PAGE_EXTENSION = /\.(?:jpe?g|jpe|jfif|png|webp|avif|gif)$/i;
const JUNK_FILES = ['thumbs.db', 'desktop.ini', 'comicinfo.xml'];
const COMIC_INFO = 'comicinfo.xml';

const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

export const isComicInfoPath = (path: string): boolean =>
  fileName(path).toLowerCase() === COMIC_INFO && !hasHiddenPart(path);

/** True for everything in an archive that cannot be a page, judging by its name. */
export function isExcludedArchiveEntry(path: string): boolean {
  return (
    path.endsWith('/') ||
    hasHiddenPart(path) ||
    JUNK_FILES.includes(fileName(path).toLowerCase()) ||
    !PAGE_EXTENSION.test(path)
  );
}

/** macOS adds a hidden twin like `__MACOSX/._page1.jpg` for every file, which is no image. */
const hasHiddenPart = (path: string) =>
  path
    .split('/')
    .some(
      (part) =>
        part.toUpperCase() === '__MACOSX' ||
        (part.startsWith('.') && part !== '.' && part !== '..'),
    );

/** Reads `ComicInfo.xml`. Null if it is something else. Damaged files give what can be read. */
export function parseComicInfoXml(xml: string): ComicInfo | null {
  const document = readElements(xml);
  if (!document) return null;
  const { texts, pages } = document;
  const text = (name: string) => texts.get(name) ?? '';
  const writer = text('writer');
  const penciller = text('penciller');

  return {
    title: text('title'),
    series: text('series'),
    seriesIndex: parseNumber(text('number')),
    volume: parseNumber(text('volume')),
    writer,
    penciller,
    author: joinNames(writer, penciller) || text('author'),
    languageIso: text('languageiso'),
    direction: parseDirection(text('manga')),
    isManga: parseIsManga(text('manga')),
    pageCount: parseNumber(text('pagecount')),
    coverIndex: findCover(pages),
  };
}

/** `Yes` only says that it is a manga. Those that were flipped for the West read from the left. */
function parseDirection(manga: string): ComicInfo['direction'] {
  switch (manga.toLowerCase()) {
    case 'yesandrighttoleft':
      return 'rtl';
    case 'no':
      return 'ltr';
    default:
      return 'auto';
  }
}

function parseIsManga(manga: string): boolean | null {
  const value = manga.toLowerCase();
  return value.startsWith('yes') ? true : value === 'no' ? false : null;
}

/** Programs write -1 for "unknown". */
function parseNumber(text: string): number | null {
  const [match] = /^\d+(?:[.,]\d+)?/.exec(text) ?? [];
  return match === undefined ? null : Number(match.replace(',', '.'));
}

/** Both fields hold a list. Many artists write their own stories. */
function joinNames(...lists: string[]): string {
  const names = lists.flatMap((list) => list.split(',')).map((name) => name.trim());
  return [...new Set(names)].filter((name) => name !== '').join(', ');
}

function findCover(pages: readonly Map<string, string>[]): number | null {
  const cover = pages.find((page) => page.get('type')?.toLowerCase() === 'frontcover');
  return parseNumber(cover?.get('image') ?? '');
}

/*
 * A small XML reader. `DOMParser` does not exist in workers. It only has to understand one flat
 * list of elements with text, plus the attributes of <Page>. It reads every character once, since
 * one large regular expression would take hours for a file that was made to be slow.
 */

/** Real files have three levels. */
const MAX_DEPTH = 20;
/** Starts only at the beginning of a name, for the same reason. */
const ATTRIBUTES = /(?<![^\s=/])([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

type Token = { text: string } | { tag: string };

function* readTokens(xml: string): Generator<Token> {
  let position = 0;
  while (position < xml.length) {
    if (xml[position] !== '<') {
      const end = xml.indexOf('<', position);
      const next = end < 0 ? xml.length : end;
      yield { text: decodeEntities(xml.slice(position, next)) };
      position = next;
      continue;
    }
    const [opening, closing] = sectionAt(xml, position);
    const start = position + opening.length;
    const end = closing === '>' ? findTagEnd(xml, start) : xml.indexOf(closing, start);
    // The rest is cut off.
    if (end < 0) return;
    if (opening === CDATA) yield { text: xml.slice(start, end) };
    if (opening === '<') yield { tag: xml.slice(start, end) };
    position = end + closing.length;
  }
}

const CDATA = '<![CDATA[';

function sectionAt(xml: string, position: number): [opening: string, closing: string] {
  if (xml.startsWith('<!--', position)) return ['<!--', '-->'];
  if (xml.startsWith(CDATA, position)) return [CDATA, ']]>'];
  if (xml.startsWith('<!', position)) return ['<!', '>'];
  if (xml.startsWith('<?', position)) return ['<?', '>'];
  return ['<', '>'];
}

/** The next `>` that is not part of a value in quotes. */
function findTagEnd(xml: string, start: number): number {
  let quote: string | null = null;
  for (let position = start; position < xml.length; position += 1) {
    const char = xml[position];
    if (quote !== null) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '>') {
      return position;
    }
  }
  return -1;
}

const localName = (name: string) => name.slice(name.indexOf(':') + 1).toLowerCase();

function readElements(xml: string) {
  /** Text of the elements directly below the root, by name in lower case. */
  const texts = new Map<string, string>();
  const pages: Map<string, string>[] = [];
  const open: string[] = [];
  let isComicInfo = false;

  for (const token of readTokens(xml)) {
    if ('text' in token) {
      const [, field] = open;
      if (field && open.length === 2) texts.set(field, (texts.get(field) ?? '') + token.text);
      continue;
    }

    const { tag } = token;
    const name = localName(/^\/?([^\s/]+)/.exec(tag)?.[1] ?? '');
    if (tag.startsWith('/')) {
      // Also closes elements that somebody forgot to close.
      const depth = open.lastIndexOf(name);
      if (depth >= 0) open.length = depth;
      continue;
    }
    if (open.length === 0) {
      if (name !== 'comicinfo') return null;
      isComicInfo = true;
    }
    if (name === 'page') pages.push(readAttributes(tag));
    if (!tag.endsWith('/')) open.push(name);
    if (open.length > MAX_DEPTH) break;
  }
  for (const [name, text] of texts) texts.set(name, text.replace(/\s+/g, ' ').trim());
  return isComicInfo ? { texts, pages } : null;
}

function readAttributes(tag: string): Map<string, string> {
  return new Map(
    Array.from(tag.matchAll(ATTRIBUTES), ([, name = '', double, single]) => [
      localName(name),
      decodeEntities(double ?? single ?? ''),
    ]),
  );
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (match, decimal, hex, name) => {
    if (name !== undefined) return ENTITIES[name as string] ?? match;
    const code = decimal ? Number(decimal) : parseInt(hex as string, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}
