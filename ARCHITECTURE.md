# Kanso — System Architecture & Implementation Roadmap

## 1. Architectural Overview
Kanso uses a **Web-First Core inside a Capacitor 9 Native Android Shell**. All UI, book rendering, archive unpacking, full-text indexing, Japanese morphological analysis, and library orchestration live in a strict TypeScript/React codebase that runs identically in:
1. **Android 17 (Pixel 10 Pro)**: Wrapped via Capacitor 9 with a focused Kotlin plugin (`KansoNativePlugin.kt`) for native SQLite, All Files Access, MediaStore lossless gallery export, volume keys, screen brightness, `ACTION_PROCESS_TEXT`, and `"Open With"` intents.
2. **Local Desktop Web App / PWA (CachyOS Linux & Windows)**: Runs directly in a local browser using Web Adapters (File System Access API / file picker + SQLite WASM/OPFS) with zero duplicated UI code.

---

## 2. Strict 4-Layer Architecture & Dependency Rules

Dependencies MUST flow strictly downward (`Layer 4 → Layer 3 → Layer 2 → Layer 1`). Reverse imports or layer-skipping imports are forbidden.

```text
┌──────────────────────────────────────────────────────────────────────┐
│ Layer 4: Presentation & State  (src/pages/, src/components/, store/) │
│   React 19 views, HUD, Lightbox, Settings, Zustand stores            │
├──────────────────────────────────────────────────────────────────────┤
│ Layer 3: Engines & Services    (src/engines/, src/services/)         │
│   EPUB engine, Comic engine, FTS5 indexer, Library, Japanese,        │
│   Search/First-Mention, Jellyfin client, Translation, Backup         │
├──────────────────────────────────────────────────────────────────────┤
│ Layer 2: Platform Adapters & Workers (src/adapters/, src/workers/)   │
│   FileSystemAdapter, DatabaseAdapter, NativeHooksAdapter             │
│   (Android Capacitor impl vs Web/PWA impl) + Web Workers             │
├──────────────────────────────────────────────────────────────────────┤
│ Layer 1: Pure Domain Core      (src/core/)                           │
│   Zero DOM, zero React, zero Capacitor, zero I/O, zero network       │
│   Magic bytes, natural sort, series parser, spoiler guard, kana, TSV │
└──────────────────────────────────────────────────────────────────────┘
```

### Layer Boundary Rules
- **`src/core/` (Layer 1)**: Pure TypeScript functions & domain types only. Every function must be deterministic and testable in plain Node/Vitest without DOM mocks.
- **`src/adapters/` (Layer 2)**: Exports platform-agnostic TypeScript interfaces plus factory selection (`Capacitor.isNativePlatform()` → Android implementation vs Web implementation). Contains the ONLY direct imports of `@capacitor/*`, `@capgo/capacitor-fast-sql`, or `KansoNativePlugin`.
- **`src/workers/` (Layer 2)**: Dedicated module Web Workers (`archive.worker.ts`, `kuromoji.worker.ts`, `indexer.worker.ts`) communicating via typed message contracts so heavy WASM/NLP/indexing work never blocks 120Hz scrolling or page turns.
- **`src/engines/` & `src/services/` (Layer 3)**: Coordinate engines, workers, and persistence using Layer 2 adapters and Layer 1 pure logic.
- **`src/components/` & `src/store/` (Layer 4)**: Thin reactive views and Zustand stores. No raw SQL queries, no direct Capacitor plugin calls, no raw `fetch()` to Jellyfin/DeepL.

---

## 3. Project Directory Structure

