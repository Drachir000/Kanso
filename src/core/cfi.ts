/**
 * Reading order of positions in an ebook. The engine works with positions too, but only on open
 * chapters. Sorting lists needs nothing but the text of a CFI, such as
 * `epubcfi(/6/8!/4/2,/1:0,/3:5)`: a common part, then where the range starts and where it ends.
 */

const WRAPPER = /^epubcfi\((.*)\)$/;
/** Names and text in brackets only help to find a place again after the book was changed. */
const ASSERTIONS = /\[(?:\^.|[^\]^])*\]/g;
const STEPS = /[/:](\d+)/g;

type Steps = readonly number[];

const toSteps = (path: string): Steps => [...path.matchAll(STEPS)].map((match) => Number(match[1]));

function parse(cfi: string): { start: Steps; end: Steps } {
  const inner = (WRAPPER.exec(cfi.trim())?.[1] ?? '').replace(ASSERTIONS, '');
  const [parent = '', start = '', end = start] = inner.split(',');
  return { start: toSteps(parent + start), end: toSteps(parent + end) };
}

function compareSteps(a: Steps, b: Steps): number {
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    // An element comes before its contents.
    const difference = (a[index] ?? -1) - (b[index] ?? -1);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** For `sort()`: by start, then by end. */
export function compareCfi(first: string, second: string): number {
  const a = parse(first);
  const b = parse(second);
  return compareSteps(a.start, b.start) || compareSteps(a.end, b.end);
}
