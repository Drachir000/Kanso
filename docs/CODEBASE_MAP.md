# Codebase Map

Where things are and what must stay true. Update it when folders, entry points, stores, adapters or
workers change. Keep it under 300 lines.

## Startup flow

```text
main.tsx -> App.tsx (useStartup)
  -> services/app-startup.ts   startApp()
     -> adapters/index.ts      initAdapters(): picks Android or web, opens the DB, migrates it
     -> services/settings-service.ts   loadSettings()
  -> store/settings-store.ts, library-store.ts   hydrate(), then App.tsx colours <html>
```

`initAdapters()` runs once and is shared. After it resolves, services call `getAdapters()`.
Startup errors become a `StartupFailure` and a full-page message. They never show an empty library.

## Source

| Path                                                                 | Purpose                                                                                                                   |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `src/core/types.ts`                                                  | Domain models, one per database table, plus `AppSettings`                                                                 |
| `src/core/sql-statement.ts`, `app-path.ts`, `queue.ts`               | One-statement rule; paths inside the app's storage; async work one after another, or a few at a time                      |
| `src/core/tap-zones.ts`, `brightness-gesture.ts`, `reading-mode.ts`  | What a tap does; drags beside the left edge; flow, writing mode and which side is forward                                 |
| `src/core/themes.ts`, `color.ts`, `image-dimming.ts`                 | All theme colours; what the app derives from a custom theme; darker images                                                |
| `src/core/typography.ts`                                             | Preset profiles, slider ranges, defaults, schemas                                                                         |
| `src/core/fonts.ts`, `font-file.ts`                                  | Font choices and imported fonts; recognizes font files                                                                    |
| `src/core/reader-css.ts`, `publisher-css.ts`                         | Style sheets for chapters; makes the styles of a book adjustable                                                          |
| `src/core/scroll-window.ts`, `preload-window.ts`                     | Which chapters stay on the page while scrolling; which pages of a comic may be in memory                                  |
| `src/core/book-format.ts`                                            | Book or comic format from content first, file name second                                                                 |
| `src/core/magic-bytes.ts`, `image-size.ts`                           | Archives, image types and the size of an image from the first bytes                                                       |
| `src/core/zip-directory.ts`, `archive-headers.ts`, `archive-path.ts` | What a ZIP, RAR or 7z file says about itself, without unpacking it; names of the files in it                              |
| `src/core/comic-info.ts`, `natural-sort.ts`                          | Reads `ComicInfo.xml`; which files in an archive are junk; order of pages                                                 |
| `src/core/markup-tokens.ts`                                          | Splits XML and XHTML into tags and text                                                                                   |
| `src/core/chapter-text.ts`                                           | Paragraphs of a chapter with exact positions, for the indexer and the reader                                              |
| `src/core/epub-package.ts`                                           | Chapters and titles of an EPUB, without rendering                                                                         |
| `src/core/search-text.ts`                                            | Search terms, matches, sentences, excerpts                                                                                |
| `src/core/japanese-text.ts`, `sentence.ts`                           | Kana, kanji; which word is meant and its base form; the sentence around it in every language                              |
| `src/core/dictionary.ts`, `english-forms.ts`                         | What to look up, base forms, order of the results, what a dictionary pack looks like                                      |
| `src/core/dictionary-catalog.ts`, `dictionary-sources.ts`            | Dictionaries that can be installed, and for which language; allowed addresses                                             |
| `src/core/jmdict.ts`, `wordnet.ts`, `freedict.ts`, `dict-pack.ts`    | Read the original files in pieces; the rows of a pack. Shared with `dict:build`                                           |
| `src/core/anki-export.ts`, `vocab.ts`                                | Saved words as files for Anki and spreadsheets; searching them                                                            |
| `src/core/translation.ts`, `server-url.ts`                           | Settings, requests and answers of DeepL and LibreTranslate; addresses that people type                                    |
| `src/core/jellyfin.ts`                                               | Requests, answers and problems of Jellyfin; which position is newer                                                       |
| `src/core/series-parser.ts`, `spoiler-guard.ts`                      | Which series a book belongs to: metadata, `ComicInfo.xml`, title, file name; what may be shown                            |
| `src/core/library-filter.ts`                                         | Filters and orders of the library; names of languages                                                                     |
| `src/core/device-path.ts`                                            | Files of the device: extensions, storage kind, sorting                                                                    |
| `src/core/comic-settings.ts`, `comic-layout.ts`                      | Reading modes and `preset:comic`; where every page lies: pairs, position, steps, percent                                  |
| `src/core/display-copy.ts`                                           | How an image above 4096 px is shown, also long strips                                                                     |
| `src/core/image-file.ts`, `lightbox-transform.ts`                    | Original bytes with name and type; zoom, pan and dismiss rules of the image viewer                                        |
| `src/core/book-text.ts`                                              | Sort titles, authors and languages from messy metadata; `shorten()`                                                       |
| `src/core/highlight-colors.ts`, `annotation-export.ts`, `cfi.ts`     | Five highlight colours for every theme; a notebook as Markdown; order of bookmarks and highlights                         |
| `src/core/navigation-history.ts`, `menu-placement.ts`                | Places to return to after a jump; where a menu next to selected text goes                                                 |
| `src/core/file-name.ts`, `date-format.ts`                            | Safe names with a date for exported files; dates for people                                                               |
| `src/core/reading-progress.ts`, `reading-stats.ts`                   | Clamping, `formatPercent()`, `readStatusFor()` (finished from 99 %); reading time                                         |
| `src/core/setting-schemas.ts`, `backup-schema.ts`, `backup-merge.ts` | Schema of every setting; format of a backup; how two devices become one                                                   |
| `src/adapters/index.ts`                                              | Platform registry: `initAdapters()`, `getAdapters()`                                                                      |
| `src/adapters/database/`                                             | SQLite on both platforms, and dictionary packs. See [modules/database.md](modules/database.md)                            |
| `src/adapters/http/`                                                 | Requests to services and downloads. Asks for access to the local network                                                  |
| `src/adapters/filesystem/`                                           | App files and file pickers                                                                                                |
| `src/adapters/native/`                                               | Android features and their browser fallbacks. See [modules/android-native.md](modules/android-native.md)                  |
| `src/adapters/chunked-write.ts`, `read-response.ts`                  | Write large files on Android in pieces of 3 MB, and read them without growing a buffer                                    |
| `src/workers/sqlite.worker.ts`                                       | Owns the web database (OPFS works only in workers). A second one opens dictionary packs                                   |
| `src/workers/archive.worker.ts`, `archive/`                          | Unpacks comics with fflate, libarchive and UnRAR                                                                          |
| `src/workers/indexer.worker.ts`, `indexer/`                          | Reads the text of EPUB files for the search                                                                               |
| `src/workers/kuromoji.worker.ts`, `kuromoji/`                        | Splits Japanese sentences into words, offline. Starts only on request                                                     |
| `src/workers/dict-builder.worker.ts`, `dict-builder/`                | Turns downloaded files into a dictionary pack. One worker per build                                                       |
| `src/engines/comic/`                                                 | Comics: archive, metadata, images, preloader. See [modules/comic-engine.md](modules/comic-engine.md)                      |
| `src/engines/pinch.ts`, `edge-drag.ts`                               | Two fingers that spread; the brightness gesture. Used by both readers                                                     |
| `src/engines/epub/`                                                  | Ebook rendering. See [modules/epub-engine.md](modules/epub-engine.md)                                                     |
| `src/services/app-startup.ts`, `settings-service.ts`                 | Startup sequence and failure reasons; reads and writes `app_settings`, validated with Zod                                 |
| `src/services/library-service.ts`, `book-query.ts`                   | Import, reconnect, delete; book and cover files; `listBooks()`, `getBookById()`                                           |
| `src/services/series-service.ts`, `shelf-service.ts`                 | Grouping and every correction of a series; shelves                                                                        |
| `src/services/folder-service.ts`                                     | Access to folders, watched folders, scans                                                                                 |
| `src/services/library-records.ts`, `stored-values.ts`                | Old names of series, books kept apart, files seen by scans; one validated JSON value per key of `app_settings`            |
| `src/services/annotation-service.ts`                                 | Bookmarks, highlights, notes; copying and Markdown export                                                                 |
| `src/services/index-service.ts`                                      | `bookIndexer`: fills the search index in the background; `deleteText()`                                                   |
| `src/services/search-service.ts`, `glossary-service.ts`              | Search, first mentions, glossary of a series. See [modules/search-and-series.md](modules/search-and-series.md)            |
| `src/services/japanese-service.ts`                                   | Readings and base forms of words. See [modules/japanese-nlp.md](modules/japanese-nlp.md)                                  |
| `src/services/dictionary-service.ts`, `dict-builder-client.ts`       | Dictionary packs, `installCatalogPack()`, `lookupWord()`, `findGap()`                                                     |
| `src/services/vocab-service.ts`, `font-service.ts`                   | Saved words and their export; imported fonts, which `FontLoader` serves to a book                                         |
| `src/services/translation-service.ts`                                | `translatePassage()`: another app on Android, else DeepL or LibreTranslate                                                |
| `src/services/jellyfin-service.ts`, `-client`, `-covers`, `-sync`    | Servers, downloads, covers, sync. See [modules/jellyfin.md](modules/jellyfin.md)                                          |
| `src/services/progress-service.ts`                                   | Reading position; `ProgressSaver` saves it in time                                                                        |
| `src/services/stats-service.ts`, `backup-service.ts`                 | Reading time; backups. See [modules/backup-and-stats.md](modules/backup-and-stats.md)                                     |
| `src/services/system-service.ts`                                     | System bars, volume keys, brightness, selected text, app shown and hidden, launched files                                 |
| `src/services/media-service.ts`                                      | `exportImage()`: saves the exact bytes of an image                                                                        |
| `src/store/settings-store.ts`                                        | Current settings; `change()` saves at once, `adjust()` after a slider rests                                               |
| `src/store/library-store.ts`, `library-actions.ts`                   | Books, series, shelves, filters, import, opening a file; changes to series and shelves                                    |
| `src/store/explorer-store.ts`                                        | The open folder, selection, watched folders, scans                                                                        |
| `src/store/launch.ts`                                                | `watchDevice()`: files from other apps; scans and sync at the start and on return                                         |
| `src/store/reader-store.ts`                                          | The open ebook: engine, saver, controls, position, mode, styles, fonts                                                    |
| `src/store/comic-store.ts`                                           | The open comic: preloader, saver, controls, position, mode                                                                |
| `src/store/annotation-store.ts`                                      | Bookmarks, highlights and selected text of the open book; undo                                                            |
| `src/store/search-store.ts`                                          | Term, results and progress of the search in the open book                                                                 |
| `src/store/glossary-store.ts`, `vocab-store.ts`                      | Cards of a series; saved words; undo                                                                                      |
| `src/store/brightness-store.ts`, `stats-store.ts`, `backup-store.ts` | Brightness while a book is open; reading time; export and restore                                                         |
| `src/store/hint-store.ts`                                            | The reading on the screen; whether taps ask for one                                                                       |
| `src/store/dictionary-store.ts`, `pack-store.ts`                     | What the dictionary sheet shows; installed packs, and the installation that is running                                    |
| `src/store/translation-store.ts`                                     | The translation sheet, the connection test, messages about problems                                                       |
| `src/store/jellyfin-store.ts`                                        | The server on the screen, its books, running downloads, messages about problems                                           |
| `src/store/ui-store.ts`                                              | Pages, sections and panels in the history; image, toast, places to return to                                              |
| `src/pages/`                                                         | `LibraryPage`, `ExplorerPage`, `JellyfinPage`, `ReaderPage`, `SettingsPage`                                               |
| `src/components/`                                                    | `common/`, `library/`, `jellyfin/`, `reader/` (`SettingsSheet`, tabs in `settings/`), `settings/`, `panels/`, `lightbox/` |
| `src/styles/index.css`, `reader-themes.css`                          | Tailwind setup and safe-area helpers (`pt-safe-4`, `px-safe-4`, `pb-safe-6`); colours until the theme is known            |

