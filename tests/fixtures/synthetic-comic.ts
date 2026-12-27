import { createPng } from './png';
import type { RarFile } from './rar';
import { createZip, type ZipEntry } from './zip';

/** A checkered page with colours and a width of its own, so that no two pages can be confused. */
export const comicPage = (page: number): Uint8Array =>
  createPng(40 + page, 60, (x, y) =>
    (Math.floor(x / 10) + Math.floor(y / 10)) % 2 ? [250, 245, 235] : [page * 50, 90, 160],
  );

/** What `comicPage()` draws, as the engine reports it. */
export const comicPageSize = (page: number) => ({ width: 40 + page, height: 60 });

export interface ComicInfoFields {
  Title?: string;
  Series?: string;
  Number?: string;
  Volume?: string;
  Writer?: string;
  Penciller?: string;
  LanguageISO?: string;
  Manga?: 'Yes' | 'YesAndRightToLeft' | 'No' | 'Unknown';
  PageCount?: number;
  /** Index of the page that is marked as the front cover. */
  frontCover?: number;
}

export function createComicInfo({ frontCover, ...fields }: ComicInfoFields): string {
  const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
  const elements = Object.entries(fields).map(
    ([name, value]) => `  <${name}>${escape(String(value))}</${name}>`,
  );
  const pages =
    frontCover === undefined
      ? []
      : ['  <Pages>', `    <Page Image="${frontCover}" Type="FrontCover" />`, '  </Pages>'];
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<ComicInfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">',
    ...elements,
    ...pages,
    '</ComicInfo>',
  ].join('\n');
}

export const LANTERN_INFO: ComicInfoFields = {
  Title: 'The Paper Lantern',
  Series: 'Lantern & Tide',
  Number: '2',
  Volume: '1',
  Writer: 'Mio Kanda',
  Penciller: 'Ren Abe',
  LanguageISO: 'ja',
  Manga: 'YesAndRightToLeft',
  PageCount: 4,
};

/** Things that programs leave behind in archives. None of them is a page. */
export const JUNK: ZipEntry[] = [
  { name: '__MACOSX/._page1.png', data: 'Mac OS X resource fork' },
  { name: '__MACOSX/ch01/._page2.png', data: 'Mac OS X resource fork' },
  { name: 'ch01/._page2.png', data: 'Mac OS X resource fork' },
  { name: '.DS_Store', data: 'Bud1' },
  { name: 'Thumbs.db', data: 'thumbnails' },
  { name: 'ch01/desktop.ini', data: '[.ShellClassInfo]' },
  { name: 'ch01/fake.jpg', data: '<html>Please visit our website</html>' },
  { name: 'ch01/empty.png', data: '' },
  { name: 'readme.txt', data: 'Hello' },
];

/** In the order in which the pages have to appear. Names sorted as text would mix them up. */
export const PAGE_PATHS = ['cover.png', 'ch01/page2.png', 'ch01/page10.png', 'ch02/page1.png'];

/** The pages of the default comic: `comicPage(1)` is the first one. */
export const comicFiles = (): RarFile[] =>
  PAGE_PATHS.map((path, index) => ({ path, data: comicPage(index + 1) }));

/** The pages in the wrong order, with `ComicInfo.xml` unless it is null. */
export const comicFilesWithInfo = (info: ComicInfoFields | null = LANTERN_INFO): RarFile[] => [
  ...comicFiles().toReversed(),
  ...(info ? [{ path: 'ComicInfo.xml', data: Buffer.from(createComicInfo(info)) }] : []),
];

/** A comic with nested chapters, metadata and junk. Give it any file name, such as `x.cbr`. */
export const createCbz = (info: ComicInfoFields | null = LANTERN_INFO): Uint8Array =>
  createZip([...JUNK, ...comicFilesWithInfo(info).map(({ path, data }) => ({ name: path, data }))]);
