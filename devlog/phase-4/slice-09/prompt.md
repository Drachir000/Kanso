You are implementing **Phase 4, Slice 09 (FTS5 Trigram Indexing, Search & Spoiler-Free "First Mention")** for **Kanso**, delivering Kanso's signature offline full-text search and spoiler-free Series First-Mention / Lore Lookup engine.

### 1. Mandatory Pre-Read (Do This First)
Read these files completely before designing your plan:
- `AGENTS.md` (especially **Invariant #7: Strict Spoiler Guard**, Schema Lock, single-statement SQLite rule, zero internal UI leakage)
- `VISION.md` (Pillar 5: Full-Text Search & Spoiler-Free "First Mention / Lore Lookup", Series Glossary)
- `ARCHITECTURE.md` (4-layer rules, §4C Spoiler-Free Series First-Mention Lookup, Phase 4 Slice 09 scope)
- `SPEC.md` (§3 `book_chunks`, `book_text_fts`, `series_glossary`, `books.fts_indexed`; Slice 09 acceptance criteria)
- `docs/CODEBASE_MAP.md`, `docs/DECISIONS.md` (note the Open Point referencing `modules/database.md` search traps!), `docs/modules/database.md`, and `docs/modules/epub-engine.md`

Do NOT read past `devlog/` slices.

---

### 2. Exact Scope for Slice 09 (Deliverables)
Implement strictly Slice 09:

1. **Layer 1 Pure Spoiler Guard & Snippet/Text Math (`src/core/spoiler-guard.ts`)**
   - Implement strict, 100% unit-testable pure functions in `src/core/spoiler-guard.ts` (zero DOM/SQL/React imports):
     - `isWithinSpoilerBoundary(candidate, cursor)` enforcing `AGENTS.md` Invariant #7 with mathematical exactness:
       - **In a Series (`seriesId !== null`):**
         - Candidate MUST be in the same `seriesId`.
         - Candidate with `seriesIndex === null` (unnumbered book) is excluded from earlier-volume results unless it IS the current book (`candidate.bookId === cursor.bookId`).
         - Strict boundary: `(candidate.seriesIndex < cursor.seriesIndex) OR (candidate.bookId === cursor.bookId AND (candidate.chapterIndex < cursor.chapterIndex OR (candidate.chapterIndex === cursor.chapterIndex AND candidate.charOffset <= cursor.charOffset)))`.
         - **NEVER** allow matches from a later volume (`seriesIndex > cursor.seriesIndex`), a later chapter in the current volume, or a later character offset in the current chapter!
       - **Standalone Book (`seriesId === null`):**
         - Strictly `candidate.bookId === cursor.bookId` AND `(candidate.chapterIndex < cursor.chapterIndex OR (candidate.chapterIndex === cursor.chapterIndex AND candidate.charOffset <= cursor.charOffset))`.
     - `rankFirstMentions(matches, cursor)` ordering strictly by `(seriesIndex ASC, chapterIndex ASC, charOffset ASC)` and returning `{ earliest, firstFive }`.
     - Pure **context snippet extractor** extracting 2–3 surrounding sentences (supporting both Latin punctuation `. ! ?` and Japanese punctuation `。！？「」`) around a match offset, plus safe query normalization/escaping for FTS5 `MATCH` and `< 3`-character `LIKE` fallback.
     - Pure **XHTML-to-plain-text paragraph extractor** (usable inside `indexer.worker.ts` and tested directly in Vitest) that:
       - Strips `<rt>` and `<rp>` furigana elements BEFORE concatenating ruby base text (critical! `<ruby>転生<rt>てんせい</rt></ruby>したら` MUST index as `"転生したら"`, NEVER `"転生てんせいしたら"`!).
       - Preserves block/paragraph boundaries (`p`, `h1`–`h6`, `li`, `blockquote`, `div`), tracks exact `paragraphIndex` and cumulative `charOffset` per chapter, and normalizes whitespace cleanly.

2. **Layer 2 Background Indexer Web Worker (`src/workers/indexer.worker.ts`)**
   - Build a dedicated module Web Worker extracting searchable chapter paragraphs (`{ chapterIndex, chapterTitle, paragraphIndex, charOffset, textContent }`) from EPUB archives completely off the main thread so 120Hz scrolling and page turns never stutter.
   - Reuse existing ZIP/EPUB parsing cleanly (remember ESLint boundaries: no React/UI imports in `src/workers/`).
   - Emit progress updates per book (`chaptersDone / totalChapters`) and support cancellation when a book is deleted while indexing.

3. **Layer 3 Search, Indexing Queue & Glossary Service (`src/services/search-service.ts`)**
   - **Critical Database Traps to Solve Cleanly (from `docs/modules/database.md`):**
     1. **FTS5 External-Content Delete Sync:** `book_text_fts` uses `content='book_chunks', content_rowid='id'`. Deleting a book cascades to `book_chunks` via `ON DELETE CASCADE`, which in SQLite does **NOT** automatically delete entries from `book_text_fts` (and SQLite `ON DELETE CASCADE` does NOT fire `AFTER DELETE` triggers!). Whenever `deleteBook(bookId)` (in `library-service.ts`) or `reindexBook(bookId)` removes chunks, you MUST explicitly issue the FTS5 `'delete'` command for that book's existing `book_chunks` rows **before** deleting the `book_chunks` / `books` row (inside a transaction using single-statement `execute()` calls), so subsequent FTS5 searches NEVER fail with `"missing row"`! Verify this explicitly with an integration test on both SQLite WASM and Node SQLite!
     2. **Short Queries (`< 3` Characters) Fallback:** SQLite FTS5 `trigram` returns 0 rows for 1–2 character terms (e.g., Japanese names like `転生`, `魔王`, or short English names like `Al`). When the normalized search term has `< 3` characters (by Unicode code point length), transparently execute a parameterized `INSTR(LOWER(text_content), LOWER(?))` / `LIKE` query over `book_chunks` with the **exact same spoiler-guard SQL predicate and ordering**!
   - **Background Indexing Queue:**
     - Automatically queues newly imported EPUBs in the background (non-blocking — import completes immediately without waiting for indexing) and lazily catches up any existing EPUBs where `books.fts_indexed = 0` on app startup or when Search/First Mention is opened.
     - Inserts `book_chunks` + corresponding `book_text_fts` rows in small chunked transactions (single-statement `execute()` calls) and flips `books.fts_indexed = 1` atomically when complete.
     - Exposes live indexing status (`idle` | `indexing` with book title & progress) so the UI can show a subtle, non-intrusive status indicator when needed.
   - **In-Book Full-Text Search (`searchInBook(bookId, query)`):**
     - Returns matched occurrences ordered by `(chapterIndex ASC, charOffset ASC)` with chapter title, highlighted context snippet, `chapterIndex`, `charOffset`, and `locationCfi` (if stored) so tapping jumps accurately to the exact chapter/paragraph in the reader.
   - **Spoiler-Free Series First-Mention (`findFirstMention({ bookId, term, cursor })`):**
     - Resolves the current book's `(series_id, series_index)` and enforces Invariant #7 in **both** the SQL query AND a defensive Layer 1 `spoiler-guard.ts` post-filter (defense-in-depth!).
     - Returns `{ earliest (with 2–3 surrounding sentences), firstFive, totalEarlierCount, searchedBookCount, pendingIndexCount }` (if an earlier volume in the series hasn't finished indexing yet, triggers priority indexing for it and indicates clearly).
   - **Pinned Series Glossary (`series_glossary` table):**
     - `listGlossary(seriesId)`, `pinToGlossary({ seriesId, term, definition, sourceBookId?, sourceChapterIndex?, sourceCfi? })`, `updateGlossaryEntry(id, { term, definition })`, `deleteGlossaryEntry(id)`.
     - *(Note: `series_glossary.series_id` is `NOT NULL REFERENCES series(id)`. When a book is in a series, "Pin to Series Glossary" saves directly to `series_glossary`; if the book is currently standalone without a series, handle cleanly—e.g. offer a quick "Create series to pin glossary" or gracefully explain pinning is available for books in a series without crashing!)*
   - **Current Cursor Character Offset (`progress.char_offset`):**
     - Ensure `FoliateWrapper` / `reader-store.ts` accurately computes and updates the reader's current `(chapterIndex, charOffset)` (both live on relocate and for the exact selected term's offset when triggering First Mention from `SelectionMenu`!) so the spoiler guard is exact down to the character offset within the current chapter.

4. **Layer 4 Search, First-Mention & Glossary UI (`src/components/panels/`, `SelectionMenu.tsx`, `ReaderHud.tsx`)**
   - **`src/components/panels/SearchPanel.tsx`:** Accessible from `ReaderHud` (search icon) and `SelectionMenu` (**Search**). Debounced search input, result count, indexing progress indicator if current book is still indexing, chapter-grouped/ordered results with bolded match snippet; tapping a result pushes the current spot onto **Peek & Return** (`ui-store.ts`) and jumps directly to that location (highlighting/scrolling to the matched passage!).
   - **`src/components/panels/FirstMentionPanel.tsx`:** Accessible from `SelectionMenu` (**First Mention**) and a quick tab/toggle inside Search:
     - Shows a subtle spoiler-guard indicator (e.g., *"Searching up to your current spot in Vol. 2, Ch. 4"*).
     - Displays the **#1 Earliest Match** expanded with 2–3 surrounding sentences of context, source volume + chapter label, and a **"Jump to passage"** button (pushes current book + CFI to **Peek & Return**, even when jumping to an earlier volume in the same series!).
     - Displays the compact **"First 5 Mentions"** list below so if the #1 hit was a brief prologue name-drop, the user can immediately inspect mentions #2–#5.
     - Includes **"Pin to Series Glossary"** button (pre-filled with the term and editable 1–2 sentence definition/excerpt) + a **Series Glossary** view/tab listing all pinned character/lore cards for the current series (with tap-to-jump source link, edit, and delete).
   - **Cross-Book Peek & Return:** Verify that if you are reading Volume 2 Ch. 4, tap a First-Mention match in Volume 1 Ch. 1, Kanso opens Volume 1 at Ch. 1 and shows **`← Return to <Vol. 2 title> · Ch. 4`**—and tapping that pill navigates right back to Volume 2 at the exact saved CFI!
   - **Update `SelectionMenu.tsx`:** Add **First Mention** and **Search** actions cleanly alongside Slice 08's Highlight & Copy actions (still NO dead buttons for Slice 11–12 Japanese Dict/Translate!).

---

### 3. Explicit Out-of-Scope Guardrails (Do NOT Implement Yet)
- Do NOT implement 3-tier automatic series grouping UI, Shelves, Device File Explorer, or Android `"Open With"` intents yet (Slice 10 — `SearchService` simply reads `books.series_id` and `books.series_index` directly from SQLite, and tests populate multi-volume series via SQLite/service helpers).
- Do NOT implement Kuromoji morphological analysis, Kanji hints, JMdict dictionary, or translation (Slices 11–12).
- Do NOT alter the locked SQLite DDL unless a genuine additive v2 migration is strictly justified (prefer explicit transactional FTS5 `'delete'` cleanup in `deleteBook()` / `reindexBook()` so `SPEC.md §3` DDL stays locked and clean!).
- Zero internal terminology ("Slice 09", "Phase 4", etc.) anywhere in user-facing UI.

---

### 4. Technical Pitfalls & Invariants to Guard Against
- **Spoiler Guard Air-Tightness (Invariant #7):** Test EVERY boundary edge case explicitly:
  - Later volume (`series_index = 3` when reading `series_index = 2`) → MUST be blocked.
  - Later chapter in current volume (`chapter_index = 4` when reading `chapter_index = 2`) → MUST be blocked.
  - Later character offset in current chapter (`char_offset = 500` when cursor is at `char_offset = 200`) → MUST be blocked.
  - Earlier character offset in current chapter (`char_offset = 50` when cursor is at `char_offset = 200`) → MUST be included.
  - Unnumbered book (`series_index IS NULL`) in same series → MUST NOT leak as an earlier volume.
- **Japanese `<ruby><rt>` Stripping:** Verify with a Japanese EPUB containing `<ruby>転生<rt>てんせい</rt></ruby>したら` that searching `"転生したら"` AND the 2-char term `"転生"` both return exact matches!
- **FTS5 Delete Integrity:** Verify deleting an indexed book (from a 3-volume series) removes its FTS5 index entries cleanly and running another FTS5 search immediately afterward succeeds with zero `"missing row"` errors.
- **UI Responsiveness:** Never index synchronously on the main thread; chunk SQLite writes so scrolling/tapping stays smooth.

---

### 5. Required Test Coverage
1. **Synthetic 3-Volume Series Fixtures (`tests/fixtures/synthetic-epub.ts`):**
   - Generate a 3-volume synthetic EPUB3 series (e.g., *Chronicles of Jura Vol. 1, Vol. 2, Vol. 3*, plus Japanese `<ruby>` passages):
     - Character/term `"Veldora"` introduced in Vol. 1 Ch. 1, mentioned again in Vol. 1 Ch. 3, Vol. 2 Ch. 1, Vol. 2 Ch. 2 (before cursor), Vol. 2 Ch. 2 (after cursor — spoiler!), Vol. 2 Ch. 4 (spoiler!), and Vol. 3 Ch. 1 (major spoiler!).
     - Short 2-character Japanese term (`"転生"`, inside `<ruby>転生<rt>てんせい</rt></ruby>したら`) and short 2-char Latin term (`"Al"`) to verify `< 3` char fallback.
2. **Vitest Unit & Integration Tests (`tests/unit/`):**
   - `spoiler-guard.test.ts`: exhaustive boundary tests across volumes, chapters, character offsets, standalone books, and null `series_index`.
   - `text-extractor.test.ts`: XHTML stripping, `<rt>`/`<rp>` removal inside `<ruby>`, paragraph offsets, Japanese & English sentence context extraction.
   - `search-service.test.ts`: real SQLite FTS5 trigram indexing + search (English + Japanese `>= 3` chars + `< 3` char fallback), 3-volume First-Mention spoiler guard proving Vol. 3 and later Vol. 2 chapters/offsets are strictly excluded, deleting an indexed book without causing FTS5 `"missing row"` errors, and `series_glossary` CRUD.
3. **Playwright Web E2E Tests (`tests/e2e/search.spec.ts` — dev server AND production bundle):**
   - Import the 3-volume synthetic EPUB3 series (linking them into one series for the test), verify background indexing completes cleanly without freezing UI or console errors.
   - Open Vol. 2 Ch. 2:
     - **Normal Search:** Open `SearchPanel`, search an English term and a 2-char Japanese term → verify hits appear → tap a hit → jumps to target passage with `← Return` pill active → tap pill to return.
     - **Spoiler-Free First Mention:** Select `"Veldora"` in Vol. 2 Ch. 2 → tap **First Mention** in `SelectionMenu` → verify #1 earliest match shows **Vol. 1 Ch. 1** with 2–3 sentences of context, First 5 Mentions list includes ONLY earlier occurrences, and **ZERO** text from Vol. 2 Ch. 4 or Vol. 3 ever appears!
     - **Cross-Book Peek & Return:** Tap the Vol. 1 Ch. 1 First-Mention match → opens Vol. 1 at Ch. 1 → tap **`← Return`** pill → returns cleanly to Vol. 2 Ch. 2!
     - **Pin to Series Glossary:** Pin `"Veldora"` to Series Glossary, reload the page, reopen Glossary, verify the pinned card persists, edit and delete cleanly.
   - Delete Vol. 1 from Library and run another search in Vol. 2 → verify zero FTS5 `"missing row"` errors!

---

### 6. Workflow & Definition of Done (Mandatory)
1. **Plan Mode First:** Present a concrete implementation plan detailing `indexer.worker.ts`, `<rt>` stripping, FTS5 delete-sync strategy, `< 3` char query fallback, exact `char_offset` tracking, cross-book Peek & Return, files to create/modify, and test plan. **WAIT for my explicit approval before editing any files.**
2. **Immediate `devlog/` Recording:** Immediately after plan approval, save:
   - `devlog/phase-4/slice-09/prompt.md` (this prompt verbatim)
   - `devlog/phase-4/slice-09/plan.md` (the confirmed implementation plan)
3. **Living Documentation Updates:**
   - Update `docs/CODEBASE_MAP.md` (<= 300 lines), `docs/modules/database.md` (close the FTS5 delete-cleanup & `< 3` char traps), create `docs/modules/search-and-series.md` (indexing worker, trigram + short-term fallback, spoiler guard, glossary), update `docs/DECISIONS.md` and `README.md`.
4. **Verification:**
   - Run `./kanso test` (typecheck, lint, Vitest, Playwright on dev + prod bundle — all passing, zero skipped/weakened tests).
   - Run `pnpm build`.
   - Run `./kanso apk` if any `android/` or Capacitor files changed.
5. **Handoff & Git Protocol:**
   - Write `devlog/phase-4/slice-09/done.md` and mirror **"What Was Built & How to Run / Verify"** in chat.
   - Create **ONE** clean SSH-signed Conventional Commit on `main` (`feat(slice-09): ...`, no trailers) and push via SSH to `origin main`.
