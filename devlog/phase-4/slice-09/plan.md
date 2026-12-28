# Full-text search, spoiler-free First Mention and series glossary

## Context

Kanso can open, mark and jump around in books, but it cannot search them. When a name comes up again after 300 pages, the reader has to look it up online and risks spoilers. This slice adds:

- offline search inside an ebook
- "First Mention": where a term first appeared, across earlier volumes, and never from beyond the current spot
- a glossary per series

The tables `book_chunks`, `book_text_fts`, `series_glossary` and `progress.char_offset` already exist, so there is **no DDL change and no migration**. No `android/` file changes.

**Your two decisions**

- **Index writes:** each batch is two atomic statements without an open transaction. Deleting and re-indexing use a transaction.
- **Pin without a series:** the form offers to create one.

**Defaults I chose (tell me if you want any of them different)**

| Topic | Behaviour |
|---|---|
| Formats | Only EPUB is indexed. For MOBI, AZW3 and FB2 the search panel says so, and the two new selection actions are hidden. |
| First Mention matching | A match has to begin at the start of a word, and terms under 3 characters must be whole words, so "Al" does not find "also". Scripts without spaces, such as Japanese, are exempt. Normal search finds any part of a word. |
| Cursor | The start of the selected term. Without a selection, the start of the visible page. |
| Context text | Also stops at the cursor: nothing after the sentence the cursor is in is shown or loaded. |
| Peeking into another volume | Its saved position and read status stay untouched until you tap "Stay here". |
| Contents pages | Not indexed, because they list later chapter titles. |
| Selection menu | First Mention and Search appear for selections of up to 60 characters within one paragraph. |

## 1. Core: pure functions (`src/core/`)

I split the text functions from the guard, so `spoiler-guard.ts` contains only the rules of Invariant 7.

- **`spoiler-guard.ts`**: `isWithinSpoilerBoundary(candidate, cursor)` and `rankFirstMentions(matches, cursor)` exactly as in your prompt. `null` volume numbers are checked explicitly, since `-1 < null` is true in JavaScript.
- **`markup-tokens.ts`**: the XML tokenizer from `comic-info.ts`, moved out for reuse and extended with XHTML's named entities. `comic-info.ts` then imports it.
- **`chapter-text.ts`**: builds paragraphs from a flat stream of open, close and text events.
  - Skips `rt`, `rp`, `rtc`, `script`, `style`, `template` and `head`, so ruby text becomes `転生したら`.
  - Block elements and `<br>` end a paragraph. Whitespace, including U+3000, collapses. Soft hyphens and zero-width characters are dropped.
  - Returns `paragraphIndex`, `charOffset` and the text. `charOffset` counts UTF-16 units in the chapter's normalized paragraphs, joined by one line break.
- **`epub-package.ts`**: reads container, package, spine, nav and NCX. Like foliate-js, it leaves out spine items without a manifest entry, otherwise all later chapter numbers would shift.
- **`search-text.ts`**: query normalization, FTS5 quoting, length in code points, finding occurrences, sentence splitting for `. ! ?` and `。！？「」`, context of 2–3 sentences, one-line snippets.

**Exact offsets.** The worker feeds `chapter-text.ts` from the tokenizer, and the reader feeds the same code from the page's DOM. Both sides therefore count the same way. A test compares them for every fixture, including malformed XHTML.

## 2. Indexer worker (`src/workers/`)

- `indexer.worker.ts`, `indexer-messages.ts` and `indexer/`, built like the archive worker. They reuse `archive/message-loop.ts`, `readZipDirectory()` from `src/core/zip-directory.ts`, and `unpack()` from `archive/zip-reader.ts` (currently private).
- Contract: `open(bytes)` returns the number of chapters, then `readChapter(index)` returns the paragraphs of one chapter. The service asks for the next chapter only after writing the last one, so memory stays small.
- Each paragraph also gets its chapter title from the contents and a CFI. Glossary entries use the CFI to find their source.
- One worker per book. Cancelling terminates it.

