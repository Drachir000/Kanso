# Search, first mentions, series and shelves

Finds text in ebooks, and tells where a name came up first without giving away anything that the reader has not
reached yet. Also puts volumes into series, and books onto shelves. Everything happens on the device.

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
| `core/series-parser.ts`                          | Which series a book belongs to, and which volume it is                      |
| `services/series-service.ts`                     | Grouping, renaming, merging, splitting, reordering                          |
| `services/library-records.ts`                    | Remembers what the reader decided, and which files a scan has seen          |
| `services/shelf-service.ts`                      | Shelves                                                                     |
| `core/library-filter.ts`                         | Filters and sort orders                                                     |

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

## Series

`detectSeriesInfo()` asks three sources, and the first one that knows a name wins:

1. **EPUB metadata**: `belongs-to-collection` with `group-position`, then `calibre:series`. A collection of the type `set`
   is no series. `book-metadata.ts` reads this from the package itself, because foliate-js loses it
   ([decision 048](../DECISIONS.md)).
2. **`ComicInfo.xml`**: `Series` with `Number`, or with `Volume` unless that is a year.
3. **Title, then file name**: `Vol. 3`, `v03`, `#12`, `Book 2`, `第3巻`, `Band 4`, or a number at the end. Years and names such as
   `Catch-22` do not count.

If the first two know the name but not the number, the third may add it.

- **Certain or not**: `Vol. 3` is certain. `Dune 2` could be anything, so such a book waits (`isCertain: false`) until a
  second volume of the same name with another number is there. Then both are put into the series.
- `normalizeSeriesKey()` decides which names are equal: case, accents, punctuation and full-width letters do not matter.
- **Novel and manga** of the same name are two series. Only a series that holds both, because the reader merged
  them, takes both kinds ([decision 046](../DECISIONS.md)).
- A series without volumes disappears, unless it has a glossary.

### What the reader decides stays

`auto_detected` becomes 0 with the first correction. That alone would not be enough, so `library-records.ts` keeps:

| Key in `app_settings`   | Why                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------ |
| `seriesAliases`         | Volume 4 of a renamed or merged series still arrives with the old name                     |
| `standaloneBooks`       | A volume that was taken out must not be put back by "Find series" or by the next volume    |
| `seenFiles:<folder id>` | A removed book must not come back with the next scan, and damaged files are not read again |

There is one key per folder, because Android cannot read rows of more than about 2 MB.

`mergeSeries()` moves books **and glossary** before it deletes the source: `ON DELETE CASCADE` would take the glossary with it.
`renumberVolumes()` reorders by swapping the numbers that are there (3, 4, 5 stays 3, 4, 5). Only missing or equal numbers
are counted from 1 again.

`autoGroupUngroupedBooks()` is the button "Find series". It is not automatic, since it has to read every file once.

## Shelves and filters

Names of shelves are unique, no matter how they are capitalized (`ShelfExistsError`). `filterAndSortBooks()` does all
filtering in memory, for the library, for shelves and for the lists to choose books from. Filters are saved, the search text is not.

## Not covered yet

- Books with a fixed layout open at the right page, but without a frame around the match.
