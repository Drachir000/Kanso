You are implementing **Phase 1, Slice 02 (Core EPUB3 Reader, CFI Persistence & Basic Library)** for **Kanso**, closing out Phase 1 with a complete, usable EPUB reader on both Web and Android 17 (Pixel 10 Pro).

### 1. Mandatory Pre-Read (Do This First)
Read these files before planning:
- `AGENTS.md`
- `VISION.md` (Pillar 1, Pillar 5 auto-save, Pillar 6 basic Library, UX philosophy)
- `ARCHITECTURE.md` (4-layer rules, §4A EPUB data flow, Phase 1 Slice 02 scope)
- `SPEC.md` (locked stack, `books` & `progress` tables, Slice 02 acceptance criteria)
- `docs/CODEBASE_MAP.md`, `docs/DECISIONS.md`, and `docs/modules/database.md`

Do NOT read past `devlog/` slices.

---

### 2. Exact Scope for Slice 02 (Deliverables)
Implement strictly Slice 02:

1. **Layer 1 Pure Utilities (`src/core/`)**
   - Create `src/core/tap-zones.ts`: pure 3-zone horizontal tap-zone math (left = previous page, center = toggle HUD, right = next page) with clean extensible types (supporting future RTL mirroring & customization in Slices 03 & 14).
   - Add any pure EPUB metadata/sorting helpers needed (`normalizeSortTitle`, SHA-256 hex formatting, progress percentage clamping) in `src/core/` with zero DOM/React/Capacitor imports.

2. **Layer 3 `foliate-js` Integration (`src/engines/epub/foliate-wrapper.ts`)**
   - Integrate `foliate-js` as a pinned, 100% offline-bundled module (no runtime CDN fetches) wrapped behind a cleanly typed `FoliateWrapper` class/controller in `src/engines/epub/foliate-wrapper.ts`.
   - Support opening EPUB2/EPUB3 binaries (`Uint8Array` / `File` / `Blob`) cleanly (and naturally allow `foliate-js` bonus formats like MOBI/AZW3/FB2 if passed, while EPUB2/EPUB3 is the verified primary path).
   - Expose typed methods & callbacks:
     - `open(bytes: Uint8Array, filename: string, initialCfi?: string)`
     - `next()`, `prev()`, `goTo(target: string | number)` (supports CFI strings and TOC hrefs)
     - `getToc(): TocItem[]` (hierarchical Table of Contents)
     - `getMetadata(): ExtractedBookMetadata` (title, author, language, writingMode hint, cover Blob/Uint8Array + mimeType)
     - `onRelocate(cb: (loc: RelocateEvent) => void)` returning `{ cfi, chapterIndex, chapterTitle, fraction, percent }`
     - `onTap(cb)` / gesture forwarding from inside the `foliate-js` iframe/shadow viewport so center taps toggle the HUD and left/right taps turn pages reliably on both touchscreens and desktop clicks.
     - `destroy()` cleanly unmounting DOM nodes and revoking any internal object URLs on unmount/book switch.
   - Keep `src/engines/epub/foliate-wrapper.ts` cleanly structured so Slices 03–05 and 08 can extend it with style injection, seamless scroll, image extraction, and SVG highlights without rewriting it.

3. **Layer 3 Library & Progress Services (`src/services/`)**
   - `src/services/library-service.ts`:
     - `importBookFiles(files)`: computes SHA-256 `file_hash`, checks for duplicates in `books` (if already imported, skips duplicate insertion and returns `{ status: 'duplicate', book }` gracefully instead of throwing), extracts OPF metadata + cover image via `foliate-js` (or lightweight EPUB OPF helper), stores the raw book file via `FileSystemAdapter.writeAppFile('books/<id>.<ext>', bytes)` and cover image (if present) via `FileSystemAdapter.writeAppFile('covers/<id>.<ext>', coverBytes)`, and inserts the row into SQLite `books` (following the single-statement `execute()` rule).
     - `listBooks()`, `getBookById(id)`, `deleteBook(id)` (deletes SQLite row—cascading `progress`—and removes stored book & cover files cleanly).
     - `loadBookBytes(book)` and `loadCoverObjectUrl(book)` (with clean URL lifecycle handling).
   - `src/services/progress-service.ts`:
     - `getProgress(bookId)`
     - `saveProgress(bookId, update)` (upserts `progress` table, updates `books.last_opened_at` and `books.read_status`: `'reading'` when progress > 0, `'finished'` when percent >= 99%).
     - Debounced save controller (~400ms) + immediate `flush()` method triggered on `visibilitychange` (`hidden`), `pagehide`, Capacitor `appStateChange` (background), and reader unmount/navigation back to Library.

