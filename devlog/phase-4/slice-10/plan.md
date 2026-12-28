# Slice 10: series grouping, shelves, device explorer, "Open with"

## Context

Kanso can read and search books, but the library is one flat list. Volume numbers cannot be set, so first mentions only
cover the open book. On Android every import is copied over the JS bridge, and other apps cannot hand files to Kanso.
This slice closes Phase 4: automatic and manual series, shelves, filters, a device file explorer with watched folders,
and "Open with". No DDL changes.

## What I found that shapes the design

1. **foliate-js loses EPUB3 series.** `a ?? b ? x : y` in `epub.js:278` returns Calibre's (empty) name whenever a book has
   an EPUB3 series. I read the OPF myself through `book.resources.opf`, as `readDeclaredWritingMode()` already does.
2. **No bridge needed for external files.** Capacitor's local server already streams `/storage/…` and `content://`, which
   is how app files are read today. But `convertFileSrc()` does not encode paths, so `Manga #3.cbz` or `100%.epub` would
   fail. I encode them.
3. **`BridgeActivity` already forwards intents to plugins**, on cold start as well. `MainActivity` only needs `setIntent()`.
4. **Cover loading uses `book.storageKind`**, which breaks for external books, whose covers stay in app storage.
5. **Nothing remembers manual decisions.** After a rename, volume 4 would create the old series again. A book taken out of
   a series, or removed from a watched folder, would come right back. See "Remembering decisions".

## Decisions

| Topic | Decision |
| --- | --- |
| Explorer / watched files, All Files Access | Read in place, `external`. No copy |
| Files in a folder picked through Android (SAF) | Read in place, `saf_uri`, with the persisted grant of the folder |
| "Open with" (`content://`), "Import book" picker | Copied to `internal` by Kotlin, stream to stream, not over the bridge |
| "Open with" (`file://`) | In place if readable, shared storage only. Otherwise a clear message |
| Desktop web, all sources | Copied to OPFS. Folder grants there can expire |
| Deleting | Only `internal`/`opfs` files are deleted. Adapters offer no way to delete an external file |
| External file moved or deleted | Own message in the reader; place, notes and series stay. Importing the file from its new place (or a scan) reconnects it by hash |
| Novel and manga of the same name | Two series, as you chose. A series that you merged by hand accepts new volumes of both kinds |
| Uncertain names (`Fahrenheit 451`, `Mistborn Book 2`, `Dune (1)`) | Only grouped once a second volume with the same name exists |
| Books already in the library | "Find series" button in the Series tab, not automatic: it has to read every file once |
| Automatic scans | At startup and on return to the app (at most once a minute), never while a book is open |

**Remembering decisions**, without touching the schema: three new `app_settings` keys, documented in SPEC §3 like
`comicReadingModes` was (decision 032).
- `seriesAliases`: former names of renamed and merged series, so new volumes still find them
- `standaloneBooks`: books that were taken out of a series by hand
- `seenFiles`: size and date of every file a scan has looked at. Removed, damaged and duplicate files are not read again

## Layer 1: `src/core/`

- **`series-parser.ts`**: `detectSeriesInfo()` → `{ name, index, isCertain } | null`, `normalizeSeriesKey()`,
  `compareVolumes()`, `renumberVolumes()`.
  - Tier 1: typed EPUB3 series, then Calibre, then untyped collections with `group-position`. Sets are no series.
  - Tier 2: `<Series>` with `<Number>`, else `<Volume>` (ignored if it is a year). A missing number may come from tier 3.
  - Tier 3: title first, then file name. NFKC, junk stripped, patterns as listed in the prompt plus `4.5`, `Bd.`, `3巻`.
    Bare numbers need a space before them and at most 3 digits, so `1984`, `2001`, `Catch-22` stay alone.
  - Reordering swaps the existing numbers (3, 4, 5 stay 3, 4, 5). Only missing or equal numbers become 1…n.
- **`library-filter.ts`**: `filterAndSortBooks()`, languages by main tag (`en-GB` = `en`), series summary (progress = mean).
- **`device-path.ts`**: extensions, storage kind of a path, sorting (folders first, `naturalCompare`), URL encoding.
- `queue.ts`: `createQueue()` moves here from `store/attempt.ts`, because imports now need it too.

## Layer 2: adapters and Kotlin

**`FileSystemAdapter`** (SPEC §4) gains `statFile`, `copyIntoAppFiles`, `canPickDirectory`, `pickDirectory`,
`releaseDirectory`. `readFileBytes` rejects with `FileUnavailableError` (`missing` | `no-access`).
**`NativeHooksAdapter`** gains `onLaunchIntentFile`, `onAppShown`.

- **`android-fs.ts`**: streams external and SAF files. `readFileChunk` (≤ 4 MB) takes over if the stream fails or ends early.
- **`web-folders.ts`** (new): `showDirectoryPicker()`, handles kept in IndexedDB, listing, re-asking for permission.
  Without that API, `canPickDirectory()` is false. The IndexedDB helpers of `web-fs.ts` are shared.
- **`KansoNativePlugin.kt`** plus new **`DeviceFiles.kt`**: `requestAllFilesAccess` (both settings screens, answers on
  return; below Android 11 `UNAVAILABLE`), `listDirectory` (paths and SAF trees), `getDefaultStorageRoots` (incl. SD card and
  picked folders), `statFile`, `readFileChunk`, `copyToAppFiles`, `pickFiles`, `pickDirectory`, `releaseDirectory`.