```text
Kanso/
├── AGENTS.md                        # Agent operating manual & non-negotiable rules
├── CLAUDE.md                        # Single-line pointer (@AGENTS.md) for Claude Code
├── VISION.md                        # Full product vision & user requirements
├── ARCHITECTURE.md                  # Architecture, directory tree & 14-slice roadmap
├── SPEC.md                          # Locked tech stack, SQLite DDL, contracts & AC
├── README.md                        # Living user/developer documentation
├── kanso                            # Single executable CLI (web, phone, apk, test, doctor)
├── .gitignore
├── package.json
├── pnpm-lock.yaml
├── tsconfig.json
├── vite.config.ts
├── vitest.config.ts
├── playwright.config.ts
├── capacitor.config.ts
├── .github/
│   └── workflows/
│       └── ci.yml                   # Typecheck, lint, Vitest + Playwright JUnit check runs
├── docs/                            # Living agent-optimized codebase documentation
│   ├── CODEBASE_MAP.md              # High-signal module map (<= ~300 lines)
│   ├── DECISIONS.md                 # Architectural Decision Records (ADRs)
│   └── modules/                     # Focused per-subsystem architecture notes
│       ├── database.md
│       ├── epub-engine.md
│       ├── comic-engine.md
│       ├── search-and-series.md
│       ├── japanese-nlp.md
│       ├── jellyfin.md
│       └── android-native.md
├── devlog/                          # Automated historical archive (ignored during normal coding)
│   ├── templates/
│   └── phase-1/
│       └── slice-01/                # One folder per slice
│           ├── prompt.md
│           ├── plan.md
│           └── done.md
├── patches/                         # pnpm patches for dependencies (foliate-js, kuromoji, fast-sql)
├── scripts/
│   └── build-dict-db.ts             # Compiles JMdict/KANJIDIC2 or word lists into dictionary packs
├── public/
│   ├── manifest.webmanifest
│   ├── icons/
│   └── licenses/                    # License texts of bundled fonts, archive libraries & dictionary
├── src/
│   ├── main.tsx
│   ├── App.tsx
│   ├── styles/
│   │   ├── index.css                # Tailwind v4 + theme CSS variables + safe-area helpers
│   │   └── reader-themes.css        # Colours until the saved theme is known
│   ├── core/                        # LAYER 1: Pure domain logic (100% unit-testable)
│   │   ├── types.ts                 # Shared domain models (Book, Series, Progress, etc.)
│   │   ├── magic-bytes.ts           # Archive (ZIP/RAR4/RAR5/7z) & image signature sniffer
│   │   ├── image-file.ts            # ImageFile payload, file name, type & size for people
│   │   ├── lightbox-transform.ts    # Zoom around a point, pan limits, dismiss thresholds
│   │   ├── natural-sort.ts          # Natural numeric page & volume comparator
│   │   ├── comic-info.ts            # ComicInfo.xml parser & image filter rules
│   │   ├── image-size.ts            # Image width & height from header bytes
│   │   ├── comic-settings.ts        # Comic reading modes, preset:comic schema & defaults
│   │   ├── comic-layout.ts          # Slots, 2-up pairing, wide pages, position & step math
│   │   ├── preload-window.ts        # Which comic pages stay in memory
│   │   ├── display-copy.ts          # Display copies above 4096 px, long strips as columns
│   │   ├── zip-directory.ts         # ZIP central directory reader (incl. ZIP64)
│   │   ├── archive-headers.ts       # RAR4/RAR5/7z: complete, solid, encrypted?
│   │   ├── archive-path.ts          # Entry name decoding & path normalization
│   │   ├── series-parser.ts         # 3-tier series extraction, name keys & volume order
│   │   ├── library-filter.ts        # Filters & sort orders of the library
│   │   ├── device-path.ts           # Files of the device: extensions, storage kind, sorting
│   │   ├── queue.ts                 # Runs async work one after another
│   │   ├── spoiler-guard.ts         # Spoiler-free First-Mention boundary filter & ranking
│   │   ├── search-text.ts           # Query normalization, matches, sentences & excerpts
│   │   ├── chapter-text.ts          # Paragraphs & character offsets, for indexer and reader
│   │   ├── markup-tokens.ts         # Tolerant XML/XHTML tokenizer
│   │   ├── epub-package.ts          # Spine, titles & contents of an EPUB
│   │   ├── japanese-text.ts         # Kana, kanji, sentence extraction, token matching, base forms
│   │   ├── sentence.ts              # Sentence around a word, for every language
│   │   ├── dictionary.ts            # Lookup candidates, ranking & pack metadata
│   │   ├── english-forms.ts         # Base forms of English words
│   │   ├── dictionary-catalog.ts    # Dictionaries to install, which one fits a language, FreeDict list
│   │   ├── dictionary-sources.ts    # Allowed download addresses, shared with vite.config.ts
│   │   ├── jmdict.ts, wordnet.ts, freedict.ts # Readers of the original files, piece by piece
│   │   ├── element-cutter.ts        # Cuts elements out of XML that arrives in pieces
│   │   ├── dict-pack.ts             # Tables & rows of a dictionary pack
│   │   ├── vocab.ts                 # Filter for saved words
│   │   ├── translation.ts           # DeepL / LibreTranslate requests, answers & settings
│   │   ├── book-format.ts           # Book & comic format detection, content before extension
│   │   ├── book-text.ts             # Sort titles & metadata normalization
│   │   ├── reading-progress.ts      # Percent, read status thresholds
│   │   ├── tap-zones.ts             # Five tap zones, presets & RTL/vertical-rl mirroring math
│   │   ├── brightness-gesture.ts    # Strip beside the Back gesture, dead zone, drag -> brightness
│   │   ├── image-dimming.ts         # When and how much images are dimmed
│   │   ├── reading-stats.ts         # Sessions, idle limit, totals & durations for people
│   │   ├── setting-schemas.ts       # Zod schema of every setting, shared with backups
│   │   ├── reading-mode.ts          # Flow & writing-mode resolution, forward direction
│   │   ├── scroll-window.ts         # Which chapters stay mounted in continuous scroll
│   │   ├── color.ts                 # Hex parsing, mixing, WCAG contrast
│   │   ├── themes.ts                # Built-in & custom themes, derived app colours
│   │   ├── typography.ts            # Preset profiles, ranges, defaults, Zod schemas
│   │   ├── fonts.ts                 # Font choices, stacks & metadata of imported fonts
│   │   ├── font-file.ts             # TTF/OTF/WOFF2 recognition by magic bytes
│   │   ├── reader-css.ts            # Theme + preset + furigana -> CSS for chapters
│   │   ├── publisher-css.ts         # Makes the CSS of a book adjustable
│   │   ├── highlight-colors.ts      # Five highlight colours, fitted to every theme
│   │   ├── cfi.ts                   # Reading order of CFIs
│   │   ├── annotation-export.ts     # Order of annotations; notebook -> Markdown
│   │   ├── navigation-history.ts    # Peek & Return stack
│   │   ├── menu-placement.ts        # Places menus next to selected text
│   │   ├── file-name.ts             # Safe, dated names for exported files
│   │   ├── date-format.ts           # Dates for people
│   │   ├── anki-export.ts           # Saved vocab -> Anki TSV / CSV
│   │   ├── backup-schema.ts         # Zod schema for JSON library/progress backup/restore
│   │   └── backup-merge.ts          # Which rows of a backup are new, and which side is newer
│   ├── adapters/                    # LAYER 2: Platform abstractions (Android vs Web)
│   │   ├── index.ts                 # Runtime adapter registry / singleton factory
│   │   ├── chunked-write.ts         # Large files over the Capacitor bridge, 3 MB at a time
│   │   ├── read-response.ts         # Large files into one buffer of known size
│   │   ├── filesystem/
│   │   │   ├── types.ts             # FileSystemAdapter interface
│   │   │   ├── android-fs.ts        # Capacitor + KansoNativePlugin (All Files / SAF)
│   │   │   ├── web-fs.ts            # OPFS / IndexedDB store for app files
│   │   │   ├── web-folders.ts       # Folders of the computer (File System Access API)
│   │   │   ├── indexed-db.ts        # Small key-value store
│   │   │   └── app-file-location.ts # Where app files are on Android
│   │   ├── database/
│   │   │   ├── types.ts             # DatabaseAdapter interface
│   │   │   ├── migrations.ts        # Versioned single-statement SQLite migrations
│   │   │   ├── android-db.ts        # @capgo/capacitor-fast-sql native SQLite adapter
│   │   │   ├── web-db.ts            # SQLite WASM + OPFS (with in-memory test mode)
│   │   │   ├── sqlite-worker-client.ts # Messages to sqlite.worker.ts
│   │   │   ├── android-dictionaries.ts # Read-only dictionary packs (system SQLite)
│   │   │   └── web-dictionaries.ts  # Read-only dictionary packs (in memory, own worker)
│   │   ├── http/
│   │   │   ├── types.ts             # HttpAdapter interface & HttpError
│   │   │   ├── android-http.ts      # Native requests & downloads
│   │   │   └── web-http.ts          # fetch; DeepL & dictionaries through the relay in vite.config.ts
│   │   └── native/
│   │       ├── types.ts             # NativeHooksAdapter interface
│   │       ├── clipboard.ts         # Copying text, with a fallback
│   │       ├── android-native.ts    # Bridges KansoNativePlugin.kt & SystemBars
│   │       └── web-native.ts        # Graceful browser fallbacks
│   ├── workers/                     # LAYER 2: Background Web Workers
│   │   ├── sqlite.worker.ts         # Web database (SQLite WASM + OPFS)
│   │   ├── archive.worker.ts        # fflate (ZIP) + libarchive.js WASM (RAR4/RAR5/7z) + UnRAR WASM
│   │   ├── archive-messages.ts      # Typed message contract & ArchiveError codes
│   │   ├── archive/                 # ArchiveHost and one reader per library
│   │   ├── kuromoji.worker.ts       # Morphological tokenizer (@patdx/kuromoji + bundled IPAdic)
│   │   ├── kuromoji-messages.ts     # Typed message contract
│   │   ├── kuromoji/                # KuromojiHost and unpacking of dictionary files
│   │   ├── dict-builder.worker.ts   # Original dictionary files -> dictionary pack, one worker per build
│   │   ├── dict-builder-messages.ts # Typed message contract
│   │   ├── dict-builder/            # Unpacking, readers & PackWriter (SQLite WASM in memory)
│   │   ├── indexer.worker.ts        # EPUB XHTML text extraction for SQLite FTS5
│   │   ├── indexer-messages.ts      # Typed message contract
│   │   └── indexer/                 # IndexerHost and the reader of a chapter
│   ├── engines/                     # LAYER 3: Rendering Engines
│   │   ├── pinch.ts                 # Two-finger spread, shared by both readers
│   │   ├── edge-drag.ts             # Vertical drag beside the left edge, shared by both readers
│   │   ├── epub/
│   │   │   ├── foliate-wrapper.ts   # Typed wrapper around foliate-js view & events
│   │   │   ├── section-gestures.ts  # Tap & swipe detection inside chapter documents
│   │   │   ├── book-metadata.ts     # Title, author, language & cover without rendering
│   │   │   ├── style-injector.ts    # Placement of styles & margins, @font-face per chapter
│   │   │   ├── seamless-scroll.ts   # Chapter-stitching controller for continuous scroll
│   │   │   ├── visible-text.ts      # First full line on screen, as CFI source
│   │   │   ├── writing-mode.ts      # vertical-rl/rtl detection from package & CSS
│   │   │   ├── chapter-loading.ts   # Serialized chapter unpacking, style sheet fixes
│   │   │   ├── image-extractor.ts   # Raw unmodified illustration byte extraction
│   │   │   ├── text-selection.ts    # Reports selected text (mouse, touch handles)
│   │   │   ├── text-range.ts        # Text & line boxes of a range, without readings
│   │   │   ├── text-context.ts      # Sentence around a selection, words at a tapped point
│   │   │   ├── visible-area.ts      # Chapter boxes -> app coordinates, clipping
│   │   │   ├── chapter-offsets.ts   # Character offsets of a chapter on the page
│   │   │   └── annotations.ts       # SVG highlight rendering, hit test, found passage
│   │   └── comic/
│   │       ├── comic-archive.ts     # One open comic: page manifest, raw pages, cover
│   │       ├── archive-client.ts    # Worker lifecycle, matches answers to requests
│   │       ├── comic-metadata.ts    # Title, author, language, page count & cover for the library
│   │       ├── image-decoder.ts     # Safe decoding, texture-limit guard & raw byte retention
│   │       └── preloader.ts         # Sliding window [i-1..i+2] Blob URL lifecycle manager
│   ├── services/                    # LAYER 3: Application Services
│   │   ├── app-startup.ts           # Opens adapters, runs migrations, loads settings
│   │   ├── settings-service.ts      # Zod-validated app_settings access
│   │   ├── font-service.ts          # Font import/delete, Blob URLs & @font-face rules
│   │   ├── file-hash.ts             # SHA-256 of file contents
│   │   ├── system-service.ts        # System bars, volume keys, brightness, text selection toolbar
│   │   ├── media-service.ts         # Lossless image export (gallery / download)
│   │   ├── library-service.ts       # Import, hash dedup, cover extraction, auto-series
│   │   ├── book-query.ts            # Reads books from the database
│   │   ├── library-records.ts       # Remembered decisions: aliases, single books, seen files
│   │   ├── series-service.ts        # Grouping, rename, merge, split, reorder
│   │   ├── shelf-service.ts         # Shelves and the books on them
│   │   ├── folder-service.ts        # Browsing, access, watched folders & scans
│   │   ├── stored-values.ts         # One validated JSON value per app_settings key
│   │   ├── progress-service.ts      # Debounced CFI/page save
│   │   ├── stats-service.ts         # Reading session timer, totals per book
│   │   ├── annotation-service.ts    # Bookmarks, highlights, notes, Markdown export
│   │   ├── index-service.ts         # Background queue, FTS5 writes & delete sync
│   │   ├── indexer-client.ts        # Lifecycle of the indexer worker
│   │   ├── search-service.ts        # Book search, First-Mention
│   │   ├── glossary-service.ts      # Pinned glossary of a series
│   │   ├── japanese-service.ts      # Contextual readings & base forms of words
│   │   ├── kuromoji-client.ts       # Lifecycle of the analyzer worker
│   │   ├── dictionary-service.ts    # Dictionary packs, installation from the catalog & lookups
│   │   ├── dict-builder-client.ts   # Lifecycle of the builder worker, cancellation
│   │   ├── vocab-service.ts         # Saved words & their export
│   │   ├── translation-service.ts   # Tier 1 ACTION_PROCESS_TEXT + Tier 2 DeepL/LibreTranslate
│   │   ├── jellyfin-service.ts      # Servers, browsing & downloads; entry point for the next three
│   │   ├── jellyfin-client.ts       # Requests with a token, the only place that sees one
│   │   ├── jellyfin-covers.ts       # Covers with a limit per server
│   │   ├── jellyfin-sync.ts         # Finished books & plugin positions, both directions
│   │   └── backup-service.ts        # Full JSON export/import & merge
│   ├── store/                       # LAYER 4: Zustand State Stores
│   │   ├── library-store.ts         # Books, series, shelves, filters, import
│   │   ├── library-actions.ts       # What the reader changes about series and shelves
│   │   ├── explorer-store.ts        # Folders of the device, selection, scans
│   │   ├── launch.ts                # "Open with", scans & sync when the app comes back
│   │   ├── reader-store.ts          # The open ebook
│   │   ├── comic-store.ts           # The open comic
│   │   ├── annotation-store.ts      # Bookmarks, highlights & selection of the open book
│   │   ├── search-store.ts          # Term, results & indexing progress
│   │   ├── glossary-store.ts        # Glossary cards with undo
│   │   ├── hint-store.ts            # Kanji Hint Tap mode & the reading on the screen
│   │   ├── dictionary-store.ts      # What the dictionary sheet shows
│   │   ├── pack-store.ts            # Installed dictionary packs, running installation, catalog
│   │   ├── translation-store.ts     # Translation sheet & connection test
│   │   ├── vocab-store.ts           # Saved words with undo
│   │   ├── jellyfin-store.ts        # The server on the screen, downloads, messages
│   │   ├── brightness-store.ts      # Brightness while a book is open, back to the system after it
│   │   ├── stats-store.ts           # Totals for the settings
│   │   ├── backup-store.ts          # Export, picked backup, restore
│   │   ├── restore-message.ts       # What a restore has done, in words
│   │   ├── settings-store.ts        # Themes, per-format/language presets, tap zones
│   │   └── ui-store.ts              # Modals, lightbox state, Peek & Return stack, toasts
│   ├── pages/                       # LAYER 4: Top-Level Routes / Views
│   │   ├── LibraryPage.tsx
│   │   ├── ReaderPage.tsx
│   │   ├── ExplorerPage.tsx
│   │   ├── JellyfinPage.tsx
│   │   └── SettingsPage.tsx
│   └── components/                  # LAYER 4: UI Components
│       ├── common/                  # BottomNav, Toast, Modal, Dialog, SafeAreaFrame, PackInstall
│       ├── library/                 # BookCard, BookList, LibraryFilters, SeriesView, SeriesDetail,
│       │                            # ShelfManager, BookActionsDialog, LibraryDialogs
│       ├── reader/                  # EbookReader, ComicReader, EpubViewport, ComicViewport,
│       │                            # ComicScroller, ReaderHud, SettingsSheet
│       │                            # (tabs in settings/),
│       │                            # SelectionMenu, HighlightEditor, BookmarkLabel,
│       │                            # KanjiHint, KanjiHintToggle, PeekReturnPill, BrightnessGesture,
│       │                            # FooterClock
│       ├── settings/                # DictionarySettings, TranslationSettings, ReadingControls,
│       │                            # TapZoneEditor, ImageDimmingSettings, ReadingStats,
│       │                            # BackupSettings, RestoreDialog
│       ├── jellyfin/                # ServerLogin, ServerBrowser, ServerBookCard, ServerSettings
│       ├── lightbox/                # ImageLightbox (zero-chrome pinch/zoom + lossless export)
│       └── panels/                  # BookPanel (drawer with TocPanel, BookmarksPanel, NotebookPanel),
│                                    # LookupPanel (drawer with SearchPanel, FirstMentionPanel,
│                                    # GlossaryPanel), DictSheet, TranslateSheet, VocabPanel
├── android/                         # Capacitor 9 Android project (generated in Slice 01)
│   └── app/src/main/
│       ├── AndroidManifest.xml      # Intent filters (.epub/.cbz/.cbr/.cb7), permissions
│       ├── res/xml/network_security_config.xml  # Plain HTTP for servers at home & Fast SQL
│       ├── res/layout/capacitor_bridge_layout_main.xml  # Uses KansoWebView
│       └── java/app/kanso/reader/
│           ├── MainActivity.java    # Registers KansoNativePlugin + volume-key hook
│           ├── VolumeKeys.kt        # Which volume key events belong to the reader
│           ├── KansoWebView.kt      # Hides Android's toolbar for selected text
│           ├── DeviceFiles.kt       # Real paths & content:// addresses: list, stat, read, copy
│           └── KansoNativePlugin.kt # All Files, MediaStore export, brightness, PROCESS_TEXT
└── tests/
    ├── fixtures/                    # Programmatic synthetic EPUB/CBZ/RAR/DB generators
    ├── unit/                        # Vitest unit & service tests (fast, offline)
    └── e2e/                         # Playwright web E2E tests
```

