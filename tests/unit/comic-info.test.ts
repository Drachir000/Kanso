import { describe, expect, it } from 'vitest';
import { isComicInfoPath, isExcludedArchiveEntry, parseComicInfoXml } from '@/core/comic-info';
import { createComicInfo, LANTERN_INFO } from '../fixtures/synthetic-comic';

describe('isExcludedArchiveEntry', () => {
  it.each([
    'page1.png',
    'ch01/page2.JPG',
    'ch01/page2.jpeg',
    '第1話/表紙.webp',
    'a.avif',
    'a.gif',
    'Thumbs.db/1.png',
    './page1.png',
    'Vol. 1/1.png',
    'page1.scan.png',
  ])('keeps %s', (path) => {
    expect(isExcludedArchiveEntry(path)).toBe(false);
  });

  it.each([
    'ch01/',
    'ch01.png/',
    '__MACOSX/._page1.png',
    '__MACOSX/page1.png',
    'comic/__macosx/page1.png',
    'ch01/._page1.png',
    '.DS_Store',
    'ch01/.DS_Store',
    '.hidden/page1.png',
    'Thumbs.db',
    'ch01/thumbs.db',
    'desktop.ini',
    'ComicInfo.xml',
    'comicinfo.XML',
    'readme.txt',
    'credits.html',
    'page1',
    'page1.png.txt',
    'png',
    '',
  ])('leaves out %s', (path) => {
    expect(isExcludedArchiveEntry(path)).toBe(true);
  });
});

it('finds ComicInfo.xml in any case and folder', () => {
  expect(isComicInfoPath('ComicInfo.xml')).toBe(true);
  expect(isComicInfoPath('My Comic/comicinfo.XML')).toBe(true);
  expect(isComicInfoPath('__MACOSX/._ComicInfo.xml')).toBe(false);
  expect(isComicInfoPath('__MACOSX/ComicInfo.xml')).toBe(false);
  expect(isComicInfoPath('NotComicInfo.xml')).toBe(false);
});

const parse = (content: string) => parseComicInfoXml(`<ComicInfo>${content}</ComicInfo>`);

