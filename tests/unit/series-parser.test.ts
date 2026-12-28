import { describe, expect, it } from 'vitest';
import {
  compareVolumes,
  detectSeriesInfo,
  normalizeSeriesKey,
  parseVolumeName,
  renumberVolumes,
  type EpubCollection,
  type SeriesSource,
} from '@/core/series-parser';

const source = (more: Partial<SeriesSource>): SeriesSource => ({
  title: 'Untitled',
  filename: null,
  ...more,
});
const epub = (collections: EpubCollection[], calibre: [string, string] | null = null) => ({
  epub: { collections, calibre: calibre && { name: calibre[0], index: calibre[1] } },
});
const collection = (name: string, type: string, position: string) => ({ name, type, position });

describe('metadata of an EPUB', () => {
  it.each([
    ['a typed series', [collection('Slime', 'series', '3')], null, 'Slime', 3],
    ['a fractional position', [collection('Slime', 'series', '4.5')], null, 'Slime', 4.5],
    [
      'a position with several levels',
      [collection('Slime', 'series', '2.2.1')],
      null,
      'Slime',
      2.2,
    ],
    ['a type in capitals', [collection(' Slime \n Tales ', 'Series', '1')], null, 'Slime Tales', 1],
    ['an untyped collection with a position', [collection('Slime', '', '2')], null, 'Slime', 2],
    ['Calibre', [], ['Slime', '7.0'], 'Slime', 7],
    ['a series without a number', [collection('Slime', 'series', '')], null, 'Slime', null],
    [
      'the series with a number, if there are several',
      [collection('Fantasy', 'series', ''), collection('Slime', 'series', '3')],
      null,
      'Slime',
      3,
    ],
    [
      'the EPUB 3 series before the one of Calibre',
      [collection('Slime', 'series', '3')],
      ['Other', '9'],
      'Slime',
      3,
    ],
    [
      'Calibre before an untyped collection',
      [collection('Bestsellers', '', '1')],
      ['Slime', '3'],
      'Slime',
      3,
    ],
  ] as [string, EpubCollection[], [string, string] | null, string, number | null][])(
    'reads %s',
    (_, collections, calibre, name, index) => {
      expect(detectSeriesInfo(source(epub(collections, calibre)))).toEqual({
        name,
        index,
        isCertain: true,
      });
    },
  );

  it.each([
    ['a set', [collection('Complete Works', 'set', '1')]],
    ['an untyped collection without a position', [collection('Bestsellers', '', '')]],
    ['a series without a name', [collection(' ', 'series', '1')]],
  ])('ignores %s', (_, collections) => {
    expect(detectSeriesInfo(source(epub(collections)))).toBeNull();
  });
});

describe('ComicInfo.xml', () => {
  const comic = (series: string, seriesIndex: number | null, volume: number | null) =>
    detectSeriesInfo(source({ comicInfo: { series, seriesIndex, volume } }));

  it('uses the number, and the volume only without one', () => {
    expect(comic('Tide', 2, 1)).toEqual({ name: 'Tide', index: 2, isCertain: true });
    expect(comic('Tide', 0, 1)?.index).toBe(0);
    expect(comic('Tide', null, 4)?.index).toBe(4);
    expect(comic('Tide', null, null)?.index).toBeNull();
    expect(comic('', 3, null)).toBeNull();
  });

  it('does not take the year of the first issue for a volume', () => {
    expect(comic('Tide', null, 2019)?.index).toBeNull();
  });
});