## 3. Services (`src/services/`)

**`index-service.ts`: queue and writes**

- Queues EPUBs with `fts_indexed = 0` after startup, after an import, and when search opens. Import does not wait for it.
- A batch is at most 100 paragraphs or 64,000 characters: one multi-row `INSERT` into `book_chunks`, then one `INSERT … SELECT` of those rows into `book_text_fts`. It yields between batches.
- `fts_indexed = 1` is set by one `UPDATE` that applies only if the expected number of chunks and index rows is there. Otherwise the book is indexed again. This matters because a batch can fall into someone else's transaction and be rolled back with it.
- Status: `idle`, or `indexing` with book title, chapters done and total. Books that fail are skipped until search is opened again.

**Deleting (`deleteBook()` in `library-service.ts`, and `reindexBook()`)**

1. Cancel indexing for the book.
2. In one transaction, one statement per call:
   1. `INSERT INTO book_text_fts(book_text_fts, rowid, text_content) SELECT 'delete', id, text_content FROM book_chunks WHERE book_id = ? AND id IN (SELECT id FROM book_text_fts_docsize)`
   2. `DELETE FROM book_chunks WHERE book_id = ?`
   3. `DELETE FROM books WHERE id = ?` (or reset `fts_indexed` when re-indexing)

I tried this in memory with Node's SQLite. The integrity check passes even for a half-indexed book. Without the `docsize` condition, or with the cascade alone, the index is corrupt.

**`search-service.ts`: queries**

- `searchInBook()` and `findFirstMention()` with the return values from your prompt.
- 3 or more code points: `MATCH` with the quoted phrase. Fewer: `INSTR(LOWER(text_content), LOWER(?))` with the lower-case and upper-case form, because SQLite's `LOWER` only knows ASCII. Both use the same guard predicate and order.
- **Two guards.** SQL only knows where a paragraph starts, so a match later in the cursor's paragraph would pass it. `isWithinSpoilerBoundary()` then checks the offset of every single occurrence.
- First Mention reads rows in pages until it has enough real matches, so many hits for "also" cannot hide "Al". Counts are capped and shown as "1000+".
- Earlier volumes that are not indexed yet move to the front of the queue and are counted in `pendingIndexCount`. The panel refreshes when they are done.

**`glossary-service.ts`**: list, pin, update, delete. `createSeriesAndPin()` creates the series (or reuses one with the same name), assigns the book without a volume number, and pins, all in one transaction.

**`progress-service.ts`**: also writes `char_offset`. It still uses no transaction (decision 010).

## 4. Reader engine and jumps

**`foliate-wrapper.ts` and new `chapter-offsets.ts`**

- `RelocateEvent` and `TextSelection` get `charOffset`, computed from a text map that is cached per chapter document.
- New `goToPassage({ chapterIndex, charOffset, length })` calls `renderer.goTo({ index, anchor: (doc) => range })`. Paginated and continuous mode both support this. The passage stays marked until the reader moves on, using the overlay from `annotations.ts`.
- `open()` accepts a passage as well as a CFI.
- Fixed-layout books only go to the right page, without a mark.

**Jumping to another volume and back**

- `ReturnSpot` gets the book title. The pill then reads "Return to ‹title› · Ch. 4" if the spot is in another book.
- `ui-store.ts` gets `jumpToBook(bookId, target)`. It closes the panel, **replaces** the history entry (Back still leads to the library) and keeps the target until the book has opened.
- `returnFromJump()` uses the same path if the spot is in another book, with the exact saved CFI.
- Return spots are cleared when the reader is left, no longer when a book closes. This also changes `comic-store.ts`.
- While the newest return spot belongs to another book, `reader-store.ts` neither saves the position nor calls `markOpened()`.

## 5. UI

