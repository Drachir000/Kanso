# Kanso — Product Vision & Feature Specification

## 1. Mission & Product Rationale
**Kanso** (簡素 — *simplicity, clarity, zero clutter*) is a personal, local-first, zero-ad, zero-subscription **Ebook, Light Novel, and Manga/Comic Reader** built primarily for Android and seamlessly usable as a local desktop web app.

### Core Pain Points Solved
1. **Clunky Jellyfin Reading & Blank Manga Pages**: Official Jellyfin clients offer an uncomfortable ebook reader with weak progress tracking, no external-reader handoff for books, and notorious blank-page failures on valid `.cbr` (RAR5) and community-colored manga archives that Calibre opens without issue. Kanso connects directly to Jellyfin's REST API, downloads the unmodified source files locally, and renders them with a bulletproof native-grade comic engine.
2. **Japanese Reading & Learning Friction**: Most Android readers break on Japanese EPUB3 vertical typography (`writing-mode: vertical-rl`), distort `<ruby>` furigana, or force an all-or-nothing choice between zero help and permanent auto-furigana crutches. Kanso renders true Japanese light novel typography natively and provides **strictly on-demand, context-aware Kanji Hints** plus instant offline JMdict/KANJIDIC2 lookup.
3. **Series Continuity Without Spoilers**: Long fantasy light novel and fiction series introduce dozens of characters and lore terms across 10+ volumes. Readers forget who a character is, but searching the web or normal full-text search risks spoiling future chapters. Kanso provides an offline, **spoiler-guarded "First Mention" lookup** across the current book and earlier volumes in the series.
4. **Immersion-Breaking UI & Lossy Image Saving**: Standard readers clutter illustrations with buttons or make zooming awkward. Kanso keeps illustrations completely clean in-flow and opens a zero-chrome full-screen lightbox with hardware-smooth zoom and **true lossless original-byte export** to the phone gallery.

---

## 2. Target Platforms & User Environment
- **Primary Target**: **Google Pixel 10 Pro** running **Android 17** (OLED screen, punch-hole camera cutout, edge-to-edge gesture navigation). All UX ergonomics, safe areas, touch gestures, and native plugins are optimized first for this device.
- **Secondary Target**: **Local Web App / PWA** running in desktop browsers on **CachyOS Linux** and **Windows**, powered by the same TypeScript codebase via clean platform adapters at zero extra UI maintenance cost.
- **iOS Compatibility**: Capacitor supports iOS natively. We avoid iOS-hostile hacks so future compilation on macOS remains possible, while dedicating zero implementation or testing budget to iOS.
- **Distribution Strategy**: Personal sideloaded APK first (`adb install` / local build). Codebase and branding remain clean and professional so the app can optionally be shared publicly via MIT-licensed **GitHub Releases** (and Obtainium) with zero cost or Play Store policy restrictions.

---

## 3. UX & Design Philosophy
- **Content First, Chrome Invisible**: While reading, UI controls stay hidden until summoned by an intentional center tap. Status bars hide cleanly in immersive mode; optional minimal footer shows only unobtrusive progress % and clock.
- **OLED-Native Comfort**: True `#000000` OLED Black theme alongside Paper Light, Warm Sepia, Soft Dark Gray, and full user-defined custom themes.
- **Zero Crutches for Language Learning**: Synthetic kanji readings never appear automatically. You read the authentic text and ask for help only when stuck.
- **Responsive & Local-First**: Every core feature (EPUB reading, comic unpacking, FTS5 search, First-Mention lore lookup, Kanji hints, JMdict/KANJIDIC2 dictionary, annotations) works **100% offline** with sub-50ms responsiveness.
- **No Unwanted Telemetry or Bloat**: No accounts, no analytics, no ads, no forced cloud sync, no social feeds.

---

## 4. Complete Feature Vision (7 Pillars)

