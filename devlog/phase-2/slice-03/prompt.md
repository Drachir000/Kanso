You are implementing **Phase 2, Slice 03 (Reading Modes & Japanese Vertical Typography)** for **Kanso**, extending the `foliate-js` EPUB engine built in Phase 1.

### 1. Mandatory Pre-Read (Do This First)
Read these files completely before designing your plan:
- `AGENTS.md` (rules, invariants—especially Invariant #6 on native vs synthetic furigana and Invariant #8 on zero internal UI leakage)
- `VISION.md` (Pillar 1: Reading Directions & Flow Modes, Native Furigana)
- `ARCHITECTURE.md` (4-layer rules, §4A EPUB data flow, Phase 2 Slice 03 scope)
- `SPEC.md` (locked stack, `books.writing_mode`, Slice 03 acceptance criteria)
- `docs/CODEBASE_MAP.md`, `docs/DECISIONS.md`, and `docs/modules/epub-engine.md`

Do NOT read past `devlog/` slices.

---

### 2. Exact Scope for Slice 03 (Deliverables)
Implement strictly Slice 03:

1. **Layer 1 Pure Logic (`src/core/`)**
   - Extend `src/core/tap-zones.ts`:
     - Support automatic RTL / `vertical-rl` mirroring (`left` = next page, `right` = previous page, `center` = toggle HUD) via pure functions with zero DOM imports.
     - Define clean tap-zone resolution for continuous vertical scroll mode (center tap toggles HUD; optional edge taps scroll smoothly without misfiring paginated turns).
   - Add pure reading-mode / writing-mode resolution helpers (e.g., resolving effective writing mode from `book.writingMode` override `'auto' | 'ltr' | 'rtl' | 'vertical-rl'` + detected EPUB metadata/CSS hint, and validating allowed flow + writing-mode combinations).

2. **Layer 3 Kindle-Style Seamless Continuous Vertical Scroll (`src/engines/epub/seamless-scroll.ts`)**
   - Implement `SeamlessScrollController` in `src/engines/epub/seamless-scroll.ts` integrated cleanly with `FoliateWrapper`.
   - **No Chapter Walls:** `foliate-js`'s default `scrolled` mode scrolls only one spine item at a time. Implement seamless chapter stitching across EPUB spine boundaries (pre-rendering/appending adjacent chapters as the user approaches the top or bottom boundary and trimming far-off chapters to keep memory bounded on long 50+ chapter light novels) so the user can scroll smoothly from cover to cover with no dead stops or jarred scroll resets.
   - Preserve exact `relocate` CFI + `chapterIndex` + `scroll_fraction` + `percent` updates as the user scrolls across chapter boundaries, and preserve the exact reading position when switching live between **Paginated** and **Continuous Scroll** modes (and across full page reload / Android app restart).

3. **Layer 3 Japanese Vertical Typography (`vertical-rl`) & Native `<ruby>` Polish (`src/engines/epub/`)**
   - **Auto-Detection + Manual Override:**
     - Auto-detect `vertical-rl` (and `rtl`) from both EPUB OPF `page-progression-direction="rtl"` and chapter/book CSS (`writing-mode: vertical-rl` / `-epub-writing-mode: vertical-rl`), keeping `books.writing_mode = 'auto'` by default unless the user explicitly overrides it.
     - Persist per-book manual overrides (`auto`, `ltr`, `rtl`, `vertical-rl`) to `books.writing_mode` via a clean single-statement update in `library-service.ts` (do NOT alter the locked SQLite DDL).
     - Apply the effective writing mode live in `FoliateWrapper` + `style-injector.ts` without losing CFI position.
   - **Automatic RTL / `vertical-rl` Navigation Inversion:**
     - When effective reading direction is `rtl` or `vertical-rl`, automatically invert tap zones (left = forward, right = backward), touch swipe directions, and keyboard Left/Right arrow navigation (`ArrowLeft` = forward, `ArrowRight` = backward).
     - Handle the interaction between `vertical-rl` and continuous scroll cleanly and predictably (e.g., if the user forces Continuous Vertical Scroll on a `vertical-rl` book, either force horizontal text flow for vertical scroll or provide clear, non-broken continuous scrolling behavior—document the exact rule in `docs/modules/epub-engine.md` and keep text 100% readable).
   - **Native `<ruby>` / `<rt>` Styling & "Hide / Dim Native Furigana" Toggle:**
     - Polish native `<ruby>` / `<rt>` CSS in `src/engines/epub/style-injector.ts` and `src/styles/reader-themes.css` so publisher-authored furigana renders cleanly **above** kanji in horizontal mode and **to the right** of kanji in `vertical-rl` mode without overlapping adjacent lines/columns.
     - Implement a 3-state **Native Furigana** display setting (`'show'` | `'dim'` | `'hide'`, defaulting to `'show'`) persisted via `settings-service.ts` (`app_settings`, Zod-validated):
       - `'show'`: normal publisher furigana
       - `'dim'`: subtly dimmed `rt` (e.g., low opacity) so you can resist glancing at it unless needed
       - `'hide'`: hides `rt` cleanly (using CSS that does not break line layout or shift CFI position unexpectedly)

4. **Layer 4 Quick Reading-Mode Controls in Reader HUD (`src/components/reader/`, `src/store/`)**
   - Add a clean, minimal Reading Options popover/bar trigger inside `ReaderHud` (which Slice 04 will later expand into the full `SettingsSheet`) allowing the user to switch live:
     - **Reading Flow:** Paginated / Continuous Scroll
     - **Writing Mode (this book):** Auto (shows detected mode) / Horizontal (LTR) / Vertical (`vertical-rl`) / RTL
     - **Native Furigana:** Show / Dim / Hide
   - Ensure opening/closing the popover never resizes or re-paginates the underlying page unexpectedly, and Android Back / `Escape` closes the popover before exiting the reader.

---

### 3. Explicit Out-of-Scope Guardrails (Do NOT Implement Yet)
- Do NOT build the full Reader Settings Sheet, Custom Theme hex color editor, typography sliders (font size, line height, margins, alignment, hyphenation), Custom Local Font Loader, or per-format typography presets (Slice 04).
- Do NOT implement the Full-Screen Image Lightbox or lossless gallery export (Slice 05).
- Do NOT implement synthetic/on-demand Kuromoji kanji hints or inject any `<ruby>` tags into book HTML (Slice 11 — strictly obey Invariant #6!).
- Do NOT touch comic engines, annotations, FTS5 search, or Jellyfin (Slices 06–13).
- Zero internal terms ("Slice 03", "Phase 2", etc.) anywhere in user-facing UI.

---

### 4. Technical Pitfalls & Invariants to Guard Against
- **No `foliate-js` Race Conditions:** Remember the Slice 02 CI fix for null `el` dereferences during style/layout/teardown—guard every async step, resize, and flow-switch against unmount/teardown races so Playwright's strict zero-`pageerror` check passes 100% deterministically on slow CI runners too.
- **No Overwriting Saved CFI During Mode Switches:** Switching between Paginated and Continuous Scroll (or toggling `vertical-rl`) triggers internal layout/relocate events—anchor to the user's current CFI before switching and suppress spurious 0% relocate writes during the transition.
- **Continuous Scroll Boundary Stability:** Scrolling smoothly backward (upward) across a chapter boundary must compensate `scrollTop` when prepending the previous chapter so the viewport does not jump wildly to the top of the previous chapter.
- **Single-Statement SQLite Rule & Strict 4-Layer Boundaries:** No raw SQL or Capacitor imports in UI/stores; every `db.execute()` contains strictly one SQL statement.
- **Keep `allow-scripts` Stripped:** Never re-enable `allow-scripts` in book iframes.

---

### 5. Required Test Coverage
1. **Synthetic Fixtures (`tests/fixtures/synthetic-epub.ts`):**
   - Extend the programmatic EPUB3 generator with options for:
     - Japanese `vertical-rl` EPUB3 (`language: 'ja'`, `page-progression-direction="rtl"`, CSS `writing-mode: vertical-rl`, Japanese chapters containing publisher `<ruby>転生<rt>てんせい</rt></ruby>` tags).
     - Horizontal EPUB3 with `<ruby>` tags and multi-chapter content tall enough to verify scrolling across chapter boundaries.
2. **Vitest Unit & Integration Tests (`tests/unit/`):**
   - `tap-zones.test.ts`: horizontal LTR, RTL / `vertical-rl` inverted mapping, and continuous-scroll tap behavior.
   - Pure writing-mode resolution tests (`auto` + metadata/CSS detection vs explicit manual override).
   - `style-injector.test.ts`: generated CSS for `vertical-rl`, horizontal/vertical `<ruby>` positioning, and `show` / `dim` / `hide` furigana rules.
   - `library-service.test.ts` & `settings-service.test.ts`: persisting `books.writing_mode` override and reading-flow / furigana settings cleanly.
3. **Playwright Web E2E Tests (`tests/e2e/`):**
   - **Seamless Continuous Scroll:** Open multi-chapter EPUB, switch to Continuous Scroll, scroll continuously past the end of Chapter 1 straight into Chapter 2 (and back up into Chapter 1) with no dead stop, reload the page, and verify exact chapter/position resume.
   - **Japanese `vertical-rl`:** Import and open the synthetic Japanese `vertical-rl` EPUB → verify vertical writing mode is auto-detected (computed `writing-mode: vertical-rl` inside chapter iframe), left tap / `ArrowLeft` advances forward and right tap / `ArrowRight` goes backward, and manual override switches cleanly to horizontal LTR and back while persisting per book.
   - **Native `<ruby>` Control:** Verify `<ruby>`/`<rt>` renders in both horizontal and vertical EPUBs, and toggling Native Furigana (`Show` → `Dim` → `Hide`) updates computed styles on `<rt>` inside the chapter iframe immediately without page errors or losing position.

---

### 6. Workflow & Definition of Done (Mandatory)
1. **Plan Mode First:** Present a concrete implementation plan detailing how `SeamlessScrollController` stitches chapters with `foliate-js`, how `vertical-rl` detection/override & tap/swipe inversion work, files to create/modify, invariants affected, and test plan. **WAIT for my explicit approval before editing any files.**
2. **Immediate `devlog/` Recording:** Immediately after plan approval, save:
   - `devlog/phase-2/slice-03/prompt.md` (this prompt verbatim)
   - `devlog/phase-2/slice-03/plan.md` (the confirmed implementation plan)
3. **Living Documentation Updates:**
   - Update `docs/CODEBASE_MAP.md` (<= 300 lines), `docs/modules/epub-engine.md` (document seamless scroll stitching, `vertical-rl` detection/inversion, and `<ruby>` CSS), `docs/DECISIONS.md` (if any non-obvious `foliate-js` scroll/vertical decisions are made), and `README.md`.
4. **Verification:**
   - Run `./kanso test` (typecheck, lint, Vitest, Playwright — all green, zero skipped/weakened tests; repeat any timing-sensitive scroll E2E test to verify zero CI flakiness).
   - Run `pnpm build`.
   - Run `./kanso apk` if any `android/` or Capacitor files were modified.
5. **Handoff & Git Protocol:**
   - Write `devlog/phase-2/slice-03/done.md` and mirror **"What Was Built & How to Run / Verify"** in chat.
   - Create **ONE** clean SSH-signed Conventional Commit on `main` (`feat(slice-03): ...`, no `Signed-off-by:` or `Co-Authored-By:` trailers) and push via SSH to `origin main`.