- **Launch files**: `handleOnNewIntent` keeps the file until JS takes it, once: as the event `launchIntentFile` if somebody
  listens, else through `getInitialIntentFile()`. Relaunches from the recent apps are ignored, or the book would reopen forever.
- **Manifest**: `MANAGE_EXTERNAL_STORAGE`; three filters: the MIME types of SPEC §2, `application/octet-stream` for `content://`,
  and file name suffixes. Side effect of the second: Kanso is also offered for other unknown files, and then says it can't open them.

## Layer 3: services

- **`library-service.ts`**: imports run in one queue (picker, scan and "Open with" may overlap). Series and book are
  saved in one short transaction. `importDeviceFiles()`, `autoGroupUngroupedBooks()`, `describeOpenFailure()`. Comics read
  in place go to the worker without a second copy in memory. Queries move to `book-query.ts` to avoid an import cycle.
- **`series-service.ts`**: `listSeries`, `renameSeries`, `mergeSeries` (books and glossary move before the source is deleted,
  since that cascades), `assignBookToSeries`, `reorderSeriesBooks`, find-or-create. An empty series disappears unless it has a glossary.
- **`shelf-service.ts`**: CRUD and assignment as specified. Names are unique, ignoring case.
- **`folder-service.ts`**: browsing, watched folders, scans (depth 8, 5000 files, no hidden folders, stops between files
  when a book is opened).
- `book-metadata.ts` and `comic-metadata.ts` also return series data. `glossary-service.ts` uses the shared find-or-create.

## Layer 4: UI

- **Routes**: `#/`, `#/series[/id]`, `#/shelves[/id]`, `#/explorer`, `#/settings`. Sections do not pile up in the history: Back leads
  from any section to the library, then out of the app. Explorer folders and series are steps of their own.
- **`BottomNav.tsx`**: bottom bar on phones, slim side bar on wide windows, hidden in the reader. Toasts move above it. The gear in
  the library header and the back arrow in Settings go away.
- **`LibraryPage.tsx`**: tabs All Books, Series, Shelves; `LibraryFilters.tsx` with search field, filters, sorting. Sorting and
  filters are saved (`libraryFilters`), the search text is not. "Clear filters" if nothing matches. Continue Reading stays on top.
- **`SeriesView.tsx`** (cover stacks) and **`SeriesDetail.tsx`** (volumes, glossary, rename, merge, reorder with up/down buttons,
  add and remove books). **`ShelfManager.tsx`**. `BookActionsDialog` gets "Shelves" and "Series and volume number", and says for
  external books that the file stays.
- **`ExplorerPage.tsx`**: access choice (Grant All Files Access / Pick Folder Instead), breadcrumbs, tap = import and open,
  multi-select, Watch Folder, Scan Now. Without folder access: "Import Books from Device".
- **`store/explorer-store.ts`**, **`store/launch.ts`**: opens launched files, replaces an open book, so Back leads to the library.
- `ReaderMessages.tsx`: separate texts for a moved file and for missing access.

## Tests

- **Vitest**: `series-parser`, `library-filter`, `device-path`, `series-service`, `shelf-service`, `folder-service`, `android-fs`
  (new); `library-service`, `native-hooks`, `web-fs`, `ui-store`, `search-service` (extended). Includes: external delete never
  touches the file, moved file reconnects, renamed series gets its next volume, split book stays split, removed book is not
  scanned again, novel and manga stay apart, glossary survives a merge, file names with `#`, `?`, `%`.
- **Playwright** `library-organization.spec.ts`, dev server and production bundle: the four flows of the prompt. The folder picker is
  mocked with a real OPFS folder, so real handles are tested.
- **Changed on purpose**: `search.spec.ts` drops its SQL for series and uses the automatic ones, its "book without a series" test gets
  a title without a number, and `boot.spec.ts` leaves Settings through the new navigation. No assertion is removed.

## Order of work

1. `devlog/phase-4/slice-10/prompt.md` and `plan.md`
2. Core with tests → services with tests → Kotlin and adapters → UI → E2E
3. Phone check, docs, full verification, `done.md`, commit, push

Docs: `SPEC.md` §3 (settings keys), §4, §5; `ARCHITECTURE.md` tree; `CODEBASE_MAP.md`; `DECISIONS.md` (storage, launch copies, series rules,
remembered decisions, foliate-js bug); `search-and-series.md`; `android-native.md`; `README.md` (Phase 4 done).

## Verification

1. `./kanso test`, `pnpm build`, `./kanso apk`
2. `./gradlew :app:assembleRelease`, then `dexdump`: every `@PluginMethod` and activity callback is still there
3. On the connected Pixel 10 Pro (`install -r`, your library is kept), with synthetic files only:
   - grant access, browse, open an external CBZ whose name contains `#` and `%`; check that `app-files/` did not grow
   - stream against chunks with a file of about 400 MB; the result goes into the docs
   - `am start … VIEW` cold and warm, and from the Files app; force-stop, then reopen from Continue Reading
   - move the external file: message, then import from the new place continues at the same page
   - remove the test books and files, and put the access setting back to how it was
4. One signed commit `feat(slice-10): …` on `main` without trailers (AGENTS.md), pushed to `origin main`

## Not included

Kanji hints, dictionary, vocabulary, translation, Jellyfin, volume keys, brightness, dimming, stats, backup.