---

## 4. Core Data Flows & Memory Lifecycle

### A. EPUB Open, Seamless Scroll & Raw Image Extraction
1. User taps a book in `LibraryPage` → `ReaderPage` loads book metadata + last saved `progress` from `DatabaseAdapter`.
2. `FileSystemAdapter` streams/loads the book binary → passed to `FoliateWrapper` (`foliate-js`).
3. `StyleInjector` applies the active preset matching `(format, detected_language, writing_mode)` including custom `@font-face` rules and native `<ruby>` visibility.
4. In **Kindle Continuous Scroll** mode, `SeamlessScrollController` monitors scroll proximity near the end/start of a spine section and seamlessly transitions/renders adjacent chapters without resetting viewport momentum.
5. On every `relocate` event (debounced 400ms) and on `visibilitychange` / Capacitor `appStateChange` pause, `ProgressService` persists `(location_cfi, scroll_fraction, percent)` to SQLite.
6. Tapping/pinching an `<img>` resolves its internal EPUB zip entry path via `ImageExtractor`, reads the **exact raw compressed entry bytes** (never canvas-drawn), and opens `ImageLightbox` holding both a display Blob URL and the raw `Uint8Array` + MIME type for lossless export.

### B. Bulletproof Comic / Manga Pipeline
1. User opens a `.cbz`/`.cbr`/`.cb7` → `ComicArchive` reads the first 16 bytes and runs `detectArchiveType()` (`src/core/magic-bytes.ts`).
2. ZIP archives route to `fflate` inside `archive.worker.ts`; RAR4/RAR5/7z route to `libarchive.js` WASM inside `archive.worker.ts`. RAR files that libarchive cannot read, such as solid RAR4, route to UnRAR WASM.
3. Worker lists entries, extracts `ComicInfo.xml` if present, filters out non-image junk via entry extension + magic-byte validation on decode, flattens folders, and sorts via `naturalCompare()`.
4. `ComicPreloader` requests pages `[i-1, i, i+1, i+2]` asynchronously, one at a time (previous, current and next spread in 2-up). If an image exceeds safe WebView GPU dimensions (e.g., `> 4096px` on either edge on mobile), `ImageDecoder` creates a downscaled display bitmap for rendering (long strips are laid out in columns, so they keep their width) while keeping raw bytes accessible on demand for lossless export. Evicted pages immediately call `URL.revokeObjectURL()`.