describe('names of files and titles', () => {
  it.each([
    ['Slime Vol. 03', 'Slime', 3],
    ['Slime, Vol. 3', 'Slime', 3],
    ['Slime Vol.3', 'Slime', 3],
    ['Slime - Volume 12', 'Slime', 12],
    ['Slime VOLUME 12: The Return', 'Slime', 12],
    ['Slime v3', 'Slime', 3],
    ['Slime v03 (2024) (Digital) (danke-Empire)', 'Slime', 3],
    ['Slime_v03_[Digital]', 'Slime', 3],
    ['Slime Vol. 4.5', 'Slime', 4.5],
    ['Slime #12', 'Slime', 12],
    ['Slime, Book 2', 'Slime', 2],
    ['Slime: Part 4', 'Slime', 4],
    ['Naruto Band 3', 'Naruto', 3],
    ['Naruto Bd. 12', 'Naruto', 12],
    ['Slime Vol. 3 (Light Novel)', 'Slime', 3],
    ['Slime (Vol. 3)', 'Slime', 3],
    ['Slime (Book 2)', 'Slime', 2],
    ['[Some Group] Slime v03 [Digital]', 'Slime', 3],
    ['86 Vol. 3', '86', 3],
    ['The Final Empire (Mistborn, #1)', 'Mistborn', 1],
    ['The Final Empire (Mistborn, Book 1)', 'Mistborn', 1],
    ['転生したらスライムだった件 第3巻', '転生したらスライムだった件', 3],
    ['転生したらスライムだった件 第０３巻', '転生したらスライムだった件', 3],
    ['転生したらスライムだった件第12巻 特装版', '転生したらスライムだった件', 12],
    ['転生したらスライムだった件 12巻', '転生したらスライムだった件', 12],
    ['転生したらスライムだった件（３）', '転生したらスライムだった件', 3],
    ['転生したらスライムだった件（3）', '転生したらスライムだった件', 3],
    ['Ｓｌｉｍｅ　Ｖｏｌ．３', 'Slime', 3],
    ['Slime [03]', 'Slime', 3],
    ['Slime Vol. 3.epub', 'Slime', 3],
  ])('%j is certain', (name, series, index) => {
    expect(parseVolumeName(name)).toEqual({ name: series, index, isCertain: true });
  });

  it.each([
    ['Slime 3', 'Slime', 3],
    ['Slime - 003', 'Slime', 3],
    ['Slime 03 (2024) [Digital]', 'Slime', 3],
    ['Slime 4.5', 'Slime', 4.5],
    ['Mistborn Book 2', 'Mistborn', 2],
    ['Fahrenheit 451', 'Fahrenheit', 451],
    // The second download of the same file has such a name, too.
    ['Dune (1)', 'Dune', 1],
    ['【推しの子】 3', '【推しの子】', 3],
  ])('%j may be a volume', (name, series, index) => {
    expect(parseVolumeName(name)).toEqual({ name: series, index, isCertain: false });
  });

  it.each([
    '1984',
    '2001',
    '1984 (2024)',
    '2001: A Space Odyssey',
    'Blade Runner 2049',
    'Catch-22',
    'The Quiet Harbour',
    'Revolution',
    'The Revolver v',
    'Vol. 3',
    'Band 3',
    'Vol. #3',
    'Band 3: Die Rückkehr',
    '[Digital] (2024)',
    '86',
    '12 3',
    '3月のライオン',
    '',
  ])('%j is no volume', (name) => {
    expect(parseVolumeName(name)).toBeNull();
  });

  it('prefers the title, unless the name of the file is clearer', () => {
    const detect = (title: string, filename: string | null) =>
      detectSeriesInfo({ title, filename });
    expect(detect('Slime Vol. 2', 'Tide v9.epub')).toMatchObject({ name: 'Slime', index: 2 });
    expect(detect('The Paper Lantern', 'Tide v02.cbz')).toMatchObject({ name: 'Tide', index: 2 });
    expect(detect('Slime 3', 'Tide v02.cbz')).toMatchObject({ name: 'Tide', isCertain: true });
    expect(detect('Slime 3', 'a.cbz')).toMatchObject({ name: 'Slime', isCertain: false });
    expect(detect('The Paper Lantern', null)).toBeNull();
  });
});

describe('the order of the sources', () => {
  const misleading = { title: 'Wrong Vol. 9', filename: 'Wrong v9.epub' };

  it('metadata of an EPUB beats names', () => {
    const info = detectSeriesInfo({
      ...misleading,
      ...epub([collection('Slime', 'series', '3')]),
    });
    expect(info).toEqual({ name: 'Slime', index: 3, isCertain: true });
  });

  it('ComicInfo.xml beats names', () => {
    const comicInfo = { series: 'Slime', seriesIndex: 3, volume: null };
    expect(detectSeriesInfo({ ...misleading, comicInfo })).toMatchObject({
      name: 'Slime',
      index: 3,
    });
  });

  it('takes a missing number from a name, but no doubtful one of another series', () => {
    const detect = (title: string) =>
      detectSeriesInfo({
        title,
        filename: null,
        comicInfo: { series: 'Slime', seriesIndex: null, volume: null },
      });
    expect(detect('The Return, Vol. 4')).toMatchObject({ name: 'Slime', index: 4 });
    expect(detect('SLIME 4')).toMatchObject({ name: 'Slime', index: 4, isCertain: true });
    expect(detect('Fahrenheit 451')).toMatchObject({ name: 'Slime', index: null });
  });
});

describe('normalizeSeriesKey', () => {
  it.each([
    ['Slime', 'slime'],
    ['Re:Zero ', 'Re:Zero'],
    ['Re: Zero', 'RE ZERO'],
    ['Ｓｌｉｍｅ', 'slime'],
    ['Lantern & Tide', 'Lantern  &  Tide'],
    ['【推しの子】', '推しの子'],
  ])('%j and %j are the same', (a, b) => {
    expect(normalizeSeriesKey(a)).toBe(normalizeSeriesKey(b));
  });

  it.each([
    ['Slime', 'Slime Diaries'],
    ['ハハ', 'ババ'],
    ['!!!', '???'],
  ])('%j and %j are not', (a, b) => {
    expect(normalizeSeriesKey(a)).not.toBe(normalizeSeriesKey(b));
  });
});

describe('the order of volumes', () => {
  it('goes by number, then by title, and puts books without a number last', () => {
    const volumes = [
      { seriesIndex: null, sortTitle: 'extra 10' },
      { seriesIndex: 10, sortTitle: 'a' },
      { seriesIndex: null, sortTitle: 'extra 2' },
      { seriesIndex: 2, sortTitle: 'b' },
      { seriesIndex: 2.5, sortTitle: 'a' },
      { seriesIndex: 2, sortTitle: 'a' },
    ];
    const order = volumes.sort(compareVolumes).map((v) => `${v.seriesIndex ?? '-'} ${v.sortTitle}`);
    expect(order).toEqual(['2 a', '2 b', '2.5 a', '10 a', '- extra 2', '- extra 10']);
  });

  it('keeps the numbers when volumes trade places', () => {
    expect(renumberVolumes([5, 3, 4])).toEqual([3, 4, 5]);
    expect(renumberVolumes([10, 2.5])).toEqual([2.5, 10]);
  });

  it('counts from 1 if numbers are missing or not unique', () => {
    expect(renumberVolumes([5, null, 4])).toEqual([1, 2, 3]);
    expect(renumberVolumes([2, 2, 3])).toEqual([1, 2, 3]);
    expect(renumberVolumes([])).toEqual([]);
  });
});