- **`panels/LookupPanel.tsx`**: a drawer with the tabs Search, First Mention and Glossary, built like `BookPanel.tsx`. New `search-store.ts` holds term, results and indexing status, and ignores outdated answers.
- **`SearchPanel.tsx`**: debounced input, result count, progress while the book is being indexed, hits grouped by chapter with the match in bold.
- **`FirstMentionPanel.tsx`**: "Searching up to your current spot in Vol. 2, Ch. 4", the earliest match with context and **Jump to passage**, the first 5 mentions, **Pin to Series Glossary**. If the selected passage is the first one, it says so.
- **`GlossaryPanel.tsx`**: cards with source link, edit, and delete with undo (the pattern from `annotation-store.ts`).
- **`ReaderHud.tsx` / `EbookReader.tsx`**: search button for ebooks.
- **`SelectionMenu.tsx`**: two more entries in `actions`.

## 6. Tests

**Fixtures:** `synthetic-epub.ts` gets text per chapter, plus the three *Chronicles of Jura* volumes with all "Veldora" positions, the ruby passage and "Al" from your prompt.

**Vitest**

- `spoiler-guard.test.ts`: every boundary case from your prompt, null and negative volume numbers, standalone books.
- `text-extractor.test.ts`: ruby, offsets, entities, malformed XHTML, same offsets as the DOM, sentences in both languages. Every worker CFI is resolved with foliate's own code.
- `search-service.test.ts`: runs on **SQLite WASM and Node SQLite**. Covers search, fallback, the 3-volume guard, a later match in the cursor's own paragraph, context cut-off, deleting (including half-indexed) followed by a search and `integrity-check`, and the glossary.
- `index-service.test.ts`: queue, cancelling, restart after an interruption, a batch lost to a rollback, a position saved during indexing.
- Extended: `ui-store`, `reader-store`, `progress-service`, `navigation-history`, `eslint-boundaries`.

**Playwright:** `search.spec.ts` on the dev server and the production bundle (added to the list in `playwright.config.ts`) covers all flows from section 5 of your prompt.

- To link the volumes, the test sends SQL to the app's SQLite worker through `worker.evaluate()`. I have not tried this yet. If it fails, the test patches the worker script with `page.route()`, as `storage.spec.ts` already does.
- `annotations.spec.ts` expects 7 buttons in the selection menu. That becomes 9.

## 7. Order of work

1. Save `prompt.md` (copied from the session transcript, so it is verbatim) and `plan.md` to `devlog/phase-4/slice-09/`.
2. Core functions with their tests.
3. Worker, `index-service.ts`, delete cleanup.
4. Search and glossary services.
5. Engine offsets, passage jumps, jumps between volumes.
6. UI, then E2E tests.
7. Docs:
   - new `docs/modules/search-and-series.md`
   - `docs/modules/database.md` (close both search traps) and `docs/modules/epub-engine.md`
   - `docs/CODEBASE_MAP.md` (at most 300 lines) and `README.md`
   - `docs/DECISIONS.md`: index writes without a transaction, shared offset counting, unsaved peeks, contents pages, series created when pinning. The open point about search is removed.
8. Verification, `done.md`, one signed commit `feat(slice-09): …` without trailers, push to `origin main`.

## 8. Verification

- `./kanso test` (with `KANSO_PORT` if 5173 is taken) and `pnpm build`, with nothing skipped or weakened.
- `./kanso apk`, although no Android file changes: the phone uses SQLCipher, and I have only tried the index statements on Node's SQLite. I build the APK but do not install it.
- By hand in the web app, and on the phone after `./kanso apk --install`:
  1. Import an EPUB and turn pages while it is being indexed.
  2. Search for a word and for a 2-character Japanese term, tap a hit, and return with the pill.
  3. Select a name and tap **First Mention**. Nothing from after that spot may appear.
  4. Pin it, create a series, reload, then edit and delete the entry.
  5. Delete the book and search in another one.

First Mention across volumes can only be checked by the automated tests for now, because the app cannot assign volume numbers yet.