describe('parseComicInfoXml', () => {
  it('reads all fields', () => {
    expect(parseComicInfoXml(createComicInfo({ ...LANTERN_INFO, frontCover: 2 }))).toEqual({
      title: 'The Paper Lantern',
      series: 'Lantern & Tide',
      seriesIndex: 2,
      volume: 1,
      writer: 'Mio Kanda',
      penciller: 'Ren Abe',
      author: 'Mio Kanda, Ren Abe',
      languageIso: 'ja',
      direction: 'rtl',
      isManga: true,
      pageCount: 4,
      coverIndex: 2,
    });
  });

  it('leaves missing fields empty', () => {
    const empty = {
      title: '',
      series: '',
      seriesIndex: null,
      volume: null,
      writer: '',
      penciller: '',
      author: '',
      languageIso: '',
      direction: 'auto',
      isManga: null,
      pageCount: null,
      coverIndex: null,
    };
    expect(parse('')).toEqual(empty);
    expect(parseComicInfoXml('<ComicInfo/>')).toEqual(empty);
    expect(parse('<Title/><Series></Series><Number> </Number>')).toEqual(empty);
  });

  it.each([
    ['YesAndRightToLeft', 'rtl', true],
    ['yesandrighttoleft', 'rtl', true],
    ['No', 'ltr', false],
    ['Yes', 'auto', true],
    ['Unknown', 'auto', null],
    ['', 'auto', null],
  ])('understands Manga=%s as %s', (manga, direction, isManga) => {
    expect(parse(`<Manga>${manga}</Manga>`)).toMatchObject({ direction, isManga });
  });

  it.each([
    ['1', 1],
    ['0', 0],
    ['4.5', 4.5],
    ['4,5', 4.5],
    ['012', 12],
    ['7a', 7],
    ['-1', null],
    ['½', null],
    ['extra', null],
  ])('reads the number %s', (text, value) => {
    expect(parse(`<Number>${text}</Number>`)?.seriesIndex).toBe(value);
  });

  it.each([
    ['Mio Kanda', 'Mio Kanda', 'Mio Kanda'],
    ['Mio Kanda, Ren Abe', 'Ren Abe', 'Mio Kanda, Ren Abe'],
    ['', 'Ren Abe', 'Ren Abe'],
    ['Mio Kanda', '', 'Mio Kanda'],
  ])('joins the writer "%s" and the artist "%s"', (writer, penciller, author) => {
    const info = parse(`<Writer>${writer}</Writer><Penciller>${penciller}</Penciller>`);
    expect(info?.author).toBe(author);
  });

  it('decodes entities, CDATA and line breaks', () => {
    expect(parse('<Title>A &amp; B &lt;1&gt; &#12354;&#x3044; &unknown;</Title>')?.title).toBe(
      'A & B <1> あい &unknown;',
    );
    expect(parse('<Title><![CDATA[Fire & <Ice>]]></Title>')?.title).toBe('Fire & <Ice>');
    expect(parse('<Title>\n  Two\n  lines\n</Title>')?.title).toBe('Two lines');
    expect(parse('<Title>&#x110000;&#0;</Title>')?.title).toBe('&#x110000;&#0;');
  });

  it('ignores comments, prefixes and unknown elements', () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE ComicInfo><!-- <Title>No</Title> -->
      <c:ComicInfo xmlns:c="x"><c:Title a="1>2">Yes</c:Title><Other><Title>No</Title></Other>
      </c:ComicInfo>`;
    expect(parseComicInfoXml(xml)?.title).toBe('Yes');
  });

  it('finds the front cover in any notation', () => {
    const cover = (page: string) => parse(`<Pages><Page Image="0"/>${page}</Pages>`)?.coverIndex;
    expect(cover('<Page Image="3" Type="FrontCover" />')).toBe(3);
    expect(cover("<Page Type='frontcover' Image='3'></Page>")).toBe(3);
    expect(cover('<Page Type="FrontCover"/>')).toBeNull();
    expect(cover('<Page Image="-1" Type="FrontCover"/>')).toBeNull();
    expect(cover('<Page Image="3" Type="Story"/>')).toBeNull();
  });

  it('reads what it can from damaged files', () => {
    expect(parseComicInfoXml('<ComicInfo><Title>Cut off</Ti')?.title).toBe('Cut off');
    expect(parse('<Title>Open<Series>B</Series>')?.title).toBe('Open');
    expect(parse('</Wrong><Title>A</Title>')?.title).toBe('A');
  });

  it('returns null for everything else', () => {
    for (const text of ['', 'hello', '<html><Title>A</Title></html>', '<', '<!-- <ComicInfo>']) {
      expect(parseComicInfoXml(text)).toBeNull();
    }
  });

  it.each([
    ['open quotes', `<ComicInfo ${'a="'.repeat(100_000)}`],
    ['opening brackets', '<'.repeat(300_000)],
    ['open comments', `<ComicInfo>${'<!--'.repeat(100_000)}`],
    ['open CDATA', `<ComicInfo>${'<![CDATA['.repeat(50_000)}`],
    ['open elements', `<ComicInfo>${'<a>'.repeat(100_000)}${'</b>'.repeat(100_000)}`],
    ['a long attribute', `<ComicInfo><Page ${'a'.repeat(300_000)}/></ComicInfo>`],
    ['many spaces', `<ComicInfo><Page ${'a '.repeat(100_000)}${' '.repeat(100_000)}/></ComicInfo>`],
    ['entities', `<ComicInfo><Title>${'&a'.repeat(100_000)}</Title></ComicInfo>`],
  ])('is not slowed down by %s', (_, xml) => {
    const start = performance.now();
    parseComicInfoXml(xml);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