`ReaderPage` looks the book up and shows `ComicReader` or `EbookReader`. They share `ReaderHud`, `use-reader-page.ts` and
`ReaderMessages`, but no store. `reader-store` refuses comics. The format in the database comes from the content, so a ZIP named `.cbr` is stored as `cbz`.

A book that was copied lives in `books/<id>.<ext>`, every cover in `covers/<id>.<ext>`. Import writes the files first
and the row last, delete does the opposite, so a listed book always has its file. The same goes for imported fonts:
`fonts/<id>.<ext>`, listed in the setting `customFonts`.

## Navigation

Addresses: `#/`, `#/series[/<id>]`, `#/shelves[/<id>]`, `#/explorer`, `#/jellyfin`, `#/settings`, `#/read/<id>`. `BottomNav` shows the sections
Library, Explorer, Jellyfin and Settings, and disappears in the reader.

- `openPage()` adds a step to the history. `openSection()` does not pile them up: from every section, Back leads to the
  library, and from there out of the app. The history state holds `depth`, the number of steps back to the first page.
- The folders above the open one are in the history state (`trail`), not in the address.
- Dialogs are panels like all others. `isDialog()` lists those that bring their own `<Toast>`.

## Library

```text
picker, explorer, "Open with", scan -> library-store / explorer-store -> importBookFiles()   one file at a time
  -> detectSeriesInfo() -> book row and series in one transaction -> bookIndexer.start()
```

