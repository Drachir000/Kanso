import { compare } from 'foliate-js/epubcfi.js';
import { describe, expect, it } from 'vitest';
import { compareCfi } from '@/core/cfi';

/** In reading order. */
const ORDERED = [
  'epubcfi(/6/4!)',
  'epubcfi(/6/4!/4/2)',
  'epubcfi(/6/4!/4/2/1:0)',
  'epubcfi(/6/4!/4,/2/1:0,/2/1:9)',
  'epubcfi(/6/4!/4,/2/1:0,/4/1:3)',
  'epubcfi(/6/4[chapter-2]!/4[body]/2/1:12)',
  'epubcfi(/6/4!/4,/2/3:0,/2/3:5)',
  'epubcfi(/6/4!/4/10/1:0)',
  'epubcfi(/6/4[odd^]id^,/9]!/4/12/1:0[text^)with/8])',
  'epubcfi(/6/12!/4/2/1:0)',
];

describe('the order of CFIs', () => {
  const sign = (value: number) => Math.sign(value) + 0;

  it('is the reading order', () => {
    expect([...ORDERED].reverse().sort(compareCfi)).toEqual(ORDERED);
    // Compares numbers, not text: "/10" comes after "/2".
    expect(compareCfi('epubcfi(/6/10!)', 'epubcfi(/6/2!)')).toBeGreaterThan(0);
  });

  it('is the same as in the engine', () => {
    for (const a of ORDERED) {
      for (const b of ORDERED) {
        expect(sign(compareCfi(a, b)), `${a} and ${b}`).toBe(sign(compare(a, b)));
      }
    }
  });

  it('copes with text that is no CFI', () => {
    expect(compareCfi('', '')).toBe(0);
    expect(compareCfi('nonsense', 'epubcfi(/6/4!)')).toBeLessThan(0);
  });
});
