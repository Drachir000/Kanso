import { PHOTO, PLATE } from './images';
import { createSyntheticTtf } from './synthetic-font';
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
  /** Reading direction in the package. Null leaves it out, as many books do. */
  direction?: 'ltr' | 'rtl' | null;
  /** Style sheets by name. Every chapter uses `main.css`, if there is one. */
  styles?: Record<string, string>;
  /** Files in the folder `images` by name. Chapters refer to them with `../images/<name>`. */
  images?: Record<string, Uint8Array>;
  /** Every chapter is one page with a fixed size, like in picture books. */
  fixedPages?: boolean;
  /** Text of every paragraph, after its marker. */
  filler?: string;
  /** Markup of every paragraph, chapter by chapter. Replaces the numbered paragraphs. */
  chapterTexts?: readonly (readonly string[])[];
  /** Raw markup for the `<metadata>` of the package, such as `epub3Series()`. */
  packageMetadata?: string;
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

/** Japanese text with readings that belong to the book itself. */
const JAPANESE_FILLER =
  'その村では、<ruby>転生<rt>てんせい</rt></ruby>した者の話を誰も信じなかった。' +
  '雨の夜、<ruby>灯台<rt>とうだい</rt></ruby>の明かりだけが海を照らし、' +
  '老人は静かに<ruby>物語<rt>ものがたり</rt></ruby>を語り始めた。';

/** Options for a Japanese book with publisher furigana and horizontal lines. */
export const JAPANESE_BOOK = {
  title: '静かな港',
  author: '見本花子',
  language: 'ja',
  filler: JAPANESE_FILLER,
} as const satisfies SyntheticEpubOptions;

/**
 * Options for the same book with vertical lines. Like the usual template for Japanese books, it
 * hides the direction behind an import and also contains rules for horizontal text.
 */
export const VERTICAL_BOOK = {
  ...JAPANESE_BOOK,
  direction: 'rtl',
  styles: {
    'main.css': '@charset "utf-8";\n@import url("style/base.css");\np { margin: 0; }',
    'style/base.css':
      'html { -epub-writing-mode: vertical-rl; writing-mode: vertical-rl; }' +
      '.hltr { -epub-writing-mode: horizontal-tb; writing-mode: horizontal-tb; }',
  },
} as const satisfies SyntheticEpubOptions;

/** How the first chapter of `KANJI_BOOK` starts. Only one word of it comes with a reading. */
const KANJI_SENTENCES = [
  '学校へ行く。',
  '式を行う。',
  '日本語を勉強する。',
  '食べられなかった。',
  '<ruby>転生<rt>てんせい</rt></ruby>して旅立つ。',
  'これはとてもしずかなよるのおはなしです。',
];

/** Options for a Japanese book with words whose reading depends on the sentence. */
export const KANJI_BOOK = {
  ...JAPANESE_BOOK,
  title: '漢字の旅',
  chapterTexts: [
    [...KANJI_SENTENCES, ...Array.from({ length: 24 }, () => JAPANESE_FILLER)],
    Array.from({ length: 24 }, () => JAPANESE_FILLER),
  ],
} as const satisfies SyntheticEpubOptions;

const KANJI_FONT = createSyntheticTtf({ characters: KANJI_BOOK.chapterTexts.flat().join('') });

/**
 * The same with vertical lines. It brings its own font, because not every computer has one for
 * that: in WenQuanYi Zen Hei, for example, kanji have no height, so they all lie on top of each
 * other and cannot be tapped.
 */
export const VERTICAL_KANJI_BOOK = {
  ...VERTICAL_BOOK,
  title: KANJI_BOOK.title,
  chapterTexts: KANJI_BOOK.chapterTexts,
  styles: {
    ...VERTICAL_BOOK.styles,
    'main.css':
      VERTICAL_BOOK.styles['main.css'] +
      "@font-face { font-family: 'Kanso Boxes'; src: url(data:font/ttf;base64," +
      `${Buffer.from(KANJI_FONT).toString('base64')}); }` +
      "html { font-family: 'Kanso Boxes'; }",
  },
} as const satisfies SyntheticEpubOptions;

/** Enough for a page or two, so that places in the same chapter are not all visible at once. */
const QUIET_PAGES = Array.from(
  { length: 14 },
  (_, index) => `[${index + 1}] Nothing happened that day. ${FILLER}`,
);

/** Parts of the text that nobody may see before they have got there. */
export const JURA_SPOILERS = {
  laterInParagraph: 'betrays the village',
  laterInChapter: 'was the traitor all along',
  laterInVolume: 'dies in the snow',
  laterVolume: 'returns as a ghost',
} as const;

/**
 * Three volumes of one story, to be linked into a series by the test. "Veldora" is mentioned
 * twice in the first volume, and twice in the second one before the reader's place, which is the
 * paragraph with "Where is Veldora?". Everything after it is a spoiler. "Al" is a name too, but
 * also a part of other words.
 */
