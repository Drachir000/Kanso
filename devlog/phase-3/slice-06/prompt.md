You are implementing **Phase 3, Slice 06 (Magic-Byte Archive Engine & WASM Worker)** for **Kanso**, laying the bulletproof archive unpacking, metadata extraction, and library-ingestion foundation for CBZ, CBR (including RAR4, RAR5, and solid RAR), and CB7 comics/manga.

### 1. Mandatory Pre-Read (Do This First)
Read these files completely before designing your plan:
- `AGENTS.md` (especially Invariants #1, #2, #3, #4, #8, #9, #10)
- `VISION.md` (Pillar 2: Bulletproof Comic & Manga Engine)
- `ARCHITECTURE.md` (4-layer rules, §4B Comic/Manga Pipeline, Phase 3 Slice 06 scope)
- `SPEC.md` (§1 locked `fflate` + `libarchive.js` stack, §3 `books` schema, §6 Archive/Image Magic-Byte Spec & Oversized Texture Guard, Slice 06 acceptance criteria)
- `docs/CODEBASE_MAP.md`, `docs/DECISIONS.md`, and `docs/modules/database.md`

Do NOT read past `devlog/` slices.

---

### 2. Exact Scope for Slice 06 (Deliverables)
Implement strictly Slice 06:

1. **Layer 1 Pure Domain Logic (`src/core/`)**
   - **Extend `src/core/magic-bytes.ts`** (already has image signatures from Slice 05):
     - Add strict archive signature detection (`detectArchiveType(bytes: Uint8Array)`):
       - ZIP (`50 4B 03 04` or `50 4B 05 06` or `50 4B 07 08`) → `'zip'`
       - RAR4 (`52 61 72 21 1A 07 00`) → `'rar4'`
       - RAR5 (`52 61 72 21 1A 07 01 00`) → `'rar5'`
       - 7-Zip (`37 7A BC AF 27 1C`) → `'7z'`
     - Keep `detectImageFormat(bytes)` supporting JPEG, PNG, WebP, AVIF, and GIF (`SPEC.md §6`).
   - **Update `src/core/book-format.ts`:**
     - Accept comic archives (`.cbz`, `.cbr`, `.cb7`, or misnamed archives whose magic bytes are RAR4/RAR5/7z, or ZIP archives that are NOT valid EPUBs — i.e. no `mimetype` = `application/epub+zip` / `META-INF/container.xml`).
     - Map detected archive content cleanly to `BookFormat` (`'cbz'` | `'cbr'` | `'cb7'`), **strictly prioritizing magic bytes over file extension** (e.g., a ZIP archive renamed `.cbr` is still parsed via `fflate`, while a RAR5 archive renamed `.cbz` routes to `libarchive.js`!).
     - Ensure comics can **NEVER** be routed to the EPUB engine (Invariant #3).
   - **Create `src/core/natural-sort.ts`:**
     - Pure, locale-independent natural numeric comparator (`naturalCompare(a, b)`) sorting multi-digit numbers numerically (`page2.png` before `page10.png`, `ch01/002.jpg` before `ch01/010.jpg`, `Vol. 2` before `Vol. 10`), handling nested chapter folder paths cleanly (sorting folder-by-folder naturally when flattened) and remaining 100% deterministic across platforms.
   - **Create `src/core/comic-info.ts`:**
     - Pure archive entry hygiene rules (`isExcludedArchiveEntry(path)`): ignores `__MACOSX/`, dotfiles/dot-segments (`/.`, `.DS_Store`), `Thumbs.db`, `desktop.ini`, `ComicInfo.xml`, directories, and unsupported extensions before decoding (with final image magic-byte check on extracted bytes).
     - Pure `ComicInfo.xml` parser (`parseComicInfoXml(xml: string)` — pure TypeScript string/XML parsing with zero DOM dependency so it runs identically in Node, Workers, and browsers): extracts `title`, `series`, `number` (numeric `seriesIndex`), `volume`, `writer` / `penciller` / `author`, `languageIso`, `manga` (`'Yes' | 'YesAndRightToLeft' | 'No' | 'Unknown'` → reading direction hint `'rtl' | 'ltr' | 'auto'`), `pageCount`, and explicit cover entry index if `<Pages><Page Image="..." Type="FrontCover" /></Pages>` is declared.

2. **Layer 2 Archive Web Worker (`src/workers/archive.worker.ts`)**
   - Install and bundle `fflate` (`^0.8.2`) and `libarchive.js` (`^2.0.2`) (or verify exact Vite + Capacitor Android WebView offline WASM bundling — zero CDN URLs, zero COOP/COEP headers so Jellyfin covers and OPFS stay intact!).
   - Implement `src/workers/archive.worker.ts` communicating via strictly typed request/response messages:
     - `openArchive(archiveId, bytes)` (using Transferable `ArrayBuffer` where appropriate to avoid duplicating 100MB+ buffers unnecessarily):
       1. Inspects first 16+ bytes with `detectArchiveType()` (never trusts filename extension).
       2. Routes ZIP to `fflate`; routes RAR4, RAR5, solid RAR, and 7z to `libarchive.js` WASM.
       3. Enumerates all entries, extracts & parses `ComicInfo.xml` (case-insensitive path match) if present, filters out non-image junk via `isExcludedArchiveEntry()`, flattens nested chapter subfolders, and orders candidate image entries using `naturalCompare()`.
       4. Validates candidate entries (skipping zero-byte or non-image entries cleanly instead of crashing or emitting blank pages) and returns `{ archiveType, pages: ComicPageEntry[], comicInfo }`.
     - `extractEntry(archiveId, entryPath)` → returns `{ bytes: Uint8Array, mimeType, format }` (exact unmodified original bytes, validated with `detectImageFormat()`).
     - `closeArchive(archiveId)` → frees worker-side archive handles and buffers immediately.
   - Guard against malformed/password-protected/corrupted archives with clean, descriptive user-facing error messages (never hanging the worker or crashing the main thread).

3. **Layer 3 Comic Engine Core (`src/engines/comic/`)**
   - **`src/engines/comic/comic-archive.ts`:** Typed client managing `archive.worker.ts` (supporting a clean mockable/injectable worker interface for fast Vitest unit tests), exposing `open()`, `getManifest()`, `extractRawPage(index)`, `extractCover()`, and `close()`.
   - **`src/engines/comic/image-decoder.ts`:**
     - Safe decoding helper for comic images (`JPEG`, `PNG` incl. 16-bit, `WebP`, `AVIF`, `GIF`, and graceful fallback if `createImageBitmap` fails on unusual color profiles like CMYK JPEGs).
     - **Oversized Texture Guard (`SPEC.md §6`):** Inspects decoded pixel dimensions (`width × height`); if `width > 4096 || height > 4096` (or configurable max dimension for tests), renders a cleanly downscaled display copy (`<= 4096px` on the longest edge via `OffscreenCanvas`/`HTMLCanvasElement` strictly for display) and returns `{ displayUrl, naturalWidth, naturalHeight, displayWidth, displayHeight, wasDownscaled }` while **NEVER** modifying or discarding the archive's raw original bytes (so Slice 07's Lightbox Lossless Export always reads 100% unmodified archive bytes).

4. **Layer 3 & 4 Library Ingestion for Comics (`src/services/library-service.ts`, `src/adapters/filesystem/`, UI)**
   - Update `FileSystemAdapter.pickBookFiles()` accept filter on Web & Android to include `.cbz`, `.cbr`, `.cb7` alongside `.epub`/`.mobi`/`.azw3`/`.fb2`.
   - Extend `library-service.ts` to ingest comic archives cleanly:
     - Detects comic format via `book-format.ts` / magic bytes (never passes comics to `foliate-js`!).
     - Opens via `ComicArchive` to extract page count (`books.page_count`), `ComicInfo.xml` metadata (title fallback to clean filename, author from Writer/Penciller, language, writing-mode hint), and cover image (raw bytes of the `FrontCover` page if specified in `ComicInfo.xml`, otherwise page 0; saved safely to `covers/<id>.<ext>`).
     - Preserves SHA-256 deduplication (`books.file_hash`) and clean rollback on failed DB insert + clean file deletion on `deleteBook()`.
     - Note: Keep `books.writing_mode = 'auto'` on import (store/derive any `ComicInfo.xml` reading direction cleanly without overwriting manual user overrides).
     - **Do NOT alter the locked SQLite DDL in `SPEC.md §3`.**
   - Update Library UI (`BookCard`, `BookGrid`, `ReaderPage`):
     - Imported comics appear cleanly in the Library Grid and Compact List with their extracted cover, title, author (if present), and page count / subtle format indicator.
     - Until the dedicated Comic Viewer arrives in Slice 07, clicking a comic in the Library must **NEVER** pass it to `FoliateWrapper` or crash—handle it cleanly and gracefully with zero internal slice/phase terminology in the UI (e.g., show a clean book info view or a simple non-technical notice that returns cleanly to the Library).

---

### 3. Explicit Out-of-Scope Guardrails (Do NOT Implement Yet)
- Do NOT build `ComicViewport`, the 4 comic reading modes (RTL, LTR, Vertical Paginated, Webtoon Continuous), `ComicPreloader` sliding window, double-page spread layout, comic progress saving, or comic Lightbox integration yet (Slice 07).
- Do NOT implement 3-tier automatic series grouping into the `series` table yet (Slice 10 — just parse `ComicInfo.xml` cleanly in `src/core/comic-info.ts` so Slice 10 can consume it directly!).
- Do NOT implement Android Device File Explorer, `MANAGE_EXTERNAL_STORAGE`, or Android `"Open With"` intents yet (Slice 10).
- Zero internal terminology ("Slice 06", "Phase 3", "Coming in Slice 07", etc.) anywhere in user-facing UI.

---

### 4. Technical Pitfalls & Invariants to Guard Against
- **`libarchive.js` WASM Bundling (Vite Dev + Production Build + Android WebView):** `libarchive.js` often expects its `.wasm` and internal worker script at specific relative paths that break in Vite production builds (`dist/`) or inside Capacitor's `https://localhost/` Android WebView unless configured explicitly (e.g., `?url` asset import or static copy into `public/`). Prove that `libarchive.js` actually loads and unpacks a real RAR/7z archive in **both** Vite dev server and the production build in Playwright!
- **No COOP/COEP Headers:** Do NOT enable `Cross-Origin-Opener-Policy` / `Cross-Origin-Embedder-Policy` headers (remember Decision from Slice 01—they would break Jellyfin cover images later!). Ensure `libarchive.js` runs cleanly without `SharedArrayBuffer`.
- **Single-Statement SQLite Rule & Strict 4-Layer Boundaries:** Extend ESLint boundary tests if needed so UI components never import `fflate`, `libarchive.js`, or `archive.worker.ts` directly.
- **No Blank Pages From Junk Entries:** Some community archives put a text/HTML note or macOS resource fork (`._page01.jpg`) with a `.jpg` extension! Filtering `._*` dotfiles AND validating image magic bytes guarantees those entries never become blank pages.

---

### 5. Required Test Coverage
1. **Synthetic Comic Archive Fixtures (`tests/fixtures/synthetic-comic.ts`):**
   - Programmatically generate tiny valid ZIP/CBZ archives containing patterned PNG/JPEG/WebP images, nested chapter folders (`ch01/page2.png`, `ch01/page10.png`), `ComicInfo.xml`, and archive junk (`__MACOSX/._page1.png`, `.DS_Store`, `Thumbs.db`, `desktop.ini`, and a bogus text file renamed `fake.jpg`).
   - Generate a **misnamed ZIP-as-CBR** (`misnamed.cbr` containing ZIP magic bytes).
   - Include tiny synthetic **7z** and **RAR4/RAR5** fixtures (either generated deterministically via local CLI tools during fixture creation if available, or tiny minimal valid synthetic binary byte arrays built in code / deterministic `tests/fixtures/` helper — zero copyrighted media!) so `libarchive.js` WASM unpacking is genuinely tested, alongside mocked-worker unit tests for error/edge cases.
   - Include a programmatic oversized test image fixture (e.g., `5000 × 100` PNG) to verify the `> 4096px` display downscale guard in `image-decoder.ts` while proving raw bytes remain untouched.
2. **Vitest Unit & Integration Tests (`tests/unit/`):**
   - `magic-bytes.test.ts`: ZIP, RAR4, RAR5, 7z, plus all image formats (`JPEG`, `PNG`, `WebP`, `AVIF`, `GIF`), truncated/unknown inputs.
   - `natural-sort.test.ts`: `page2` < `page10`, nested chapter paths (`ch2/p1` < `ch10/p1`), leading zeros, Unicode/Japanese volume/chapter names (`第2話` < `第10話`).
   - `comic-info.test.ts`: full `ComicInfo.xml` parsing (Title, Series, Number, Volume, Writer, LanguageISO, Manga RTL/LTR flags, FrontCover page), missing/malformed XML resilience, junk entry filter (`__MACOSX/`, `._*`, `.DS_Store`, `Thumbs.db`, `ComicInfo.xml`).
   - `comic-archive.test.ts` & `image-decoder.test.ts`: magic-byte routing (CBZ, misnamed ZIP-as-CBR, RAR4/RAR5, 7z), junk filtering, natural page order, `> 4096px` downscale guard preserving raw byte SHA-256 identity, corrupted/empty archive error handling.
   - `library-service.test.ts`: importing synthetic CBZ + misnamed CBR + ComicInfo cover extraction, SQLite `books` row (`format`, `page_count`, `title`, `author`, `cover_path`), SHA-256 dedup, and `deleteBook()` cleanup.
3. **Playwright Web E2E Tests (`tests/e2e/` — dev server AND production bundle):**
   - Import synthetic CBZ, misnamed ZIP-as-CBR, and a real `libarchive.js`-handled archive (7z and/or RAR5) through the Library file picker.
   - Verify all import cleanly with extracted cover, title/author from `ComicInfo.xml`, and correct page count—proving the real `archive.worker.ts` + `fflate` + `libarchive.js` WASM run cleanly inside Chromium on both dev and production bundles with zero console/page errors.
   - Verify duplicate comic import is detected gracefully and deleting a comic removes it cleanly.
   - Verify tapping an imported comic does NOT crash or invoke `foliate-js`.

---

### 6. Workflow & Definition of Done (Mandatory)
1. **Plan Mode First:** Present a concrete implementation plan detailing how `libarchive.js` WASM is bundled offline for Vite + Android WebView without COOP/COEP, worker message protocol, oversized-image decoding, `ComicInfo.xml` parsing, files to create/modify, and test strategy (including how RAR4/RAR5/7z fixtures are constructed offline). **WAIT for my explicit approval before editing any files.**
2. **Immediate `devlog/` Recording:** Immediately after plan approval, save:
   - `devlog/phase-3/slice-06/prompt.md` (this prompt verbatim)
   - `devlog/phase-3/slice-06/plan.md` (the confirmed implementation plan)
3. **Living Documentation Updates:**
   - Update `docs/CODEBASE_MAP.md` (<= 300 lines).
   - Create `docs/modules/comic-engine.md` documenting magic-byte routing, `archive.worker.ts` (`fflate` + `libarchive.js` WASM bundling & gotchas), junk filtering, natural sorting, `ComicInfo.xml`, and `image-decoder.ts` texture guard.
   - Update `docs/DECISIONS.md` with any non-obvious `libarchive.js`/WASM bundling or decoding decisions.
   - Update `README.md` and `ARCHITECTURE.md` file tree if needed.
4. **Verification:**
   - Run `./kanso test` (typecheck, lint, Vitest, Playwright on dev + prod bundle — all passing, zero skipped/weakened tests).
   - Run `pnpm build` (verify WASM assets are cleanly bundled into `dist/`).
   - Run `./kanso apk` if any `android/` or Capacitor config changes are needed (otherwise Slice 07 closes Phase 3 with the mandatory APK build).
5. **Handoff & Git Protocol:**
   - Write `devlog/phase-3/slice-06/done.md` and mirror **"What Was Built & How to Run / Verify"** in chat.
   - Create **ONE** clean SSH-signed Conventional Commit on `main` (`feat(slice-06): ...`, no `Signed-off-by:` or `Co-Authored-By:` trailers) and push via SSH to `origin main`.