### C. Spoiler-Free Series First-Mention Lookup
1. When an EPUB is imported, `indexer.worker.ts` extracts plain text per spine section (preserving chapter index and character offsets) and batch-inserts rows into `book_text_fts` (`tokenize='trigram'`).
2. User highlights a term and taps **First Mention**.
3. `SearchService` fetches the current book's `(series_id, series_index)` and current reading `(chapter_index, char_offset)`.
4. SQLite executes an FTS5 trigram query across all books in `series_id` (or just `book_id` if standalone), filtered by the strict spoiler-guard predicate (`ARCHITECTURE.md` / `AGENTS.md` Invariant #7) and ordered by `(series_index ASC, chapter_index ASC, char_offset ASC)`.
5. Returns the #1 earliest match with 2–3 surrounding sentences + top 5 early occurrences. Tapping a result pushes the current location onto the `Peek & Return` stack before navigating.

### D. On-Demand Contextual Kanji Hint Pipeline
1. User selects a kanji word (or taps a word while **Kanji Hint Tap** mode is toggled on).
2. `FoliateWrapper` (`text-context.ts`) finds the word and its enclosing sentence, without the readings of the publisher. Words that already have a publisher `<ruby>` reading are not explained again.
3. `hint-store` asks `JapaneseService`, which sends the sentence to `kuromoji.worker.ts` (`@patdx/kuromoji`). The worker starts with the first request and ends with the book.
4. The worker tokenizes the sentence. `src/core/japanese-text.ts` matches the target tokens, converts their Katakana reading to Hiragana, and returns `{ surface, readingHiragana, baseForm, pos }`.
5. `KanjiHint` floats above the word (beside it in `vertical-rl`), anchored through `FoliateWrapper.followPassage()`. It is a floating panel in `ui-store`, cleared immediately upon outside tap, Back, Escape, scrolling or page navigation. Chapter markup never changes.

### E. One-Tap Dictionary Installation
1. The word that was looked up has no answer, and `findRecommendedPacksForLanguage()` knows a dictionary for the language of the book. `DictSheet` offers it. Nothing is requested before the tap.
2. `DictionaryService.installCatalogPack()` downloads the original files into the app files: natively on Android, through the relay in browsers.
3. `dict-builder.worker.ts` unpacks them piece by piece (`DecompressionStream`, `fflate`, `libarchive.js`), so that 450 MB of XML are never in memory at once. The readers in `src/core/` turn them into rows, and `PackWriter` into a SQLite file with the schema of `SPEC.md` §3.
4. The worker ends, which frees its memory. Cancelling ends it as well.
5. The pack takes the way of every import: stage, check, commit. The temporary files are deleted in every case.
6. `pack-store` reports the new pack, and the sheet looks the word up again.

---

## 5. Phased Implementation Roadmap (6 Phases, 14 Vertical Slices)

Each slice is independently testable, leaves `main` green, updates `docs/` + `devlog/` + `README.md`, and builds cleanly.

### Phase 1 — Foundation, Shell & Core EPUB Reader
- **Slice 01 — Project Scaffolding, Adapters, SQLite Core, `./kanso` CLI & CI**:
  - Scaffold Vite + React 19 + TypeScript strict + Tailwind v4 + Capacitor 9 Android project (`app.kanso.reader`).
  - Implement Layer 2 `DatabaseAdapter` (`@capgo/capacitor-fast-sql` Android + SQLite WASM Web) with initial schema migration engine (single-statement runner), `FileSystemAdapter` base, and `NativeHooksAdapter` base.
  - Create `./kanso` helper script (`web`, `phone`, `apk`, `test`, `doctor`), `.github/workflows/ci.yml` (Vitest + Playwright JUnit reporting to GitHub Check Runs), `docs/CODEBASE_MAP.md`, `docs/DECISIONS.md`, and initial `README.md`.
  - Verify `./kanso test` and `./kanso apk` produce a launchable Android shell APK.
- **Slice 02 — Core EPUB3 Reader, CFI Persistence & Basic Library**:
  - Integrate `foliate-js` inside `src/engines/epub/foliate-wrapper.ts`.
  - Build basic Library Grid/List (local file import via picker, cover & OPF metadata extraction, SHA-256 deduplication).
  - Build `ReaderPage` with clean center-tap HUD, TOC drawer, swipe/tap page turns, and automatic CFI progress save/resume across reloads and app restarts.

### Phase 2 — Reading Modes, Japanese Typography, Customization & Lightbox
- **Slice 03 — Reading Modes & Japanese Vertical Typography**:
  - Implement **Kindle-style seamless continuous vertical scroll** (with chapter stitching across EPUB spine boundaries).
  - Implement **Japanese `vertical-rl`** auto-detection + manual override + automatic RTL tap/swipe inversion.
  - Polish native `<ruby>` / `<rt>` rendering in both horizontal and vertical modes + **"Hide / Dim Native Furigana"** toggle.
- **Slice 04 — Full Visual Customization & Per-Format Presets**:
  - Build Reader Settings Sheet: Paper Light, Warm Sepia, Dark Gray, **True OLED Black (`#000000`)**, and full Custom Theme color editor.
  - Add typography controls (font family, size, weight, line height, letter spacing, paragraph spacing, margins, alignment, hyphenation) + **Custom Local Font Loader** (`.ttf`/`.otf`/`.woff2`).
  - Persist independent presets per `(format, writing_mode)` profile.
- **Slice 05 — Clutter-Free Full-Screen Image Lightbox & Lossless Export**:
  - Ensure zero UI overlays on in-book images; wire tap/pinch on any EPUB illustration to extract **raw unmodified archive bytes**.
  - Build `ImageLightbox` with zero-chrome default view, smooth 1x–8x pinch-to-zoom, pan, double-tap zoom, swipe-down dismiss, and single-tap minimal toolbar (Close, Lossless Export, metadata).
  - Implement Kotlin `exportImageToGallery` in `KansoNativePlugin.kt` (Android MediaStore `Pictures/Kanso/`) + browser download fallback; verify `./kanso apk`.

### Phase 3 — Bulletproof Comic & Manga Engine
- **Slice 06 — Magic-Byte Archive Engine & WASM Worker**:
  - Implement `src/core/magic-bytes.ts`, `src/core/natural-sort.ts`, and `src/core/comic-info.ts`.
  - Build `src/workers/archive.worker.ts` combining `fflate` (ZIP/CBZ) and `libarchive.js` WASM (RAR4, **RAR5**, 7z) with junk filtering, nested-folder flattening, and safe oversized-image handling.
  - Extend Library import to ingest `.cbz`/`.cbr`/`.cb7` with cover extraction and `ComicInfo.xml` metadata.
- **Slice 07 — Dedicated Comic/Manga Viewer & Lightbox Integration**:
  - Build `ComicViewport` supporting all 4 modes: **Manga RTL**, **Comic LTR**, **Vertical Paginated**, and **Webtoon Continuous Strip**.
  - Implement sliding-window `ComicPreloader` (`[i-1..i+2]` with strict `URL.revokeObjectURL()`), double-page spread detection (portrait fit-height pan / desktop 2-up spread), comic progress persistence, and full Lightbox + lossless export support.

### Phase 4 — Library Power Features, Annotations & Spoiler-Free Search
- **Slice 08 — Bookmarks, Highlights, Notes & "Peek & Return"**:
  - Implement labeled Bookmarks with quick jump list.
  - Implement multi-color SVG Highlights + attached Notes via `foliate-js` annotations, per-book Notebook panel, and Markdown export.
  - Implement the floating **`← Return to ...`** breadcrumb pill whenever jumping via TOC, Bookmark, or Search.
- **Slice 09 — FTS5 Trigram Indexing, Search & Spoiler-Free "First Mention"**:
  - Build `indexer.worker.ts` populating SQLite FTS5 `book_text_fts` (`tokenize='trigram'`) on book import (with background queue and progress indicator).
  - Build in-book full-text search panel and **Series First-Mention / Lore Lookup** with strict spoiler guard (`<= current_series_index` and `<= current_position`), expanded #1 match + First 5 Mentions list, and **"Pin to Series Glossary"** cards.
- **Slice 10 — 3-Tier Series Auto-Grouping, Shelves, Device File Explorer & Android Intents**:
  - Implement 3-tier series detection (`belongs-to-collection`/Calibre → `ComicInfo.xml` → filename regex) + Series view + manual merge/rename/reorder tools + custom Shelves/Folders + filters/sorts.
  - Implement Kotlin `KansoNativePlugin.kt` All Files Access (`MANAGE_EXTERNAL_STORAGE` + SAF fallback), watched-folder scanner, `ExplorerPage`, and Android `"Open With"` intent filters for `.epub`/`.cbz`/`.cbr`/`.cb7`; verify `./kanso apk`.

### Phase 5 — Japanese Learning Suite, Offline Dictionary & Translation
- **Slice 11 — On-Demand Contextual Kanji Hints**:
  - Build `kuromoji.worker.ts` (`@patdx/kuromoji` + bundled IPAdic dictionary) and `src/core/japanese-text.ts`.
  - Add Selection Menu **"Hint"** action and quick-toggle **"Kanji Hint Tap"** mode (strictly off by default), rendering temporary context-aware Hiragana ruby above/beside only the targeted kanji word.
- **Slice 12 — Offline SQLite Dictionary, Saved Vocab / Anki Export & Two-Tier Translation**:
  - Implement `DictionaryService` (JMdict + KANJIDIC2 SQLite queries with Kuromoji verb/adjective de-conjugation + downloadable/sideloadable EN/DE pack manager + `scripts/build-dict-db.ts` helper).
  - Install open-licensed dictionaries with one tap (Open English WordNet, JMdict + KANJIDIC2, FreeDict): catalog with language detection, download, compilation in `dict-builder.worker.ts`, progress and cancel.
  - Build Dictionary Sheet + **"Save Word"** vocabulary bank with one-tap Anki `.tsv`/`.csv` export.
  - Implement Two-Tier Translation: Android native `ACTION_PROCESS_TEXT` via `KansoNativePlugin.kt` + optional in-app DeepL API Free / LibreTranslate bottom sheet; verify `./kanso apk`.

### Phase 6 — Direct Jellyfin Client & Native Android Polish
- **Slice 13 — Direct Jellyfin REST Client & Sync**:
  - Build `JellyfinService` and `JellyfinPage`: server login (`AuthenticateByName`), Book library browser, cover caching, search, and one-tap raw download (`GET /Items/{id}/Download`) directly into Kanso's local library.
  - Implement Standard Played/Finished sync + optional `jellyfin-plugin-bookreader` progress/bookmark sync mode.
- **Slice 14 — Native Android Polish, Stats & JSON Backup/Restore**:
  - Implement Kotlin hardware volume-button page turns, left-edge screen brightness swipe gesture, Android 17 edge-to-edge/cutout final verification, smart dark-mode image dimming (auto-disabled in Lightbox), customizable tap zones, lightweight reading stats, and full JSON Backup/Restore (library metadata, progress, bookmarks, highlights, glossary, saved vocab).
  - Final full test suite pass (`./kanso test`), final APK build (`./kanso apk`), and release readiness pass.
