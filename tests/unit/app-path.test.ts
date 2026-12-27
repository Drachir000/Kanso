import { describe, expect, it } from 'vitest';
import { normalizeAppPath } from '@/core/app-path';

describe('normalizeAppPath', () => {
  it.each([
    ['covers/a.jpg', 'covers/a.jpg'],
    ['./covers//a.jpg', 'covers/a.jpg'],
    ['covers\\a.jpg', 'covers/a.jpg'],
    ['本/転生 01.epub', '本/転生 01.epub'],
    ['notes..txt', 'notes..txt'],
  ])('normalises %j to %j', (input, expected) => {
    expect(normalizeAppPath(input)).toBe(expected);
  });

  it.each([
    '',
    '.',
    '/etc/passwd',
    '../secret',
    'a/../../b',
    'a\\..\\b',
    'file:///x',
    'C:\\x',
    'a\0b',
  ])('rejects %j', (input) => {
    expect(() => normalizeAppPath(input)).toThrow();
  });
});
