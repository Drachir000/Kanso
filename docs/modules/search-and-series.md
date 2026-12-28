# Search, first mentions and glossary

Finds text in ebooks, and tells where a name came up first without giving away anything that the reader has not
reached yet. Everything happens on the device.

| File                                             | Purpose                                                                     |
| ------------------------------------------------ | --------------------------------------------------------------------------- |
| `core/markup-tokens.ts`                          | Splits XML and XHTML into tags and text, also if it is malformed            |
| `core/chapter-text.ts`                           | `ChapterTextBuilder`: tags and text in, paragraphs with exact positions out |
| `core/epub-package.ts`                           | Chapters, titles and contents of an EPUB, in the order of the reader        |
| `core/search-text.ts`                            | Search terms, matches, sentences, excerpts                                  |
| `core/spoiler-guard.ts`                          | What may be shown at a place in the story                                   |
| `workers/indexer.worker.ts`, `workers/indexer/`  | Reads the text of a book, one chapter at a time                             |
| `services/indexer-client.ts`, `index-service.ts` | One worker per book; queue, writing and deleting                            |
| `services/search-service.ts`                     | `searchInBook()`, `findFirstMention()`                                      |
| `services/glossary-service.ts`                   | Entries of a series; `createSeriesAndPin()`                                 |
| `engines/epub/chapter-offsets.ts`                | The same positions for a chapter on the page                                |
| `store/search-store.ts`, `glossary-store.ts`     | Term, results, progress; cards with undo                                    |
| `components/panels/LookupPanel.tsx`              | Drawer with the tabs Search, First mention and Glossary                     |

## Positions

A place is `(chapterIndex, charOffset)`. `charOffset` counts UTF-16 units in the paragraphs of a chapter, joined by one
line break. The guard compares positions from two sources: the indexer reads the file, the reader looks at the page. **Both
feed `ChapterTextBuilder`**, so they cannot disagree. `text-extractor.test.ts` compares them for every kind of book.

- Readings (`rt`, `rp`) are left out before anything is joined: `<ruby>転生<rt>てんせい</rt></ruby>したら` is
  `転生したら`. Spaces are collapsed, soft hyphens and characters without width are dropped.
- Chapters are counted like foliate-js does. It leaves out spine entries without a file in the manifest. Counting
  them would shift all later chapters.
- Changing these rules makes stored positions wrong. Then every book needs `reindexBook()`.

## Indexing

```text
startup, import, opening the search -> bookIndexer.start()
  -> next EPUB with fts_indexed = 0   (books that somebody waits for come first)
  -> worker: openBook(bytes), then readChapter(n)   the next one only after the last one is stored
  -> at most 100 paragraphs or 64,000 characters: INSERT book_chunks, INSERT book_text_fts, pause
  -> UPDATE books SET fts_indexed = 1, only if the expected number of paragraphs is there
```

- Only EPUB is indexed. The search says so for MOBI, AZW3 and FB2.
- **No transaction** while indexing. [Decision 039](../DECISIONS.md) says why. A book that was interrupted is still
  marked as missing, so it starts again from the beginning.
- A broken book is skipped until somebody opens the search in it.
- Contents pages are read, but paragraphs that mostly consist of links are not stored. They list the titles of later chapters.

## Deleting

The index does not store the text and does not notice when paragraphs are deleted, not even through
`ON DELETE CASCADE`. `deleteText()` tells it what to forget while the text is still there. It must run in a transaction,
before the rows disappear, and only for paragraphs that the index knows (`book_text_fts_docsize`).
`deleteBook()` does that inside `bookIndexer.pauseFor()`, which first ends the worker of that book.

`INSERT INTO book_text_fts (book_text_fts, rank) VALUES ('integrity-check', 1)` fails if index and text differ. The tests
use it after every kind of deletion.

## Finding

- From three characters on, the trigram index is asked, with the term in double quotes.
- **Shorter terms** are not in that index, so `INSTR(LOWER(…))` goes through all paragraphs. `転生` and `Al` work.
  SQLite's `LOWER` only knows A to Z, so other letters are asked for in both cases.
- `'` and `’` count as the same.
- **First mention** matches from the start of a word, and terms below three characters only as whole words: `Al` finds
  neither `also` nor `half`. Scripts without spaces, and Korean, are exempt. Search finds any part of a word.

## The spoiler guard

Nothing behind the cursor may get into a result. The cursor is the selected term, or the start of the visible page.

1. **SQL** (`visibleTo()`) only reads paragraphs that start at or before the cursor, and volumes with a lower number.
2. **`isWithinSpoilerBoundary()`** checks every single match. SQL only knows where a paragraph starts, so a later match
   in the same paragraph gets past it.
3. **Excerpts** end with the sentence that the cursor is in, and their paragraphs are read with the condition from 1.

Volumes without a number are left out, because nobody can tell whether they come earlier. A comparison with `null` must be
written out in TypeScript: `-1 < null` is true.

If an earlier volume is not indexed yet, it moves to the front of the queue and the result says so
(`pendingIndexCount`). The panel asks again as soon as it is ready.

## Jumps

Results lead to a `Passage` (chapter, offset, length). `FoliateWrapper.goTo()` finds its range on the page and puts a frame
around it until it leaves the screen.

A mention may be in another volume:

- `readerStore.jumpToBook()` remembers the place and calls `uiStore.openBookAt()`. The other book **replaces** this
  one in the history, so Back still leads to the library.
- `uiStore.arrival` holds the target until that book is open.
- That is only a look. As long as the first place to return to is in another book, nothing is saved: no
  position, no "last opened". "Stay here" ends that, and saves where the reader is.
- Places to return to are forgotten when the reader is left, not when a book closes.

## Glossary

Entries belong to a series, and all of its volumes show them. A book without a series gets one with the first
entry, or joins the one with the same name. It gets **no number**, so it never counts as an earlier volume by accident.
Deleting a book keeps its entries, without the link to the source.

## Not covered yet

- Volume numbers cannot be set in the app yet. Until then, first mentions only cover the open book, except in tests.
- Books with a fixed layout open at the right page, but without a frame around the match.