- Series, shelves and what is remembered about them: [modules/search-and-series.md](modules/search-and-series.md).
- Files, access and "Open with" on Android: [modules/android-native.md](modules/android-native.md).
- `library-store.activity` is what the app is busy with, in words. Only one at a time. `launch.ts` waits for it.

## Settings

Every key of `AppSettings` is one row in `app_settings` with its own Zod schema, so a broken value never
affects another one. Typography and margins are saved per profile (`preset:<profile>`):
`textProfileFor(layout.chosen)` picks horizontal or vertical.

Comics have `preset:comic`, and `comicReadingModes` for the mode of single comics. The order is: choice for this comic,
`ComicInfo.xml`, default from the preset (`comicModeFor()`).

To add a typography setting: field, range, default and schema in `typography.ts`, a rule in `reader-css.ts`,
a control in `components/reader/settings/`.

## Image viewer

`uiStore.openLightbox(image)` shows any `ImageFile` on the whole screen. The viewer knows nothing about books, so
it is the same one for both readers. Ebooks call it through `FoliateWrapper.onImageActivate`, comics through
`comicStore.openPage()`, which reads the original from the archive again.

- The browser history only holds the marker `{ kind: 'lightbox' }`, never the bytes. Without an image, for example
  after a reload, the marker is ignored.
