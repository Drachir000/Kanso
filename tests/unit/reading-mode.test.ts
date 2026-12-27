import { describe, expect, it } from 'vitest';
import {
  detectTextLayout,
  findImportedStyles,
  findWritingModeRules,
  needsNewPages,
  resolveReadingLayout,
  stepTowards,
  type ReadingPreferences,
} from '@/core/reading-mode';

const preferences = (changes: Partial<ReadingPreferences> = {}): ReadingPreferences => ({
  flow: 'paginated',
  verticalFlow: 'paginated',
  writingMode: 'auto',
  ...changes,
});

const UNCHANGED = { lines: null, direction: null };

describe('detecting how a book is laid out', () => {
  const plain = { isVertical: false, isRtl: false };
  const vertical = { isVertical: true, isRtl: false };
  const rtl = { isVertical: false, isRtl: true };

  it.each([
    ['auto', plain, 'ltr'],
    ['ltr', plain, 'ltr'],
    ['rtl', plain, 'rtl'],
    ['vertical-rl', plain, 'vertical-rl'],
    ['auto', vertical, 'vertical-rl'],
    ['rtl', vertical, 'vertical-rl'],
    ['ltr', vertical, 'vertical-rl'],
    ['auto', rtl, 'rtl'],
    ['ltr', rtl, 'ltr'],
  ] as const)('declared as %s, main chapter %j', (declared, main, expected) => {
    expect(detectTextLayout(declared, main)).toBe(expected);
  });
});

describe('resolving the layout', () => {
  it.each([
    ['ltr', 'ltr'],
    ['rtl', 'rtl'],
    ['vertical-rl', 'rtl'],
  ] as const)('auto follows a %s book and leaves its styles alone', (detected, direction) => {
    expect(resolveReadingLayout(preferences(), detected)).toEqual({
      flow: 'paginated',
      detected,
      chosen: detected,
      shown: detected,
      direction,
      forced: UNCHANGED,
      fixedPages: false,
    });
  });

  it.each([
    ['ltr', 'ltr', { lines: 'horizontal', direction: 'ltr' }],
    ['rtl', 'rtl', { lines: 'horizontal', direction: 'rtl' }],
    ['vertical-rl', 'rtl', { lines: 'vertical', direction: 'ltr' }],
  ] as const)('the choice %s wins over every kind of book', (writingMode, direction, forced) => {
    for (const detected of ['ltr', 'rtl', 'vertical-rl'] as const) {
      expect(resolveReadingLayout(preferences({ writingMode }), detected)).toMatchObject({
        detected,
        chosen: writingMode,
        shown: writingMode,
        direction,
        forced,
      });
    }
  });

  it('uses the flow that belongs to the direction of the text', () => {
    const horizontal = preferences({ flow: 'scrolled' });
    expect(resolveReadingLayout(horizontal, 'ltr').flow).toBe('scrolled');
    expect(resolveReadingLayout(horizontal, 'rtl').flow).toBe('scrolled');
    expect(resolveReadingLayout(horizontal, 'vertical-rl').flow).toBe('paginated');
    // The choice counts, not what was detected.
    const forced = preferences({ flow: 'scrolled', writingMode: 'vertical-rl' });
    expect(resolveReadingLayout(forced, 'ltr').flow).toBe('paginated');
  });

  it.each(['auto', 'vertical-rl'] as const)(
    'shows vertical text (%s) in horizontal lines while scrolling',
    (writingMode) => {
      const layout = resolveReadingLayout(
        preferences({ verticalFlow: 'scrolled', writingMode }),
        'vertical-rl',
      );
      expect(layout).toMatchObject({
        flow: 'scrolled',
        chosen: 'vertical-rl',
        shown: 'ltr',
        direction: 'ltr',
        forced: { lines: 'horizontal', direction: 'ltr' },
      });
    },
  );

  it('never scrolls through vertical lines, not even in single chapters', () => {
    for (const detected of ['ltr', 'rtl'] as const) {
      const { forced, direction } = resolveReadingLayout(
        preferences({ flow: 'scrolled' }),
        detected,
      );
      expect(forced).toEqual({ lines: 'horizontal', direction: null });
      expect(direction).toBe(detected);
    }
  });

  it('keeps pages with a fixed design as they are, but still turns them the chosen way', () => {
    const layout = resolveReadingLayout(
      preferences({ flow: 'scrolled', verticalFlow: 'scrolled', writingMode: 'rtl' }),
      'ltr',
      true,
    );
    expect(layout).toMatchObject({ flow: 'paginated', direction: 'rtl', forced: UNCHANGED });
  });

  it('builds new pages only if something visible changes', () => {
    const auto = resolveReadingLayout(preferences(), 'vertical-rl');
    const same = resolveReadingLayout(preferences({ flow: 'scrolled' }), 'vertical-rl');
    const chosen = resolveReadingLayout(preferences({ writingMode: 'ltr' }), 'vertical-rl');
    const scrolled = resolveReadingLayout(preferences({ verticalFlow: 'scrolled' }), 'vertical-rl');
    expect(needsNewPages(auto, same)).toBe(false);
    expect(needsNewPages(auto, chosen)).toBe(true);
    expect(needsNewPages(auto, scrolled)).toBe(true);
  });
});

it('moves forward towards the side that the next page comes from', () => {
  expect(stepTowards('right', 'ltr')).toBe('forward');
  expect(stepTowards('left', 'ltr')).toBe('back');
  expect(stepTowards('left', 'rtl')).toBe('forward');
  expect(stepTowards('right', 'rtl')).toBe('back');
});

describe('reading style sheets', () => {
  it('finds prefixed, old and nested rules in order', () => {
    const css = `@charset "utf-8";
      @import url("reset.css");
      /* html { writing-mode: horizontal-tb } */
      html, .vrtl { -epub-writing-mode: vertical-rl; -webkit-writing-mode: vertical-rl }
      .hltr{writing-mode:horizontal-tb;color:red}
      @media screen { body.old { color: red; writing-mode: tb-rl } }
      p { margin: 0; text-orientation: mixed }`;
    expect(findWritingModeRules(css)).toEqual([
      { selector: 'html', isVertical: true },
      { selector: '.vrtl', isVertical: true },
      { selector: '.hltr', isVertical: false },
      { selector: 'body.old', isVertical: true },
    ]);
  });

  it('lets the last declaration of a rule win', () => {
    const css = 'html { writing-mode: vertical-rl; writing-mode: horizontal-tb }';
    expect(findWritingModeRules(css)).toEqual([{ selector: 'html', isVertical: false }]);
  });

  it('finds imports in every notation', () => {
    const css = `@import "a.css"; @import 'b.css' screen; @import url(c.css);
      @import url( "d.css" ); /* @import "no.css"; */ p { color: red }`;
    expect(findImportedStyles(css)).toEqual(['a.css', 'b.css', 'c.css', 'd.css']);
  });
});
