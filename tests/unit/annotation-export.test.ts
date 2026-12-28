import { describe, expect, it } from 'vitest';
import { exportAnnotationsToMarkdown } from '@/core/annotation-export';
import { datedFileName } from '@/core/file-name';
import type { Bookmark, Highlight } from '@/core/types';

const highlight = (extra: Partial<Highlight> = {}): Highlight => ({
  id: 'h',
  bookId: 'b',
  cfiRange: 'epubcfi(/6/4!/4,/2/1:0,/2/1:9)',
  chapterIndex: 1,
  chapterTitle: 'Chapter 1',
  selectedText: 'A quiet harbour.',
  color: 'amber',
  note: '',
  createdAt: 1000,
  updatedAt: 1000,
  ...extra,
});

const bookmark = (extra: Partial<Bookmark> = {}): Bookmark => ({
  id: 'm',
  bookId: 'b',
  locationCfi: 'epubcfi(/6/4!/4/2/1:0)',
  pageIndex: null,
  chapterTitle: 'Chapter 1',
  label: '',
  excerpt: '',
  createdAt: 2000,
  ...extra,
});

const formatDate = (time: number) => `day ${time / 1000}`;
const toMarkdown = (highlights: Highlight[], bookmarks: Bookmark[] = [], title = 'The Harbour') =>
  exportAnnotationsToMarkdown({ title, highlights, bookmarks, formatDate });

/** The quoted text of a single highlight. */
const quoted = (selectedText: string) =>
  toMarkdown([highlight({ selectedText })])
    .split('\n')
    .filter((line) => line.startsWith('>'))
    .join('\n');

describe('Markdown export', () => {
  it('lists chapters, quotes, notes, colours and bookmarks', () => {
    const markdown = exportAnnotationsToMarkdown({
      title: 'The Harbour',
      author: 'Mio Tanaka',
      highlights: [
        highlight({ note: 'Remember this', color: 'green' }),
        highlight({
          chapterIndex: 2,
          chapterTitle: 'Chapter 2',
          selectedText: 'First paragraph.\nSecond paragraph.',
          color: 'purple',
          createdAt: 3000,
        }),
      ],
      bookmarks: [bookmark({ label: 'Harvest Festival begins', excerpt: 'The lanterns' })],
      formatDate,
    });
    expect(markdown).toBe(`# The Harbour

By Mio Tanaka

## Highlights

### Chapter 1

> A quiet harbour.

**Note:** Remember this

*Green · day 1*

### Chapter 2

> First paragraph.
>
> Second paragraph.

*Purple · day 3*

## Bookmarks

- **Harvest Festival begins** (Chapter 1, day 2): “The lanterns”
`);
  });

  it('follows the order of the book, not of the list', () => {
    const at = (chapterIndex: number, paragraph: number) =>
      highlight({
        chapterIndex,
        chapterTitle: `Chapter ${chapterIndex}`,
        cfiRange: `epubcfi(/6/${chapterIndex * 2}!/4,/${paragraph}/1:0,/${paragraph}/1:9)`,
        selectedText: `${chapterIndex}-${paragraph}`,
      });
    const markdown = toMarkdown([at(10, 2), at(2, 10), at(2, 4)]);
    expect(markdown.match(/^(?:>|###) .*$/gm)).toEqual([
      '### Chapter 2',
      '> 2-4',
      '> 2-10',
      '### Chapter 10',
      '> 10-2',
    ]);
  });

  it('shows a chapter once, even if it has several files or no title', () => {
    const titles = ['Prologue', 'Prologue', '', '', 'Prologue'];
    const markdown = toMarkdown(
      titles.map((chapterTitle, chapterIndex) =>
        highlight({ chapterTitle, chapterIndex: chapterIndex === 3 ? 2 : chapterIndex }),
      ),
    );
    expect(markdown.match(/^### .*$/gm)).toEqual([
      '### Prologue',
      '### Untitled chapter',
      '### Prologue',
    ]);
  });

  it.each([
    ['*very* _odd_ `code` \\ ~~no~~', '> \\*very\\* \\_odd\\_ \\`code\\` \\\\ \\~\\~no\\~\\~'],
    ['snake_case and 灯_台', '> snake_case and 灯_台'],
    ['# Not a heading', '> \\# Not a heading'],
    ['> no second quote', '> \\> no second quote'],
    ['- no list', '> \\- no list'],
    ['12. no list', '> 12\\. no list'],
    ['---', '> \\---'],
    ['a [link](x) and [1.4]', '> a [link\\](x) and [1.4]'],
    ['<b>bold</b> &amp; 3 < 4', '> \\<b>bold\\</b> \\&amp; 3 < 4'],
    ['    indented', '> indented'],
    ['#hashtag, 3 - 2, 1.5', '> #hashtag, 3 - 2, 1.5'],
    ['「灯台」へ――', '> 「灯台」へ――'],
    ['One.\r\n\r\n\r\nTwo.', '> One.\n>\n> Two.'],
  ])('writes %j as text', (text, markdown) => expect(quoted(text)).toBe(markdown));

  it('keeps the lines of a note and the title in one line', () => {
    const markdown = toMarkdown([highlight({ note: 'One\ntwo\n\n# three' })], [], 'A\n# B *c*');
    expect(markdown).toContain('**Note:** One  \ntwo\n\n\\# three\n');
    expect(markdown.split('\n')[0]).toBe('# A # B \\*c\\*');
  });

  it('names pages and unlabelled bookmarks', () => {
    const page = { locationCfi: null, chapterTitle: '' };
    const markdown = toMarkdown(
      [],
      [
        bookmark({ ...page, pageIndex: 11 }),
        bookmark({ ...page, pageIndex: 2, label: 'The duel' }),
        bookmark({ chapterTitle: '' }),
      ],
    );
    expect(markdown).not.toContain('## Highlights');
    expect(markdown.match(/^- .*$/gm)).toEqual([
      '- **Bookmark** (day 2)',
      '- **The duel** (Page 3, day 2)',
      '- **Page 12** (day 2)',
    ]);
  });

  it('says so when there is nothing', () => {
    expect(toMarkdown([])).toBe('# The Harbour\n\nNo highlights or bookmarks yet.\n');
    expect(toMarkdown([], [], ' ')).toContain('# Untitled');
  });
});

describe('names of exported files', () => {
  const date = new Date(2026, 0, 5, 7, 3, 9);

  it.each([
    ['草枕', '草枕 2026-01-05 070309.md'],
    ['Who? What/Where: "Now"', 'Who_ What_Where_ _Now_ 2026-01-05 070309.md'],
    ['...hidden. ', 'hidden 2026-01-05 070309.md'],
    [' ', 'Book 2026-01-05 070309.md'],
  ])('%j becomes %j', (title, name) => expect(datedFileName(title, 'md', date)).toBe(name));

  it('fit into the limit of 255 bytes', () => {
    const name = datedFileName('灯'.repeat(300), 'md', date);
    expect(new TextEncoder().encode(name).length).toBeLessThan(255);
    expect(name).toMatch(/灯 2026-01-05 070309\.md$/);
  });
});