4. **Layer 4 State Stores (`src/store/`)**
   - `src/store/library-store.ts`: books list, loading/import state, view mode (`grid` | `list`, persisted in `app_settings`), active book actions.
   - `src/store/reader-store.ts`: currently open book, current CFI/chapter/percent, TOC items, HUD visibility (hidden by default when reading), TOC drawer open state.

5. **Layer 4 Basic Library & Core EPUB Reader UI (`src/pages/`, `src/components/`)**
   - `LibraryPage.tsx` + `src/components/library/BookCard.tsx` + `BookGrid.tsx`:
     - Clean, tactile Library view with **Grid / Compact List** toggle.
     - **"Continue Reading"** section at top when at least one book has been opened, showing cover, title, author, and reading progress bar.
     - **Import Book** action triggering `FileSystemAdapter.pickBookFiles()` (supports selecting one or multiple `.epub` files; shows clear duplicate/import feedback toast).
     - Typographic generated cover fallback for EPUBs without embedded cover art.
     - Book context menu / action to remove a book from the library (with confirmation).
   - `ReaderPage.tsx` + `src/components/reader/EpubViewport.tsx` + `ReaderHud.tsx` + `src/components/panels/TocPanel.tsx`:
     - Distraction-free reading viewport respecting Android 17 safe areas (`env(safe-area-inset-*)`) and triggering `NativeHooksAdapter.setImmersiveMode(true)` while reading (and restoring on HUD open / exit).
     - Smooth page turning via left/right tap zones, horizontal touch swipe, and keyboard Left/Right arrows (desktop).
     - **Center tap** toggles the minimal translucent `ReaderHud`:
       - Top bar: Back to Library button, Book Title, Table of Contents button.
       - Bottom bar: Current chapter title, progress percentage (`%`), and interactive progress scrubber slider.
     - **Minimal ambient footer** when HUD is hidden: unobtrusive chapter/book progress percentage that never obscures text.
     - **TOC Drawer (`TocPanel.tsx`)**: displays nested chapters, highlights current chapter, jumps immediately on tap, and closes cleanly.
     - **Exact Resume:** Reopening a book—or reloading the web app / restarting the Android APK—opens directly to the exact saved `location_cfi`.

---

### 3. Explicit Out-of-Scope Guardrails (Do NOT Implement Yet)
- Do NOT implement Kindle continuous vertical scroll stitching, `vertical-rl` override controls, or native `<ruby>` hide/dim toggles (Slice 03).
- Do NOT implement the full Reader Settings Sheet, custom theme color editor, typography sliders, custom font loader, or per-format presets (Slice 04).
- Do NOT implement the Full-Screen Image Lightbox or lossless gallery export (Slice 05).
- Do NOT implement CBZ/CBR/CB7 comic engine (Slices 06–07), bookmarks/highlights/Peek & Return (Slice 08), FTS5 search/First Mention (Slice 09), 3-tier series auto-grouping/shelves/Device File Explorer (Slice 10), Japanese Kuromoji/Dictionary (Slices 11–12), or Jellyfin (Slice 13).
- Maintain strict **Zero Internal Leakage** in user-facing UI (no slice/phase labels or dead buttons).

---