- `lightbox-gestures.ts` writes `transform` to the element directly. Only the toolbar is React state.
- It is a modal dialog, which covers the app's `<Toast>`. So it renders its own, and `App.tsx` leaves the other out.
- The image is never dimmed, and never drawn on a canvas.

## Annotations

```text
FoliateWrapper.onSelectionChange -> annotation-store.selection -> SelectionMenu -> highlightSelection()
  -> annotation-service (database first) -> store.highlights -> reader-store -> FoliateWrapper.addHighlight()
```

- `annotation-store` belongs to the open book. `reader-store` and `comic-store` open and close it, and only
  `reader-store` tells the engine what to draw.
- `SelectionMenu`, `HighlightEditor` and `BookmarkLabel` float over a page that stays usable. They are panels in
  `ui-store` like all others (`isFloating()`), so Back and Escape close them. They are gone after a reload.
- To add an action for selected text, add an entry to `actions` in `SelectionMenu.tsx`.
- `BookPanel` is the drawer with contents, bookmarks and notebook. Comics only have `ComicBookmarksPanel`.
- Every jump goes through `readerStore.jumpTo()`, `jumpToBook()` or `comicStore.jumpToBookmark()`, which remember the
  place before it. `PeekReturnPill` shows the newest one, which may be in another book.

## Search

```text
bookIndexer -> indexer.worker.ts -> book_chunks, book_text_fts
SelectionMenu, ReaderHud -> readerStore.lookUp() -> search-store -> search-service -> LookupPanel -> jumpToBook()
```