### Pillar 1: Full-Featured EPUB3 Reader
- **Supported Book Formats**: EPUB2 and EPUB3 first-class via `foliate-js`, plus bonus support for MOBI, AZW3/KF8, and FB2.
- **Reading Directions & Flow Modes**:
  1. **Classic Horizontal Paginated (LTR)**: Clean page turns via swipe, tap zones, or volume buttons, with optional slide animation.
  2. **Kindle-Style Continuous Vertical Scroll**: Uninterrupted vertical scrolling with **seamless chapter stitching** across EPUB spine boundaries so there is no jarring "chapter wall" or concept of discrete pages.
  3. **Japanese Vertical (`writing-mode: vertical-rl`)**: Top-to-bottom columns flowing right-to-left. Auto-detected from EPUB metadata (`page-progression-direction="rtl"`) and CSS, with a manual override toggle. Tap zones and swipe directions automatically invert (left side advances forward).
- **Native Furigana (`<ruby>` / `<rt>`)**: Rendered accurately by Chromium—above kanji in horizontal mode and to the right of kanji in vertical mode. Includes an optional **"Hide / Dim Native Furigana"** toggle for self-testing as Japanese reading proficiency improves.
- **Deep Visual Customization**:
  - **Themes**: Paper Light, Warm Sepia, Dark Gray, True OLED Black (`#000000`), and a Custom Theme Editor (background, text, link, and highlight hex colors).
  - **Typography**: Curated bundled fonts + **Custom Local Font Loader** (drop `.ttf`/`.otf`/`.woff2` files such as *Shippori Mincho*, *Klee One*, or *Literata* into a local folder and select per language).
  - **Layout Controls**: Font size, font weight, line height, letter spacing, paragraph spacing, independent top/bottom/side margins, text alignment (left / justified), and hyphenation toggle.
  - **Per-Language / Per-Format Presets**: Separate saved typography & layout profiles for Horizontal Books, Japanese Vertical Books, and Comics so switching between an English novel and a Japanese light novel never requires re-adjusting settings.

### Pillar 2: Bulletproof Comic & Manga Engine (CBZ / CBR / CB7)
A dedicated image-first engine (never routed through the EPUB renderer) designed explicitly to eliminate blank pages on valid community-edited archives:
- **Magic-Byte Archive Detection**: Always inspects file headers (`PK`, `Rar!`, `7z`) instead of trusting file extensions (handles misnamed `.cbr`/`.cbz` archives seamlessly).
- **Full Format & Compression Coverage**: Fast ZIP decoding via `fflate`; full RAR4, **RAR5**, solid RAR, and 7z unpacking off the main thread via `libarchive.js` (WASM Web Worker).
- **Robust Image Decoding**: Native decoding of JPEG, PNG (including 16-bit), WebP, AVIF, and GIF; graceful handling of CMYK JPEGs and oversized tall/wide pages exceeding mobile WebView GPU texture limits (downscaled/tiled strictly for display while retaining raw unmodified bytes for lossless export).
- **Archive Hygiene & Sorting**: Filters out non-image metadata (`ComicInfo.xml`, `Thumbs.db`, `.DS_Store`, `__MACOSX/` forks), flattens nested chapter folders cleanly, and orders pages using **natural numeric sorting** (`page2.png` before `page10.png`).
- **Four Reading Modes**:
  1. **Manga RTL (Paginated)** — tap/swipe left to advance.
  2. **Comic LTR (Paginated)** — tap/swipe right to advance.
  3. **Vertical Paginated (Up-to-Down)** — discrete snap-to-page vertical navigation.
  4. **Webtoon Continuous Strip** — zero-gap continuous vertical scroll.
- **Double-Page Spread Handling**: Detects wide images (`width > height`) automatically; portrait mode offers fit-height with smooth horizontal panning or auto-rotate; wide desktop screens support true side-by-side 2-page spread view.
- **Memory-Safe Preloader**: Maintains a sliding Blob URL window `[current - 1, current, current + 1, current + 2]` and revokes evicted Blob URLs immediately so 500MB+ colored volumes never crash Android WebView.

