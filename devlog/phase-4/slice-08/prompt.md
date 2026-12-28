You are implementing **Phase 4, Slice 08 (Bookmarks, Highlights, Notes & "Peek & Return")** for **Kanso**.

### 1. Mandatory Pre-Read (Do This First)
Read these files completely before designing your plan:
- `AGENTS.md` (strict 4-layer boundaries, single-statement SQLite rule, zero internal UI leakage, offline tests, Git/SSH signing rules)
- `VISION.md` (Pillar 5: Labeled Bookmarks, Highlights & Notes, "Peek & Return" Breadcrumb; Pillar 4: Text Selection Action Bar)
- `ARCHITECTURE.md` (4-layer rules, directory structure, Phase 4 Slice 08 scope)
- `SPEC.md` (§3 locked `bookmarks` & `highlights` tables, Slice 08 acceptance criteria)
- `docs/CODEBASE_MAP.md`, `docs/DECISIONS.md`, `docs/modules/epub-engine.md`, and `docs/modules/database.md`

Do NOT read past `devlog/` slices.

---

### 2. Exact Scope for Slice 08 (Deliverables)
Implement strictly Slice 08:

1. **Layer 1 Pure Domain Logic (`src/core/`)**
   - Create pure annotation & Markdown export utilities (zero DOM/React/Capacitor imports):
     - Highlight color palette definitions matching the locked SQLite `CHECK` constraint (`'amber' | 'green' | 'blue' | 'pink' | 'purple'`), with light/sepia/dark/OLED-legible translucent fill & accent tokens.
     - Pure Markdown exporter in `src/core/anki-export.ts` (or `src/core/annotation-export.ts` — keep `ARCHITECTURE.md` in sync): formats a book's highlights (grouped/ordered by chapter & position, quoting `selected_text`, including attached `note`, color tag, and timestamp) and optionally labeled bookmarks into clean, valid Markdown (`exportAnnotationsToMarkdown()`).
     - Pure Peek & Return stack helper (e.g., `src/core/navigation-history.ts`): bounded return-spot stack (`pushReturnSpot`, `popReturnSpot`, deduplicating near-identical consecutive jumps) storing `{ bookId, format, locationCfi?, pageIndex?, scrollFraction, label }` (e.g., `"Ch. 12"` or `"Page 42"`).

2. **Layer 3 EPUB Annotations Engine (`src/engines/epub/annotations.ts` + `foliate-wrapper.ts` + `seamless-scroll.ts`)**
   - Implement `src/engines/epub/annotations.ts` supporting multi-color SVG highlight overlays via `foliate-js`'s overlayer/CFI range API in **Paginated mode** AND cleanly rendering equivalent range overlays inside Kanso's custom **`SeamlessScrollController`** (plus `vertical-rl` chapters!) so switching between Paginated and Continuous Scroll never drops highlights.
   - Extend `FoliateWrapper` / `section-gestures.ts`:
     - Detect non-empty user text selection inside chapter iframes (both desktop mouse drag and Android touch long-press selection handles) and emit a typed `onSelectionChange` payload with `{ text, cfiRange, chapterIndex, chapterTitle, rect }` (coordinates translated cleanly into viewport coordinates so `SelectionMenu` anchors near the selection without clipping off-screen or behind Android safe areas).
     - Support `addHighlight(highlight)`, `updateHighlight(highlight)`, `removeHighlight(id)`, and `clearHighlights()`.
     - Support tapping/clicking an existing highlight to open an edit/note/color/delete popover without triggering page turns or HUD toggles.
     - Ensure highlight overlays dynamically follow the active theme's contrast and remain readable on Paper Light, Warm Sepia, Dark Gray, and True OLED Black (`#000000`).

3. **Layer 3 Annotation Service (`src/services/annotation-service.ts`)**
   - Full CRUD over locked `bookmarks` and `highlights` tables in `SPEC.md §3` (strictly single-statement `db.execute()` calls; **do NOT alter the SQLite DDL**):
     - **Bookmarks:** `listBookmarks(bookId)`, `createBookmark({ bookId, locationCfi?, pageIndex?, chapterTitle, label?, excerpt? })`, `updateBookmarkLabel(id, label)`, `deleteBookmark(id)`. Works seamlessly for **both EPUBs** (`location_cfi` + short text excerpt) and **Comics** (`page_index` + `"Page X"`).
     - **Highlights & Notes:** `listHighlights(bookId)`, `createHighlight({ bookId, cfiRange, chapterIndex, chapterTitle, selectedText, color, note? })`, `updateHighlight(id, { color?, note? })`, `deleteHighlight(id)`.
     - **Markdown Export:** builds clean Markdown via Layer 1 pure formatter and triggers a clean download/save (on Web: `.md` file download; on Android: cleanly saves to a readable location or uses Capacitor Share/Filesystem fallback — never crashes on either platform; document exact Android export behavior clearly).

