# Slice 10: Series, shelves, device explorer and "Open with"

## What was built

- **Automatic series**: volumes are grouped on import, from the metadata of the book (EPUB 3 and Calibre), then `ComicInfo.xml`, then
  the title and file name. Uncertain names such as `Fahrenheit 451` are only grouped once a second volume exists. A novel and the
  manga of the same name stay two series.
- **Series tab**: cover stacks, volumes with progress, glossary, rename, merge, reorder, add and remove books. "Find series" looks
  through books that were added earlier. What was changed by hand is never undone, and new volumes still find a renamed series.
- **Shelves**: create, rename, delete. A book can be on several.
- **Filters** by title, author, format, language and status, with four sort orders. All but the search text are saved.
- **Explorer**: browse folders, tap to read, select several to add, watch folders, scan on demand. Android reads the files where they
  are. Chrome and Edge open folders of the computer, other browsers offer to pick files.
- **"Open with"** on Android, for a cold start and while the app is running.
- **Moved files**: the reader says so. Adding the file from its new place brings back progress, notes and series.
- **Navigation**: bottom bar on phones, side bar on wide windows, hidden in the reader.

## Files

- New core: `series-parser`, `library-filter`, `device-path`, `queue` (moved out of `store/attempt`)
- New adapters: `web-folders`, `indexed-db`. Rewritten: `android-fs`, `web-fs`, `filesystem/types`
- New services: `series-service`, `shelf-service`, `folder-service`, `book-query`, `library-records`, `stored-values`
- New stores: `explorer-store`, `launch`, `library-actions`
- New UI: `ExplorerPage`, `BottomNav`, `Dialog`, `styles`, `BookList`, `BookPickerDialog`, `LibraryDialogs`, `LibraryFilters`,
  `SeriesView`, `SeriesDetail`, `ShelfManager`
- Android: new `DeviceFiles.kt`; `KansoNativePlugin.kt`, `MainActivity.java`, `AndroidManifest.xml`
- New tests: `library-organization.spec.ts` and eight unit test files
- Docs: `SPEC.md` §3 (settings keys), §4 and §5, `ARCHITECTURE.md`, `README.md`, `CODEBASE_MAP.md`, decisions 044 to 049,
  `android-native.md`, `search-and-series.md`

No change to the SQLite schema.

## Differences from the plan

- `seenFiles` has one settings key per watched folder.
- `MainActivity` has no `onNewIntent`. It only drops the intent when Android restores the activity.
- `describeOpenFailure()` became `findFileProblem()`. Imports have the additional result `reconnected`.
- The native methods take a `content://` address as `path`, instead of a separate `uri`.
- The button is called "Pick Folder Instead", without the technical term.
- `library-actions.ts` is an additional file, with the actions for series and shelves.

## Changed tests

- `search.spec.ts` uses the automatic series instead of SQL. Its book without a series has a title without a number.
- `boot.spec.ts` leaves Settings through the new navigation.
- `epub-engine.spec.ts` expects the new `series` field. `reader.spec.ts` looks for "Finished" in the list of books, because the
  new filter contains the same word.

## Known limits

- Leaving a book within about 0.3 seconds of turning a page does not save that last page. This was already so before this slice.
- Kanso is also offered for unknown files of other types, because Android has no MIME type for most comics. It then says that it
  cannot open them.
- Scans stop at 8 levels of folders and 5000 files.

## Checks

- 1466 unit tests in 75 files; 292 browser tests (185 dev server, 107 production bundle). None skipped.
- All four parts of `./kanso test` pass: type check, lint, unit tests, browser tests. `./kanso apk` passes, and starts with `pnpm build`.
- Release build with R8: all 17 plugin methods and callbacks are still there.
- On a Pixel 10 Pro with Android 17, with synthetic files:
  - Browsing and reading with access to all files, and in a single picked folder without it. The scan of a watched folder was only
    tried in the picked folder.
  - A comic called `Tide #3 100% ü 港.cbz` opened from its folder. No copy was made, only its cover was stored.
  - A comic of 400 MB was added in 5.5 seconds, and showed its first page 1.9 seconds later.
  - "Open with" from the Files app and through `adb`, with the app closed and running. The copied book opened again after a force-stop.
  - A moved comic was reported as gone, and was the same book again after opening it from its new place.
  - Removing the books left the files in the folder. The test files and books are deleted again.

An earlier complete run had five failures. Two tests needed the changes above. Three more failed only on the dev server, while files of
the project were being edited. They passed when repeated three times, and in the complete run above, both without edits. That the dev
server reloaded the pages is likely, but was not proven.

## CI fix after the push

`storage.spec.ts`, "reopens reliably when reloaded in quick succession", failed once in CI with `Page.reload: Not attached to an
active page`. Neither Kanso nor this slice was the cause: the same error came up on a blank page without any script.

- **Cause**: Playwright reports a reload as committed shortly before Chromium accepts commands for the new document. A reload that is
  sent in between is refused. With a slowed down page, this happened in 66 of 2384 reloads.
- **Fix**: the test reloads with `window.location.reload()`, like the buttons of the app do. This failed in 0 of 1820 reloads under the
  same conditions. There are still five reloads in a row, each as soon as the new document exists, and the same checks after them.
- **Stress test** on two cores, all of `storage.spec.ts` ten times: 50 of 50 passed with 2 workers (CI uses 1). With 12 workers on two
  cores, the start often takes longer than the 5 seconds that the tests allow: 27 of 50 failed, before and after this slice alike.
  With 30 seconds, all 50 passed.

## How to run

- `./kanso web`: the app in the browser
- `./kanso phone`: on the phone with live reload
- `./kanso apk --install`: build and install `dist-apk/kanso-debug.apk`
- `./kanso test`: all checks