### Pillar 3: Clutter-Free Image Lightbox & Lossless Export
- **In-Book Display**: Book illustrations appear inline with zero icons, captions, or borders breaking reading flow.
- **Full-Screen Lightbox**: Tapping or pinching any EPUB illustration (or double-tapping/pinching a comic page) launches a full-screen immersive lightbox with **zero UI overlays by default**.
- **Fluid Gestures**: Hardware-accelerated pinch-to-zoom (up to 8x), smooth pan, double-tap zoom toggle (fit ↔ 2.5x), and pinch-out or vertical swipe-down to dismiss back to the exact reading position.
- **Minimal On-Tap Overlay**: Single tap toggles a clean translucent bar offering **Close**, **Lossless Export**, and subtle image metadata (dimensions, format, file size).
- **True Lossless Export**: Extracts the **exact raw bytes** directly from the EPUB/CBZ/CBR archive and saves to `Pictures/Kanso/` via Android MediaStore (immediately visible in Pixel Photos) or triggers a direct file download on web.

### Pillar 4: Japanese Learning Suite, Offline Dictionary & Translation
- **On-Demand Contextual Kanji Hints**:
  - **Off by default** (zero automatic ruby injection).
  - Triggered explicitly via text selection or an optional quick-toggle **"Kanji Hint Tap"** mode.
  - Passes the surrounding sentence to `@patdx/kuromoji` (Web Worker) to disambiguate context-dependent readings (e.g., 行 as *i(ku)* vs *okona(u)*), converts Katakana reading to Hiragana, and displays a temporary floating ruby hint strictly on that word. Disappears immediately on tap-away or page turn.
- **Text Selection Action Bar**: Selecting a word or passage reveals a clean floating bar: **Hint / Dict | Translate | Highlight | First Mention | Search | Copy**.
- **Instant Offline SQLite Dictionary**:
  - **Japanese**: Local SQLite database built from **JMdict** (~190,000 entries) + **KANJIDIC2** (kanji meanings, radicals, on'yomi/kun'yomi). Kuromoji automatically de-conjugates verbs/adjectives (`食べられなかった` → `食べる`) before sub-5ms SQLite lookup.
  - **Extensible Language Packs**: Same SQLite schema supports optional English/German packs (Wiktionary/FreeDict), installed via Settings download or local `/Dictionaries` side-loading so the core APK stays lightweight.
- **Two-Tier Passage Translation**:
  - **Tier 1 (Zero-Cost Native Android)**: Invokes Android `ACTION_PROCESS_TEXT` to open the Pixel's installed Google Translate or DeepL overlay (works offline with downloaded language packs).
  - **Tier 2 (In-App Sheet)**: Optional user-configured **DeepL API Free** key or self-hosted **LibreTranslate** URL rendering translations inside a sleek bottom sheet without leaving the page.
- **One-Tap Vocabulary & Anki Export**: "Save Word" inside the dictionary card logs word, reading, definition, and the exact context sentence from the book—exportable as Anki-ready `.tsv`/`.csv`.

### Pillar 5: Reading Essentials, Full-Text Search & Spoiler-Free "First Mention"
- **Exact Auto-Save & Resume**: Persists EPUB CFI (resolution- and font-size-independent) or comic page index + scroll fraction on every page turn and app lifecycle pause/background event.
- **Labeled Bookmarks**: One-tap bookmark creation with optional custom labels (e.g., *"Harvest Festival begins"*) and quick jump drawer.
- **Highlights & Notes**: Multi-color SVG overlays on selected EPUB ranges with optional freeform notes, browsable in a per-book Notebook panel and exportable to Markdown.
- **"Peek & Return" Breadcrumb**: Jumping via TOC, Bookmark, Search, or First-Mention displays a subtle floating **`← Return to Ch. 12`** pill so you can jump back to your reading spot with one tap.
- **Full-Text Search (SQLite FTS5 `trigram`)**: Background indexer extracts chapter plain text into an FTS5 trigram index supporting instant substring matching for both Japanese (no whitespace needed) and Latin-script languages.
- **Spoiler-Free "First Mention / Lore Lookup"**:
  - Highlights a character name or fictional term and searches across **Volume 1 → Current Volume** strictly capped at `<= current_book_order` and `<= current_reading_position` (**hard spoiler guard**).
  - Displays the **earliest match** expanded with 2–3 surrounding sentences of context, plus a compact **"First 5 Mentions"** list (ideal when a name is dropped once in a prologue before being explained later).
  - Supports **"Pin to Series Glossary"** to build a personal spoiler-free character/term reference card per series.

