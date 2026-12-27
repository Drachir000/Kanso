import { describe, expect, it } from 'vitest';
import { inspectFont } from '@/core/font-file';
import {
  createSyntheticOtf,
  createSyntheticTtf,
  createSyntheticWoff2,
} from '../fixtures/synthetic-font';

const withStart = (bytes: Uint8Array, start: string) => {
  const copy = bytes.slice();
  copy.set(Buffer.from(start, 'latin1'));
  return copy;
};

describe('inspectFont', () => {
  it('recognizes fonts by their content', () => {
    expect(inspectFont(createSyntheticTtf())).toEqual({ format: 'ttf', isVariable: false });
    expect(inspectFont(createSyntheticOtf())).toEqual({ format: 'otf', isVariable: false });
    expect(inspectFont(createSyntheticWoff2())).toEqual({ format: 'woff2', isVariable: false });
    expect(inspectFont(withStart(createSyntheticTtf(), 'true'))?.format).toBe('ttf');
  });

  it('knows whether a font has all weights', () => {
    expect(inspectFont(createSyntheticTtf({ variable: true }))?.isVariable).toBe(true);
    expect(inspectFont(createSyntheticWoff2({ variable: true }))?.isVariable).toBe(true);
  });

  it('works on a part of a larger buffer', () => {
    const font = createSyntheticTtf();
    const buffer = new Uint8Array(font.length + 7);
    buffer.set(font, 7);
    expect(inspectFont(buffer.subarray(7))?.format).toBe('ttf');
  });

  it('rejects everything else', () => {
    const ttf = createSyntheticTtf();
    for (const bytes of [
      new Uint8Array(),
      new Uint8Array([0, 1, 0, 0]),
      new TextEncoder().encode('<html>Not a font</html>'),
      new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]),
      withStart(ttf, 'ttcf'),
      withStart(ttf, 'wOFF'),
    ]) {
      expect(inspectFont(bytes)).toBeNull();
    }
  });

  it('rejects files that are cut off, wherever that is', () => {
    for (const font of [createSyntheticTtf(), createSyntheticWoff2()]) {
      for (let length = 0; length < font.length - 3; length += 1) {
        expect(inspectFont(font.subarray(0, length))).toBeNull();
      }
    }
  });
});