### 4. Technical Pitfalls & Invariants to Guard Against
- **foliate-js iframe/Shadow DOM Event Bubbling:** Tap and swipe events inside `foliate-js`'s rendered section iframe do NOT automatically bubble to the parent React div. Attach listeners properly to each loaded section document (`load` event from `foliate-js`) and distinguish intentional text selection / link clicks from page-turn taps and center-tap HUD toggles!
- **CFI Persistence Reliability:** Verify that the saved CFI string from `relocate` is actually passed back into `foliate-js` `open`/`goTo` on reload and lands on the exact same chapter/page (watch out for race conditions where `relocate` fires with `0%` during initial load before `goTo(savedCfi)` completes—do NOT overwrite saved progress with `0%` during initial mount!).
- **Single-Statement SQLite Rule:** Every `db.execute()` call in `library-service.ts` and `progress-service.ts` must execute strictly one SQL statement.
- **Strict 4-Layer Boundaries:** Components and stores call `library-service.ts` / `progress-service.ts`, never `DatabaseAdapter` or Capacitor directly.
- **Offline, Deterministic Tests:** Build a reusable synthetic EPUB3 generator in `tests/fixtures/synthetic-epub.ts` (creates a valid multi-chapter ZIP-compressed EPUB3 with OPF metadata, `nav.xhtml` TOC, embedded tiny PNG cover, and multiple chapters of text) using pure code—never commit real copyrighted `.epub` files!

---

### 5. Required Test Coverage
1. **Vitest Unit & Integration Tests (`tests/unit/`):**
   - `tap-zones.test.ts`: verifies left/center/right tap-zone boundary math across portrait and landscape viewports.
   - `library-service.test.ts`: imports a programmatically generated synthetic EPUB3 → verifies metadata & cover extraction, SQLite `books` row creation, file persistence, SHA-256 duplicate detection (no crash / no duplicate row), and clean `deleteBook()` removal.
   - `progress-service.test.ts`: verifies CFI + chapter + percent upsert, `read_status` transitions (`unread` → `reading` → `finished`), debounced saving + immediate `flush()`, and persistence across reload.
2. **Playwright Web E2E Tests (`tests/e2e/`):**
   - Generates a synthetic multi-chapter EPUB3 fixture on the fly, imports it via the Library UI file picker, verifies it appears in the Library Grid and List views with title/author/cover.
   - Opens the book in `ReaderPage`, verifies `foliate-js` renders Chapter 1 text cleanly with zero console errors.
   - Taps center to open HUD, opens TOC drawer, jumps to Chapter 3 (or advances several pages), verifies progress updates.
   - Performs a **full page reload** (`page.reload()`), reopens the book from "Continue Reading", and verifies the reader restores the **exact saved CFI / Chapter 3 position** (never resetting to Chapter 1 / 0%).

---

### 6. Workflow & Definition of Done (Mandatory)
1. **Plan Mode First:** Present your concrete implementation plan (exact `foliate-js` integration strategy, file list, CFI race-condition prevention, synthetic EPUB3 fixture design, and test plan). **WAIT for my explicit approval before editing any files.**
2. **Immediate `devlog/` Recording:** Immediately after plan approval, save:
   - `devlog/phase-1/slice-02/prompt.md` (this prompt verbatim)
   - `devlog/phase-1/slice-02/plan.md` (the confirmed implementation plan)
3. **Living Documentation Updates:**
   - Update `docs/CODEBASE_MAP.md` (keep <= 300 lines).
   - Create `docs/modules/epub-engine.md` documenting `FoliateWrapper`, event/iframe tap forwarding, CFI persistence lifecycle, and any `foliate-js` gotchas.
   - Update `docs/DECISIONS.md` with any non-obvious `foliate-js` bundling/integration decisions.
   - Update `README.md` (mark Phase 1 deliverables complete and update run/import instructions).
4. **Full End-of-Phase Verification:**
   - Run `./kanso test` (typecheck, lint, Vitest unit/integration, Playwright E2E — all passing, zero skipped/weakened tests).
   - Run `pnpm build` (clean production build).
   - **Mandatory End-of-Phase APK Build:** Run `./kanso apk` and verify `dist-apk/kanso-debug.apk` builds cleanly with zero Gradle/Kotlin/Capacitor errors.
5. **Handoff & Git Protocol:**
   - Write `devlog/phase-1/slice-02/done.md` and mirror **"What Was Built & How to Run / Verify"** in chat.
   - Create **ONE** clean SSH-signed Conventional Commit on `main` (`feat(slice-02): ...`, no trailers) and push via SSH to `origin main`.