### Pillar 6: Library, Auto-Series Grouping, Device File Explorer & Jellyfin
- **Library Interface**: Cover Grid and Compact List views; dedicated tabs for **Continue Reading**, **All Books**, **Series**, and **Shelves (Folders)**; filters by format (EPUB / Comic), language, and status (Unread / Reading / Finished); sorts by Last Read, Title, Author, and Date Added.
- **3-Tier Automatic Series Grouping**:
  1. EPUB3 (`belongs-to-collection` + `group-position`) and Calibre (`calibre:series` + `calibre:series_index`) metadata.
  2. Embedded `ComicInfo.xml` (`<Series>`, `<Volume>`, `<Number>`).
  3. Smart filename/title heuristics (`Vol. 03`, `v3`, `#12`, `第3巻`, trailing numbers) with natural sorting.
  - Always paired with manual UI controls to rename, merge, split, or reorder series volumes.
- **Local Device File Explorer & Android Intents**:
  - Requests Android `MANAGE_EXTERNAL_STORAGE` (All Files Access) via custom Kotlin plugin (with standard Android SAF folder-picker fallback) to browse `/Books`, `/Manga`, `/Downloads`, open files directly, and configure auto-scanned Watched Folders.
  - Registers `.epub`, `.cbz`, `.cbr`, and `.cb7` Android `"Open With"` intent filters.
- **Direct Jellyfin REST Client**:
  - Connects directly to a user's Jellyfin server (Server URL + Username/Password auth stored locally).
  - Browses Book libraries, displays covers and metadata, and performs **one-tap raw file downloads** (`GET /Items/{id}/Download`) into local storage for lag-free, bug-free offline reading.
  - **Progress Sync Modes**:
    - *Standard Mode (Zero Server Plugins)*: Full local CFI/page progress + standard Jellyfin Played/Finished status sync.
    - *Full Cross-Device Sync (Optional)*: Compatibility layer for `jellyfin-plugin-bookreader` progress/bookmark sync endpoints, plus one-tap **JSON Backup/Restore** for Syncthing/manual sync between Pixel 10 Pro and desktop.

### Pillar 7: Native Android & Ergonomic Polish
- **Android 17 Edge-to-Edge & Cutout Safety**: Respects `env(safe-area-inset-*)` and Capacitor 9 native `SystemBars` so text never clips behind the Pixel 10 Pro's punch-hole camera or gesture pill.
- **Hardware Volume-Button Page Turns**: Optional toggle intercepting Android volume keys for effortless one-handed reading in bed.
- **Left-Edge Brightness Gesture**: Smooth vertical drag along the left screen edge adjusts reader brightness independently of Android quick settings.
- **Smart Dark-Mode Image Dimming**: Optional subtle dimming (e.g., `brightness(0.85)`) on bright white book/manga images during dark/OLED reading—automatically disabled inside the Full-Screen Lightbox.
- **Customizable Tap Zones**: Configurable tap regions (left/center/right/top/bottom) that mirror automatically in RTL/vertical-rl modes.
- **Lightweight Reading Stats**: Unobtrusive time-spent tracking per book and completion percentage.

---

## 5. Explicit Anti-Goals
- No ads, tracking SDKs, telemetry, accounts, or paywalls.
- No mandatory cloud backend or vendor lock-in.
- No permanent auto-generated furigana overlay across whole books.
- No WebView wrapper around Jellyfin's built-in web reader.
- No PDF annotation suite or academic citation manager (focus stays tightly on EPUB/light novels and CBZ/CBR/CB7 manga & comics).
