import { createPng } from './png';
import { createZip, type ZipEntry } from './zip';

export interface SyntheticEpubOptions {
  title?: string;
  author?: string;
  language?: string;
  chapters?: number;
  paragraphsPerChapter?: number;
  cover?: boolean;
  /** EPUB 2 uses an NCX table of contents and declares its cover differently. */
  version?: 2 | 3;
  direction?: 'ltr' | 'rtl';
  /** Raw markup for the `<head>` of every chapter, e.g. a script that must never run. */
  chapterHead?: string;
  /** Raw markup placed right after the heading of the first chapter, e.g. links. */
  firstChapterExtra?: string;
}

export interface SyntheticEpub {
  bytes: Uint8Array;
  /** The exact bytes stored as the cover image. */
  cover: Uint8Array | null;
}

const FILLER =
  'The lamp was still burning when the first train passed, and nobody in the house had slept. ' +
  'Rain ran down the window in slow lines while the kettle began to sing.';

const xhtml = (title: string, head: string, body: string) => `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>${title}</title>${head}</head>
<body>${body}</body>
</html>`;

/** Marks every paragraph as `[chapter.paragraph]`, so tests can tell exactly what is visible. */
export const paragraphMarker = (chapter: number, paragraph: number) => `[${chapter}.${paragraph}]`;

/**
 * Builds a complete, valid EPUB in memory. Tests never use real books. The same options always
 * produce the same bytes, and therefore the same file hash.
 *
 * Table of contents: chapter 1 has a nested scene, and chapters from 4 on sit below the
 * unlinked heading "Part Two".
 */
export function createSyntheticEpub(options: SyntheticEpubOptions = {}): SyntheticEpub {
  const {
    title = 'The Quiet Harbour',
    author = 'Ada Example',
    language = 'en',
    chapters = 5,
    paragraphsPerChapter = 30,
    cover: hasCover = true,
    version = 3,
    direction = 'ltr',
    chapterHead = '',
    firstChapterExtra = '',
  } = options;

  const numbers = Array.from({ length: chapters }, (_, index) => index + 1);
  const cover = hasCover ? createPng(60, 90, [38, 70, 83]) : null;

  const chapterEntries = numbers.map((chapter): ZipEntry => {
    const paragraphs = Array.from({ length: paragraphsPerChapter }, (_, index) => {
      const paragraph = index + 1;
      return `<p id="p${paragraph}">${paragraphMarker(chapter, paragraph)} ${FILLER}</p>`;
    });
    const extra = chapter === 1 ? firstChapterExtra : '';
    return {
      name: `OEBPS/text/chapter-${chapter}.xhtml`,
      data: xhtml(
        `Chapter ${chapter}`,
        chapterHead,
        `<h1>Chapter ${chapter}</h1>${extra}${paragraphs.join('\n')}`,
      ),
    };
  });

  const manifest = [
    version === 3
      ? '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
      : '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    ...(cover
      ? [
          `<item id="cover" href="images/cover.png" media-type="image/png"${version === 3 ? ' properties="cover-image"' : ''}/>`,
        ]
      : []),
    ...numbers.map(
      (n) => `<item id="c${n}" href="text/chapter-${n}.xhtml" media-type="application/xhtml+xml"/>`,
    ),
  ];

  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="${version}.0" unique-identifier="id">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="id">urn:kanso:synthetic</dc:identifier>
<dc:title>${title}</dc:title>
<dc:creator>${author}</dc:creator>
<dc:language>${language}</dc:language>
${version === 3 ? '<meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>' : ''}
${version === 2 && cover ? '<meta name="cover" content="cover"/>' : ''}
</metadata>
<manifest>${manifest.join('\n')}</manifest>
<spine${version === 2 ? ' toc="ncx"' : ''} page-progression-direction="${direction}">
${numbers.map((n) => `<itemref idref="c${n}"/>`).join('')}
</spine>
</package>`;

  return {
    cover,
    bytes: createZip([
      { name: 'mimetype', data: 'application/epub+zip', stored: true },
      {
        name: 'META-INF/container.xml',
        data: `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`,
      },
      { name: 'OEBPS/content.opf', data: opf },
      version === 3
        ? { name: 'OEBPS/nav.xhtml', data: navDocument(numbers) }
        : { name: 'OEBPS/toc.ncx', data: ncxDocument(numbers) },
      ...(cover ? [{ name: 'OEBPS/images/cover.png', data: cover, stored: true }] : []),
      ...chapterEntries,
    ]),
  };
}

function navDocument(chapters: readonly number[]): string {
  const link = (n: number, nested = '') =>
    `<li><a href="text/chapter-${n}.xhtml">Chapter ${n}</a>${nested}</li>`;
  const scene = '<ol><li><a href="text/chapter-1.xhtml#p20">The Letter</a></li></ol>';
  const partOne = chapters.filter((n) => n < 4).map((n) => link(n, n === 1 ? scene : ''));
  const partTwo = chapters.filter((n) => n >= 4).map((n) => link(n));
  const heading = partTwo.length
    ? `<li><span>Part Two</span><ol>${partTwo.join('')}</ol></li>`
    : '';
  return xhtml(
    'Contents',
    '',
    `<nav epub:type="toc"><h1>Contents</h1><ol>${partOne.join('')}${heading}</ol></nav>`,
  );
}

function ncxDocument(chapters: readonly number[]): string {
  const points = chapters.map(
    (n) =>
      `<navPoint id="n${n}" playOrder="${n}"><navLabel><text>Chapter ${n}</text></navLabel><content src="text/chapter-${n}.xhtml"/></navPoint>`,
  );
  return `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head/><docTitle><text>Contents</text></docTitle><navMap>${points.join('')}</navMap></ncx>`;
}
