You are implementing **Phase 4, Slice 10 (3-Tier Series Auto-Grouping, Shelves, Device File Explorer & Android Intents)** for **Kanso**, closing out Phase 4 with full library organization, native Android 17 file browsing & `"Open With"` integration, and a verified APK build.

### 1. Mandatory Pre-Read (Do This First)
Read these files completely before designing your plan:
- `AGENTS.md` (4-layer boundaries, single-statement SQLite rule, Web + Android graceful degradation, zero internal UI leakage, Definition of Done)
- `VISION.md` (Pillar 6: Library Interface, 3-Tier Automatic Series Grouping, Local Device File Explorer & Android Intents)
- `ARCHITECTURE.md` (4-layer rules, directory structure, Phase 4 Slice 10 scope)
- `SPEC.md` (§2 Android Intent Filters & `MANAGE_EXTERNAL_STORAGE`, §3 `series` / `shelves` / `book_shelves` / `watched_folders` / `books.storage_kind`, §4 `FileSystemAdapter` & `NativeHooksAdapter.getLaunchIntentFile`, §5 `KansoNativePlugin` items #1, #2, #3, #8; Slice 10 acceptance criteria)
- `docs/CODEBASE_MAP.md`, `docs/DECISIONS.md`, `docs/modules/search-and-series.md`, `docs/modules/android-native.md`, and `docs/modules/comic-engine.md`

Do NOT read past `devlog/` slices.

---

### 2. Exact Scope for Slice 10 (Deliverables)
Implement strictly Slice 10:

1. **Layer 1 Pure 3-Tier Series Parser (`src/core/series-parser.ts`)**
   - Implement deterministic, zero-DOM 3-tier series extraction & normalization (`detectSeriesInfo(input)`):
     - **Tier 1 (EPUB3 & Calibre Metadata):** `belongs-to-collection` (`collection-type="series"` or untyped collection with `group-position`) and `calibre:series` + `calibre:series_index`.
     - **Tier 2 (`ComicInfo.xml`):** `<Series>`, `<Number>` (falling back to `<Volume>` when `<Number>` is absent), already parsed by `src/core/comic-info.ts`.
     - **Tier 3 (Smart Filename / Title Heuristics):** Extracts series root + numeric index from common English, German, and Japanese volume patterns (`Vol. 03`, `Volume 12`, `v3`, `#12`, `Book 2`, `Part 4`, `Band 3`, `第3巻`, `第03巻`, `（3）`, `[03]`, trailing volume number), stripping release junk (`[Digital]`, `(2024)`, file extensions) cleanly while avoiding false positives on standalone years (`1984`, `2001`).
   - Implement series-name canonicalization (`normalizeSeriesKey(name)`) so minor spacing/casing/punctuation differences (`"Slime"` vs `"slime"`, `"Re:Zero "` vs `"Re:Zero"`) merge into the same series cleanly, and natural volume ordering (`seriesIndex` numeric ascending, falling back to `naturalCompare(sortTitle)`).
   - Pure library filter & sort helper (`filterAndSortBooks`) supporting format (`all` | `ebook` | `comic`), language, read status (`all` | `unread` | `reading` | `finished`), shelf ID, search query, and sort order (`last_opened` | `title` | `author` | `added_at`).

2. **Layer 3 Series, Shelves & Watched Folders Services (`src/services/`)**
   - **Extend `src/engines/epub/book-metadata.ts`:** Extract EPUB3 `belongs-to-collection` + `group-position` and Calibre `calibre:series` + `calibre:series_index` from OPF metadata during import (zero schema changes).
   - **Extend `src/services/library-service.ts` (and/or dedicated `src/services/series-service.ts` + `shelf-service.ts`):**
     - **Automatic Series Grouping on Import:** Runs the 3-tier cascade on every newly imported EPUB or Comic, matches existing `series` by canonical key (creating a new `series` row with `auto_detected = 1` if needed), and sets `books.series_id` + `books.series_index`. Also provide a clean `autoGroupUngroupedBooks()` helper for already-imported books (strictly preserving any series where `auto_detected = 0` or manually assigned books!).
     - **Manual Series Management:**
       - `listSeries()` (with volume count, cover art of earliest/latest volume, overall read progress)
       - `renameSeries(seriesId, newName)` (marks `auto_detected = 0`)
       - `mergeSeries(sourceSeriesId, targetSeriesId)` (moves all books & `series_glossary` entries cleanly into `targetSeriesId`, deletes source, marks `auto_detected = 0`)
       - `assignBookToSeries(bookId, seriesId | null, seriesIndex?)` (supports splitting a book out or moving to another series)
       - `reorderSeriesBooks(seriesId, orderedBookIds)` (updates `series_index` cleanly using single-statement updates inside a transaction)
     - **Custom Shelves / Folders (`shelves` + `book_shelves` tables):**
       - `listShelves()`, `createShelf(name)`, `renameShelf(id, name)`, `deleteShelf(id)`
       - `addBookToShelf(bookId, shelfId)`, `removeBookFromShelf(bookId, shelfId)`, `setBookShelves(bookId, shelfIds)`
     - **Watched Folders (`watched_folders` table) & Direct Import From Explorer / Intent:**
       - `listWatchedFolders()`, `addWatchedFolder(path, displayName)`, `removeWatchedFolder(id)`
       - `scanWatchedFolder(folderId)` / `scanAllWatchedFolders()`: enumerates supported ebook/comic files recursively (bounded depth/safeguards), skips already-imported files cleanly (by path / SHA-256 `file_hash`), imports new ones, and updates `watched_folders.last_scanned_at`.
       - Support opening/importing a file directly from Android external path (`storage_kind = 'external'`), SAF URI (`storage_kind = 'saf_uri'`), or an Android `"Open With"` intent cleanly—avoiding unnecessary slow full-file copies over the JS bridge when reading external files directly on Android!

3. **Layer 2 & Native Android 17 Kotlin Plugin (`KansoNativePlugin.kt`, `MainActivity.java`, `AndroidManifest.xml`, `src/adapters/`)**
   - **Android Manifest (`android/app/src/main/AndroidManifest.xml`):**
     - Declare `<uses-permission android:name="android.permission.MANAGE_EXTERNAL_STORAGE" />` (never requested on app startup—only when the user explicitly requests All Files Access inside the Device File Explorer!).
     - Register `ACTION_VIEW` intent filters matching `SPEC.md §2` for `.epub`, `.cbz`, `.cbr`, `.cb7` (MIME types: `application/epub+zip`, `application/vnd.comicbook+zip`, `application/vnd.comicbook-rar`, `application/x-cbz`, `application/x-cbr`, `application/x-cb7`, plus path-pattern / `application/octet-stream` fallback filters so Android Files & Chrome Downloads reliably offer Kanso in `"Open With"`!).
   - **Kotlin `KansoNativePlugin.kt` & `MainActivity.java`:**
     - `requestAllFilesAccess()`: launches `Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION` (`Uri.parse("package:" + context.packageName)`) with fallback to `ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION`, resolving with updated `Environment.isExternalStorageManager()` status when the user returns.
     - `listDirectory({ path })`: safely enumerates readable directories and supported ebook/comic files (`.epub`, `.cbz`, `.cbr`, `.cb7`, `.mobi`, `.azw3`, `.fb2`), returning `DirectoryEntry[]` sorted cleanly (directories first, then natural file order); returns clean errors on unreadable paths without crashing.
     - `getDefaultStorageRoots()`: returns real available Android roots (e.g., Internal Storage `/storage/emulated/0`, `Download`, `Books`, `Manga`, `Documents` when present).
     - `readFileChunk({ path, uri, offset, length })` + `statFile({ path, uri })` (and/or local WebView stream/file handle if faster, matching `SPEC.md §5`): reads large external files & `content://` SAF URIs in safe chunks (<= 4 MB) without OOM or Binder errors!
     - **Android SAF Fallback:** Provide a clean Kotlin/adapter SAF folder/file picker (`ACTION_OPEN_DOCUMENT_TREE` / `ACTION_OPEN_DOCUMENT` with `takePersistableUriPermission`) so users who prefer NOT to grant All Files Access can still pick a folder and browse/import books cleanly.
     - **Android `"Open With"` Launch & Warm Intent Handling:**
       - Ensure `getInitialIntentFile()` returns `{ path, name, storageKind: 'external' | 'saf_uri' }` on cold start (extracting real display name via `OpenableColumns.DISPLAY_NAME` for `content://` URIs!) and clears it once consumed so reloads don't re-open it infinitely.
       - Wire `MainActivity.onNewIntent(Intent)` to forward warm `"Open With"` intents to `KansoNativePlugin` (emitting a `launchIntentFile` event via `NativeHooksAdapter` so Kanso immediately imports/opens the file even when already running!).
     - Verify R8/ProGuard keep rules in `proguard-rules.pro` keep every method on `KansoNativePlugin` via a release build check!
   - **Web Graceful Degradation (`src/adapters/filesystem/web-fs.ts`):**
     - Support browser **File System Access API** (`window.showDirectoryPicker()`) where available (Chromium on CachyOS/Windows) to browse local folders inside `ExplorerPage.tsx` and import selected books cleanly.
     - On browsers without `showDirectoryPicker` (e.g., Firefox / restricted contexts), show a clean, helpful non-technical fallback with a direct **"Import Books from Device"** picker button—zero crashes, zero dead UI!

4. **Layer 4 Full Library, Series, Shelves & Device Explorer UI (`src/pages/`, `src/components/`)**
   - **App Navigation (`src/components/common/BottomNav.tsx`):**
     - Clean, safe-area-aware bottom nav bar (mobile) / compact top/side nav (desktop) for **Library**, **Explorer**, and **Settings** (hidden while inside `ReaderPage`! Do **NOT** add a Jellyfin tab yet—that belongs to Slice 13!).
   - **Upgraded `LibraryPage.tsx` + `SeriesView.tsx` + `ShelfManager.tsx`:**
     - Dedicated library tabs: **All Books**, **Series**, **Shelves** (with **Continue Reading** prominent at top on All Books / quick filter).
     - Clean filter & sort bar: filter by Format (All / Books / Comics), Language (populated from library languages), Read Status (All / Unread / Reading / Finished); sort by Last Read, Title, Author, Date Added; plus instant title/author filter box.
     - **Series Tab (`SeriesView.tsx`):** Series cover stacks with volume count & progress; tapping a series opens its ordered volume list (`series_index` ascending) + its **Series Glossary** (from Slice 09!) + full manual controls (**Rename**, **Merge into another series**, **Reorder volumes**, **Remove from series**, **Add books to series**).
     - **Shelves Tab (`ShelfManager.tsx`):** Create, rename, delete custom shelves; view books in a shelf; assign/unassign shelves cleanly from any book's actions menu (`BookActionsDialog`).
   - **Device File Explorer (`src/pages/ExplorerPage.tsx`):**
     - On Android: checks `hasAllFilesAccess()`; if not granted, presents a clear, calm explanation with **"Grant All Files Access"** button AND **"Pick Folder Instead (SAF)"** fallback button. Once granted (or via SAF / desktop `showDirectoryPicker`), lets the user navigate folders with breadcrumbs, filter supported ebook/comic files, tap any file to **Import & Open** immediately (or multi-select to import), and toggle **"Watch Folder"** + **"Scan Now"** to auto-import new files from `/Books`, `/Manga`, `/Downloads`, etc.
   - **Launch Intent Handler (`App.tsx`):** On startup and on warm `launchIntentFile` events, automatically imports (or deduplicates to existing book) and opens the launched book straight into `ReaderPage`.

---

### 3. Explicit Out-of-Scope Guardrails (Do NOT Implement Yet)
- Do NOT implement Kuromoji kanji hints, offline JMdict/KANJIDIC2 dictionary, Saved Vocab / Anki export, or Android `ACTION_PROCESS_TEXT` / DeepL translation (Slices 11–12).
- Do NOT implement Jellyfin REST client or Jellyfin navigation tab (Slice 13).
- Do NOT implement hardware volume-key interception, edge brightness gesture, dark-mode image dimming, reading stats UI, or JSON backup/restore (Slice 14).
- Do NOT alter the locked SQLite DDL in `SPEC.md §3`.
- Zero internal terminology ("Slice 10", "Phase 4", etc.) anywhere in user-facing UI.

---

### 4. Technical Pitfalls & Invariants to Guard Against
- **Never Clobber Manual Series Edits:** Once a user renames, merges, or manually reorders a series (`auto_detected = 0`), running auto-grouping or importing new volumes must respect the manual series structure.
- **External vs Internal Storage Paths on Android:** When importing from Device Explorer with All Files Access, decide clearly whether Kanso reads directly from `storage_kind = 'external'` (fast, zero 400 MB duplicate storage on the phone!) or copies internally—if reading `'external'` directly, handle the case where the user later moves/deletes the external file gracefully with a clear message, and NEVER delete the user's external file on `deleteBook()`! (Only delete internal `app-files/` copies on `deleteBook()`!) Record this decision clearly in `docs/DECISIONS.md`!
- **`content://` SAF URI Lifetimes on Android `"Open With"`:** Temporary `ACTION_VIEW` `content://` URIs granted by Chrome Downloads or Files expire after the activity restarts! For temporary launch intents without persistable permissions, copy the file into Kanso's internal app storage (`storage_kind = 'internal'`) on import so reopening from Continue Reading always works after a force-stop.
- **Strict 4-Layer Boundaries & Single-Statement SQLite Rule:** Keep all Capacitor/Kotlin plugin calls inside `src/adapters/`, and update `SPEC.md §4`/`§5` if adding any small helper method (e.g., `onLaunchIntentFile`, `statFile`, `pickDirectory`).

---

### 5. Required Test Coverage
1. **Vitest Unit & Integration Tests (`tests/unit/`):**
   - `series-parser.test.ts`: exhaustive tests across all 3 tiers:
     - Tier 1: EPUB3 `belongs-to-collection` + `group-position` & Calibre `calibre:series` + `calibre:series_index`
     - Tier 2: `ComicInfo.xml` `<Series>` + `<Number>` / `<Volume>`
     - Tier 3: filename/title patterns (`Vol. 03`, `v3`, `#12`, `Book 2`, `第3巻`, `Band 4`, trailing numbers, ignoring years like `1984`)
     - Priority order (Tier 1 beats Tier 3; Tier 2 beats Tier 3) and series-name normalization.
   - `series-service.test.ts` & `shelf-service.test.ts`: auto-grouping on import, manual rename/merge (including migrating `series_glossary` entries!), split, reorder, custom shelves CRUD & many-to-many assignment, library filter/sort combinations, and watched folder scan deduplication (mocked `FileSystemAdapter`).
   - `deleteBook()` safety test: deleting an `'external'` book removes the DB row & cover cache but **NEVER** calls delete on the user's external source file!
   - `android-fs.test.ts` / `native-hooks.test.ts`: chunked external reading, SAF fallback, and cold/warm launch intent handoff against mocked Kotlin plugin.
2. **Playwright Web E2E Tests (`tests/e2e/library-organization.spec.ts` — dev server AND production bundle):**
   - **3-Tier Series Auto-Grouping:** Import synthetic EPUBs (with EPUB3 `belongs-to-collection` and filename-only patterns) and synthetic CBZs (with `ComicInfo.xml` `<Series>` + `<Number>`) → switch to **Series** tab → verify all 3 tiers auto-grouped cleanly with volumes in natural numeric order (e.g., Vol. 2 before Vol. 10).
   - **Manual Series Tools:** Rename a series, merge two series, reorder volumes, split a book out, reload page, and verify persistence.
   - **Shelves, Filters & Sorts:** Create two custom shelves, assign books via book actions menu, filter by shelf, format (EPUB vs Comic), read status, language, and sort by Title / Author / Date Added / Last Read; verify persistence across reload.
   - **Explorer Graceful Web Flow:** Navigate to **Explorer** via `BottomNav`, verify clean folder/browser UI with zero console errors (test mocked `showDirectoryPicker` / directory listing flow AND fallback import flow), verify `BottomNav` hides while reading a book, and verify Android Back / browser Back navigation.

---

### 6. Workflow & Definition of Done (Mandatory)
1. **Plan Mode First:** Present a concrete implementation plan detailing the 3-tier series parser, manual series/shelf UX, Kotlin `KansoNativePlugin.kt` methods + `AndroidManifest.xml` intent filters + SAF fallback, external-file storage vs internal-copy strategy, files to create/modify, and tests. **WAIT for my explicit approval before editing any files.**
2. **Immediate `devlog/` Recording:** Immediately after plan approval, save:
   - `devlog/phase-4/slice-10/prompt.md` (this prompt verbatim)
   - `devlog/phase-4/slice-10/plan.md` (the confirmed implementation plan)
3. **Living Documentation Updates:**
   - Update `docs/CODEBASE_MAP.md` (<= 300 lines), `docs/modules/search-and-series.md` (3-tier series detection & shelves), `docs/modules/android-native.md` (All Files Access, SAF fallback, chunked external reads, `"Open With"` intents, R8 rules), `docs/DECISIONS.md` (external-file safety, intent import copy, etc.), `SPEC.md` (any §4/§5 updates), `ARCHITECTURE.md` file tree, and `README.md` (mark Phase 4 complete).
4. **Full End-of-Phase Verification (Mandatory):**
   - Run `./kanso test` (typecheck, lint, Vitest, Playwright on dev + prod bundle — all passing, zero skipped/weakened tests).
   - Run `pnpm build`.
   - **Mandatory Android Build + R8 Check:** Run `./kanso apk` (verify clean Kotlin compilation + `dist-apk/kanso-debug.apk`) AND verify a release R8 build preserves all `KansoNativePlugin` methods. If your Pixel 10 Pro is connected via ADB, optionally verify `listDirectory`, external file open, and an `adb shell am start -a android.intent.action.VIEW` `"Open With"` intent test (cleaning up test files afterward).
5. **Handoff & Git Protocol:**
   - Write `devlog/phase-4/slice-10/done.md` and mirror **"What Was Built & How to Run / Verify"** in chat.
   - Create **ONE** clean SSH-signed Conventional Commit on `main` (`feat(slice-10): ...`, no trailers) and push via SSH to `origin main`.