Details are in [modules/search-and-series.md](modules/search-and-series.md). What matters elsewhere:

- `LookupPanel` is the drawer with search, first mention and glossary. All tabs share one term.
- A look into another volume saves neither its position nor that it was opened, until the reader taps "Stay here".

## Kanji hints

```text
SelectionMenu "Hint", FoliateWrapper.onKanjiTap -> hint-store -> japanese-service -> kuromoji.worker.ts
  -> FoliateWrapper.followPassage() -> panel `kanji-hint` -> KanjiHint
```

Off in every book, one word at a time, gone with the next tap. Details: [modules/japanese-nlp.md](modules/japanese-nlp.md).

## Dictionary and translation

```text
SelectionMenu, KanjiHint -> dictionary-store -> dictionary-service -> packs -> DictSheet -> vocab-store -> VocabPanel
SelectionMenu -> translation-store -> translation-service -> Android's chooser, or a service -> TranslateSheet
```

`DictSheet` offers the dictionary that is missing: `PackInstall` -> pack-store -> download -> dict-builder.worker.ts -> import.
`DictSheet` and `TranslateSheet` leave the page usable. Packs, keys and "Saved words" are also in the settings, where
`#/settings/dictionaries` and `#/settings/translation` lead to a section. Details: [modules/japanese-nlp.md](modules/japanese-nlp.md).

## Jellyfin

```text
JellyfinPage -> jellyfin-store -> jellyfin-service -> server; downloads -> importBookFiles() -> library
reader-store, comic-store -> bookFinished(), syncAfterReading(), receiveNewerPosition(); library-store -> markBook()
```

Books from a server are ordinary books. Reading never waits for a sync. Details: [modules/jellyfin.md](modules/jellyfin.md).

## Android

| Path                                                                            | Purpose                                                                       |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `android/app/src/main/java/app/kanso/reader/KansoNativePlugin.kt`               | Custom plugin `KansoNative`                                                   |
| `android/app/src/main/java/app/kanso/reader/DeviceFiles.kt`                     | Lists, reads and copies files of the device                                   |
| `android/app/src/main/java/app/kanso/reader/Downloads.kt`                       | Downloads into the app files that can be cancelled                            |
| `android/app/src/main/java/app/kanso/reader/KansoWebView.kt`                    | Hides Android's toolbar for selected text inside books                        |
| `android/app/src/main/res/layout/capacitor_bridge_layout_main.xml`              | Puts that WebView in the place of Capacitor's                                 |
| `android/app/src/main/java/app/kanso/reader/MainActivity.java`, `VolumeKeys.kt` | Registers the plugin; volume keys; forgets an old "Open with" after a restart |
| `src/adapters/native/kanso-native.ts`                                           | TypeScript side of the plugin, `orFallback()`                                 |
| `src/adapters/native/android-back-button.ts`                                    | Android Back: history first, then leaves the app                              |
| `android/app/src/main/res/xml/network_security_config.xml`                      | Allows plain HTTP, but not to books                                           |
| `capacitor.config.ts`                                                           | App id, system bars; live-reload URL from `KANSO_LIVE_RELOAD_URL`             |

`capacitor.settings.gradle` and `capacitor.build.gradle` are generated by `cap sync` but committed.

`orFallback()` covers a native part that is older than the app. `exportImageLossless` deliberately does not fall back, so a failed save is never reported as saved.

## File storage

|                              | Web                                           | Android                                        |
| ---------------------------- | --------------------------------------------- | ---------------------------------------------- |
| `storageKind` for app files  | `opfs`                                        | `internal`                                     |
| Location                     | OPFS `app-files/`, or IndexedDB `kanso-files` | app data folder, `app-files/`                  |
| Explorer and watched folders | copied                                        | read in place: `external`, or `saf_uri`        |
| "Import book", "Open with"   | copied                                        | copied; `file://` addresses are read in place  |
| Reading                      | direct                                        | through the WebView's local server, not base64 |

`isOwnFile(storageKind)` tells whether Kanso may delete a file. A file of the user is never changed or deleted, and there is no
method that could. If it is gone, the reader says so, and importing it from its new place connects it with the book again.