4. **Layer 4 Reader & Annotation UI (`src/components/reader/`, `src/components/panels/`, `src/store/`)**
   - **One-Tap Labeled Bookmarks (EPUB + Comic):**
     - Add a Bookmark toggle/action button to `ReaderHud` (visually indicates when the current location/page is bookmarked).
     - One tap saves a bookmark immediately with a clean non-blocking prompt/option to add or edit a custom label (e.g., *"Harvest Festival begins"*).
     - Build `src/components/panels/BookmarksPanel.tsx`: lists all bookmarks for the active book with label, chapter/page, excerpt, timestamp; tap to jump (pushing prior spot to Peek & Return!), inline rename label, and delete.
   - **Floating Text Selection Action Bar (`src/components/reader/SelectionMenu.tsx`):**
     - Appears cleanly when text is selected in an EPUB chapter, offering Slice 08's live actions:
       - **5 Highlight Color Swatches** (`amber`, `green`, `blue`, `pink`, `purple`) for instant 1-tap highlight
       - **Highlight + Note** (opens compact note input)
       - **Copy** (copies selected text to clipboard with toast feedback)
     - Keep `SelectionMenu` cleanly structured so Slice 09 can add **First Mention** / **Search** and Slices 11–12 can add **Hint** / **Dict** / **Translate** — do **NOT** render disabled/placeholder buttons for unbuilt slices!
   - **Per-Book Notebook Panel (`src/components/panels/NotebookPanel.tsx`):**
     - Accessible from `ReaderHud` on EPUBs (e.g., alongside TOC & Bookmarks).
     - Displays all highlights & attached notes for the current book ordered by chapter/position, with color filter pills, tap-to-jump (activating Peek & Return!), edit note / change color, delete with clean feedback, and **"Export Markdown"** button.
   - **"Peek & Return" Breadcrumb (`src/components/reader/PeekReturnPill.tsx` + `src/store/ui-store.ts`):**
     - Whenever the user jumps via **TOC**, **Bookmark**, or **Notebook/Highlight** (and ready for Search / First Mention in Slice 09), push the pre-jump reading spot onto the Peek & Return stack in `ui-store.ts`.
     - Display a subtle, unobtrusive floating pill **`← Return to <label>`** (e.g., `← Return to Ch. 3` or `← Return to Page 12`) respecting Android 17 safe areas and never blocking reading flow.
     - Tapping the pill jumps smoothly back to the exact saved CFI / comic page + scroll position and pops the stack. Also offer a small dismiss `×` button on the pill and automatically clear/reset stale return spots when switching/closing a book (while keeping the stack model cross-book-capable for Slice 09's multi-volume First Mention!).
     - Android Back / `Escape` closes open `BookmarksPanel` / `NotebookPanel` / `SelectionMenu` cleanly before exiting the reader.

---

### 3. Explicit Out-of-Scope Guardrails (Do NOT Implement Yet)
- Do NOT implement `indexer.worker.ts`, FTS5 full-text search, Series First-Mention lookup, or Series Glossary (Slice 09).
- Do NOT implement 3-tier series auto-grouping, Shelves, Device File Explorer, or Android `"Open With"` intents (Slice 10).
- Do NOT implement Kuromoji kanji hints, offline JMdict dictionary, Anki `.tsv` export, or translation (Slices 11–12).
- Do NOT alter the locked SQLite DDL in `SPEC.md §3`.
- Zero internal terminology ("Slice 08", "Phase 4", etc.) anywhere in user-facing UI.

---

### 4. Technical Pitfalls & Invariants to Guard Against
- **Highlights Across Flow Switches & Reloads:** Verify that highlights created in Paginated mode still render accurately after reloading the page AND after switching to Seamless Continuous Scroll mode (and vice versa), as well as in `vertical-rl` Japanese books.
- **No `allow-scripts` Regression:** Keep book chapter iframes strictly without `allow-scripts`; attach SVG highlight layers purely from the parent controller via DOM APIs.
- **No CFI Overwrite / Gesture Conflicts:** Selecting text, tapping an existing highlight, or tapping the Peek & Return pill MUST NOT accidentally trigger left/right page turns or toggle the HUD.
- **Single-Statement SQLite Rule & Strict 4-Layer Boundaries:** All SQLite calls live inside `annotation-service.ts` via `DatabaseAdapter` using strictly one statement per `execute()`.

---

### 5. Required Test Coverage
1. **Vitest Unit & Integration Tests (`tests/unit/`):**
   - `annotation-export.test.ts` (or `anki-export.test.ts`): clean Markdown output with chapters, quoted text, notes, color labels, escaping special characters, empty state.
   - `navigation-history.test.ts`: Peek & Return stack push/pop, deduplication, cross-book payload shape, clear on close.
   - `annotation-service.test.ts`: full CRUD for EPUB & Comic bookmarks (including optional labels & `ON DELETE CASCADE` when book is deleted) and EPUB highlights + notes (all 5 valid colors, rejecting invalid colors, updating note/color, ordering by `chapter_index`).
   - `annotations.test.ts` / engine tests: CFI range highlighting & cleanup without leaking DOM nodes or listeners.
2. **Playwright Web E2E Tests (`tests/e2e/annotations.spec.ts` — dev server AND production bundle):**
   - **Bookmarks (EPUB + Comic):** Create a bookmark on Chapter 2 with a custom label, navigate to Chapter 5, open `BookmarksPanel`, tap the bookmark → lands back on Chapter 2 AND displays the **`← Return to ...`** pill → tap the pill → returns directly to Chapter 5. Reload page and verify the labeled bookmark persists. Also test bookmarking + jumping on a synthetic Comic page.
   - **Highlights, Notes & Markdown Export:** Select a passage inside an EPUB chapter iframe → `SelectionMenu` appears → apply a color highlight with a note → verify SVG highlight renders cleanly in Paginated mode, survives a full page reload, AND renders in Continuous Scroll mode. Tap existing highlight to edit its note/change color. Open `NotebookPanel`, filter by color, jump via a highlight (verifying `← Return` pill appears), click **Export Markdown** and verify the downloaded `.md` file contains the exact quoted passage and note.
   - **TOC Peek & Return:** Jump from Chapter 1 to Chapter 4 via TOC → verify `← Return to ...` pill appears → tap it → returns accurately to Chapter 1.
   - Zero console errors/warnings and zero outside requests.

---

### 6. Workflow & Definition of Done (Mandatory)
1. **Plan Mode First:** Present a concrete implementation plan detailing how SVG highlights work in both `foliate-js` Paginated mode and `SeamlessScrollController`, how iframe text selection & `SelectionMenu` positioning work on touch + desktop, Peek & Return stack lifecycle, files to create/modify, and tests. **WAIT for my explicit approval before editing any files.**
2. **Immediate `devlog/` Recording:** Immediately after plan approval, save:
   - `devlog/phase-4/slice-08/prompt.md` (this prompt verbatim)
   - `devlog/phase-4/slice-08/plan.md` (the confirmed implementation plan)
3. **Living Documentation Updates:**
   - Update `docs/CODEBASE_MAP.md` (<= 300 lines), `docs/modules/epub-engine.md` (annotations/highlights in paginated + scrolled + vertical-rl), `docs/DECISIONS.md` (any non-obvious highlight/selection/export decisions), `ARCHITECTURE.md` file tree, and `README.md`.
4. **Verification:**
   - Run `./kanso test` (typecheck, lint, Vitest, Playwright on dev + prod bundle — all passing, zero skipped/weakened tests).
   - Run `pnpm build`.
   - Run `./kanso apk` if any `android/` or Capacitor files changed.
5. **Handoff & Git Protocol:**
   - Write `devlog/phase-4/slice-08/done.md` and mirror **"What Was Built & How to Run / Verify"** in chat.
   - Create **ONE** clean SSH-signed Conventional Commit on `main` (`feat(slice-08): ...`, no `Signed-off-by:` or `Co-Authored-By:` trailers) and push via SSH to `origin main`.
