# Slice 09: Search, spoiler-free first mentions and series glossary

## What was built

- **Search** in EPUB books: magnifying glass in the reader, or "Search" for selected text. Results by chapter with the match in
  bold. A tap leads to the exact words, which get a frame, and _Return to …_ leads back.
- **First mention**: select a name to see where it came up first, in this book and in earlier volumes, with two to three
  sentences around it and the first five mentions. Nothing from after the current place is shown or loaded into the panel.
- **Jumps to another volume and back**: the button names the book and chapter. A look into another volume does not change
  how far that one was read, until the reader taps "Stay here".
- **Series glossary**: pin a name with an own description, edit it, delete it with undo, jump to its source. A book without a
  series gets one with the first entry.
- **Background indexing** after the start, after an import, and when the search opens. The panel shows how far it is.
- **Deleting** a book removes its text from the index first, in the same transaction.

## Files

- New core: `spoiler-guard`, `search-text`, `chapter-text`, `markup-tokens`, `epub-package`
- New worker: `indexer.worker`, `indexer-messages`, `indexer/`, `archive/unpack` (moved out of `zip-reader`)
- New services: `index-service`, `indexer-client`, `search-service`, `glossary-service`
- New engine and stores: `chapter-offsets`; `search-store`, `glossary-store`, `attempt`
- New UI: `LookupPanel`, `SearchPanel`, `FirstMentionPanel`, `GlossaryPanel`, `GlossaryFields`, `PinForm`, `search-parts`, `Drawer`
- Changed: `foliate-wrapper`, `annotations`, `reader-store`, `comic-store`, `ui-store`, `annotation-store`, `library-store`,
  `library-service`, `progress-service`, `app-startup`, `navigation-history`, `comic-info`, `zip-reader`, `archive-host`, `App`,
  `EbookReader`, `ComicReader`, `ReaderHud`, `PeekReturnPill`, `SelectionMenu`, `BookPanel`
- Docs: new `modules/search-and-series.md`, decisions 039 to 043, `database.md` (both search traps closed), `epub-engine.md`,
  `CODEBASE_MAP.md`, `ARCHITECTURE.md`, `README.md`

No change to the SQLite schema, and none to Android files.

## Differences from the plan

- The indexer does not reuse the message loop of the archive worker. It answers one request at a time.
- On contents pages, only paragraphs that mostly consist of links are left out, not the whole page.
- Korean counts as a script without word borders, because names get endings. `'` and `’` count as the same.
- Results also say how many earlier volumes cannot be searched at all.
- Whether a book is completely indexed is read back from the database. On Android, the number of changed rows is asked for in a
  separate step, and could belong to another statement.
- The test "return spots are forgotten when the book is closed" moved from the two reader stores to `ui-store`, because leaving the
  reader clears them now.
- The selection menu has two rows on phones. Nine buttons do not fit into one.

## Known limits

- **Volume numbers cannot be set in the app yet.** Until then, first mentions only cover the open book. The tests set the numbers in
  the database.
- MOBI, AZW3 and FB2 are not searched. The panel says so.
- Books with a fixed layout open at the right page, but without a frame around the match.

## Checks

- 1254 unit tests in 67 files; 278 browser tests (178 dev server, 100 production bundle). None skipped.
- `./kanso test` and `./kanso apk` pass. The latter starts with `pnpm build`.
- The search tests run on SQLite WASM and on Node's SQLite. The integrity check of the index passes after every kind of deletion.
- Measured in Chromium on the desktop: 12,400 paragraphs were indexed in 5.2 seconds, and no frame took longer than 17 ms.

An earlier complete run had one failure: `storage.spec.ts`, "explains when another tab has the library open". The app waits 3 seconds
for the other tab, and the test allows 5 in total, which was too little with all tests running at once. The message takes 3.30 seconds
with and without this slice, so it is not caused by it. The test is unchanged and may fail again on a busy computer.

**Not checked on the phone.** The APK was built but not installed. Nobody has tried yet: indexing on Android's SQLCipher, how
long that takes there, and the new menu and panels by touch.

## Run

```sh
./kanso web              # http://127.0.0.1:5173
./kanso apk --install    # build and install on the phone
./kanso test
```