## Tooling and tests

| Path                                   | Purpose                                                                         |
| -------------------------------------- | ------------------------------------------------------------------------------- |
| `kanso`                                | The CLI. Selects Node 24+, JDK 21 and the SDK by itself                         |
| `scripts/build-dict-db.ts`             | `pnpm dict:build`: builds dictionary packs from JMdict, KANJIDIC2 or word lists |
| `eslint.config.js`                     | Lint rules and layer boundaries                                                 |
| `.github/workflows/ci.yml`             | One job for checks and build, five parallel ones for browser tests              |
| `tests/unit/`                          | Vitest, Node environment by default, network disabled                           |
| `tests/unit/schema-lock.test.ts`       | Fails if migration 1 and the DDL in `SPEC.md` differ                            |
| `tests/unit/eslint-boundaries.test.ts` | Proves the layer rules fire                                                     |
| `tests/helpers/`                       | Row builders, on-disk database, in-memory adapters, DOM parsing                 |
| `tests/fixtures/`                      | Builds EPUB, comic, ZIP, RAR, image and font files; no real books               |
| `tests/e2e/`                           | Playwright. Fails on any console warning, error or outside request              |

Playwright runs two projects: `dev-server` (everything) and `built-bundle` (boot, theme, reader, modes,
settings, image viewer, comic import, comic viewer, annotations, search, series, shelves, explorer, kanji hints, dictionary, translation, Jellyfin, stats and backups on the production
build, where workers, WASM, fonts, the dictionary and code loaded on demand can break).

## Invariants

- Layers import downward only: UI and stores -> services and engines -> adapters and workers -> core.
- `@capacitor/*`, `@capgo/*` and `@sqlite.org/*` are imported only in `src/adapters` and `src/workers`.
- `foliate-js` is imported only in `src/engines/epub`. Comics never go through it.
- `fflate`, `libarchive.js`, `node-unrar-js` and `@patdx/kuromoji` are imported only in `src/workers`.
- A comic archive that is cut off or encrypted is refused, never imported with a part of its pages.
- Only positions with `reason: 'navigation'` are saved, and nothing may resize the page while reading.
- In comics, only `ComicScroller` events `onMove` are saved. Opening, rotating and other settings never are.
- At most 4 pages of a comic are in memory (6 with two pages side by side). Only `ComicPreloader` creates and
  revokes their addresses.
- Which side is forward is decided by `stepTowards()` alone, for taps, keys and swipes.
- Styles that move text go into `BookStyles.layout`, all others into `paint`. Nobody checks where the text
  went after a change of `paint`.
- Theme colours are defined in `core/themes.ts` only. The app uses `var(--kanso-…)`, chapters get values.
- The engine styles `<ruby>` of the publisher, but never adds any. Readings of Kanso float over the page.
- Nothing loads the analyzer or a dictionary pack before the reader asks for a word. Both are unloaded with the book.
- Tokens are only sent in a header, never in an address, and never to where a redirect leads.
- Packs are never written to, and never downloaded without a tap. Keys of services are in no message, error or log.
- Object URLs are revoked by whoever created them.
- What the reader has decided about a series is never undone by an import, a scan or "Find series".
- Files outside of the app's own folder are only ever read. Scans never run while a book is open.
- A tap on selected text, a highlight or a floating panel never turns the page or shows the controls.
- Highlights are drawn from the app's document. Chapters never get `allow-scripts`.
- Exported images are the bytes from the book. Nothing on that way may decode and encode them again.
- One SQL statement per `execute()` or `query()` call. Never nest `transaction()` calls.
- Nothing behind the place of the reader may reach a first-mention result, not even as a part of an excerpt.
- Text positions come from `ChapterTextBuilder` only, for the index and for the page.
- The text of a book leaves the search index before its rows are deleted.
- Backups contain what is in `KansoBackupV1Schema` and nothing else: no keys, tokens or paths. Books are matched by `file_hash`.
- The brightness and the volume keys belong to the system again as soon as the reader is left or hidden.
- No internal terms (slice and phase names, spec references) in anything a user can see.