export const JURA_VOLUMES = [
  {
    title: 'Chronicles of Jura Vol. 1',
    chapterTexts: [
      [
        'Half of the lamps were also out.',
        'The cave was dark. Deep below it, the storm dragon Veldora had been asleep for three hundred years. Nobody remembered why. The village above knew only the wind.',
        'その村では、<ruby>転生<rt>てんせい</rt></ruby>したら竜に会うと言われていた。誰も信じなかった。',
        ...QUIET_PAGES,
      ],
      ['A young smith called Al came to the village.', ...QUIET_PAGES],
      ['At dawn, Al heard Veldora laugh for the first time.', ...QUIET_PAGES],
    ],
  },
  {
    title: 'Chronicles of Jura Vol. 2',
    chapterTexts: [
      ['Spring came. Veldora had learned to play chess. He lost every game.', ...QUIET_PAGES],
      [
        'The council met at noon.',
        `“Where is Veldora?” asked the smith. Tomorrow Veldora ${JURA_SPOILERS.laterInParagraph}.`,
        ...QUIET_PAGES,
        `In the end, Veldora ${JURA_SPOILERS.laterInChapter}.`,
      ],
      ['また<ruby>転生<rt>てんせい</rt></ruby>した者が来た。', ...QUIET_PAGES],
      [`Here Veldora ${JURA_SPOILERS.laterInVolume}.`, ...QUIET_PAGES],
    ],
  },
  {
    title: 'Chronicles of Jura Vol. 3',
    chapterTexts: [[`On the first page, Veldora ${JURA_SPOILERS.laterVolume}.`, ...QUIET_PAGES]],
  },
] as const satisfies readonly SyntheticEpubOptions[];

/**
 * Options for a book with images. The first page shows `PLATE` below the heading. Replace
 * `firstChapterExtra` to show an image in another way.
 */
export const ILLUSTRATED_BOOK = {
  images: { [PLATE.name]: PLATE.bytes, [PHOTO.name]: PHOTO.bytes },
  firstChapterExtra: `<div><img src="../images/${PLATE.name}" alt="" style="width: 160px"/></div>`,
} as const satisfies SyntheticEpubOptions;

/** The way of EPUB 3 to name a series. An empty type leaves it out. */
export const epub3Series = (name: string, position: number | string, type = 'series') =>
  `<meta property="belongs-to-collection" id="series">${name}</meta>` +
  (type && `<meta refines="#series" property="collection-type">${type}</meta>`) +
  `<meta refines="#series" property="group-position">${position}</meta>`;

/** The way of Calibre, which older books use, too. */
export const calibreSeries = (name: string, index: number | string) =>
  `<meta name="calibre:series" content="${name}"/><meta name="calibre:series_index" content="${index}"/>`;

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
    chapterTexts,
    chapters = chapterTexts?.length ?? 5,
    paragraphsPerChapter = 30,
    cover: hasCover = true,
    version = 3,
    direction = 'ltr',
    styles = {},
    images = {},
    fixedPages = false,
    filler = FILLER,
    packageMetadata = '',
    chapterHead = '',
    firstChapterExtra = '',
  } = options;

  const numbers = Array.from({ length: chapters }, (_, index) => index + 1);
  const cover = hasCover ? createPng(60, 90, [38, 70, 83]) : null;

  const styleEntries = Object.entries(styles).map(([name, data]): ZipEntry => ({
    name: `OEBPS/styles/${name}`,
    data,
  }));
  const imageEntries = Object.entries(images).map(([name, data]): ZipEntry => ({
    name: `OEBPS/images/${name}`,
    data,
  }));
  const head = [
    chapterHead,
    fixedPages ? '<meta name="viewport" content="width=600, height=900"/>' : '',
    ...('main.css' in styles
      ? ['<link rel="stylesheet" type="text/css" href="../styles/main.css"/>']
      : []),
  ].join('');

  const chapterEntries = numbers.map((chapter): ZipEntry => {
    const texts =
      chapterTexts?.[chapter - 1] ??
      Array.from(
        { length: paragraphsPerChapter },
        (_, index) => `${paragraphMarker(chapter, index + 1)} ${filler}`,
      );
    const paragraphs = texts.map((text, index) => `<p id="p${index + 1}">${text}</p>`);
    const extra = chapter === 1 ? firstChapterExtra : '';
    return {
      name: `OEBPS/text/chapter-${chapter}.xhtml`,
      data: xhtml(
        `Chapter ${chapter}`,
        head,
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
    ...Object.keys(styles).map(
      (name, index) => `<item id="css${index}" href="styles/${name}" media-type="text/css"/>`,
    ),
    ...Object.keys(images).map(
      (name, index) =>
        `<item id="image${index}" href="images/${encodeURI(name)}" media-type="image/${name.endsWith('.png') ? 'png' : 'jpeg'}"/>`,
    ),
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
${fixedPages ? '<meta property="rendition:layout">pre-paginated</meta>' : ''}
${version === 2 && cover ? '<meta name="cover" content="cover"/>' : ''}
${packageMetadata}
</metadata>
<manifest>${manifest.join('\n')}</manifest>
<spine${version === 2 ? ' toc="ncx"' : ''}${direction ? ` page-progression-direction="${direction}"` : ''}>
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
      ...styleEntries,
      ...imageEntries,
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
