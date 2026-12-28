You are implementing **Phase 5, Slice 11 (On-Demand Contextual Kanji Hints)** for **Kanso**, delivering strictly on-demand, context-aware Hiragana reading hints for Japanese kanji without ever becoming an automatic furigana crutch.

### 1. Mandatory Pre-Read (Do This First)
Read these files completely before designing your plan:
- `AGENTS.md` (especially **Invariant #6: On-Demand Kanji Hints Only**, strict 4-layer boundaries, zero internal UI leakage, offline tests, Git/SSH signing & `gh` CI verification rules)
- `VISION.md` (§3 UX Philosophy: Zero Crutches for Language Learning; Pillar 4: On-Demand Contextual Kanji Hints & Text Selection Action Bar)
- `ARCHITECTURE.md` (4-layer rules, §4D On-Demand Contextual Kanji Hint Pipeline, Phase 5 Slice 11 scope)
- `SPEC.md` (§1 locked Japanese NLP stack, Slice 11 acceptance criteria)
- `docs/CODEBASE_MAP.md`, `docs/DECISIONS.md`, and `docs/modules/epub-engine.md`

Do NOT read past `devlog/` slices.

---

### 2. Exact Scope for Slice 11 (Deliverables)
Implement strictly Slice 11:

1. **Layer 1 Pure Japanese Text & Token Matching Logic (`src/core/japanese-text.ts`)**
   - Implement deterministic, zero-DOM/zero-React pure TypeScript utilities in `src/core/japanese-text.ts`:
     - `katakanaToHiragana(text: string): string` (accurate Unicode shift `U+30A1..U+30F6` → `U+3041..U+3096`, preserving prolonged sound marks `ー` and punctuation cleanly).
     - `containsKanji(text: string): boolean` and `isKanjiChar(ch: string): boolean` (CJK Unified Ideographs + Extension A + iteration mark `々`).
     - `extractEnclosingSentence(paragraphText: string, targetStart: number, targetEnd: number): { sentence: string; offsetInSentence: number; endInSentence: number }` splitting cleanly on Japanese sentence delimiters (`。`, `！`, `？`, `\n`, and balanced quotation bounds `「」`/`『』` when appropriate) with a safe max-length window (~200 chars) so Kuromoji always gets tight, accurate disambiguation context.
     - `resolveHintFromTokens(tokens, offsetInSentence, endInSentence)` matching the exact token(s) spanning the selected/tapped word (handling multi-token selections cleanly too!), returning `{ surface, readingHiragana, baseForm, pos, startInSentence, endInSentence }`:
       - Extracts `baseForm` (dictionary/lemma form, e.g., `食べられなかった` → `食べる`) right now so Slice 12's offline JMdict lookup can reuse `JapaneseService` directly without rewriting the worker!
       - Handles okurigana/kana-only tokens gracefully (e.g., if a token has no kanji, returns no redundant hint; if a word mixes kanji + okurigana like `食べる`, cleanly exposes the contextual Hiragana reading `たべる`).

2. **Layer 2 Japanese Morphological Analyzer Web Worker (`src/workers/kuromoji.worker.ts`)**
   - Evaluate and install an authentic, pure-ESM Kuromoji / IPAdic tokenizer package (e.g., `kuromoji-es` or verified ESM Kuromoji port; inspect the package before installing—just like `foliate-js` in Slice 02!).
   - **100% Offline, Lazy-Loaded, Zero COOP/COEP:**
     - Bundle the compressed IPAdic `.dat.gz` dictionary assets cleanly into Vite's offline bundle (or static local assets) so Kanji Hints work **100% offline** in Vite dev server, production `dist/`, and the Android 17 APK with **zero external CDN fetches** and **zero COOP/COEP headers**.
     - Decompress `.dat.gz` cleanly using native `DecompressionStream('gzip')` or our already-installed `fflate` inside the worker.
     - **Lazy Initialization:** NEVER spin up `kuromoji.worker.ts` or load IPAdic at app startup or while reading English books. Load the worker and dictionary **only** when the user first invokes a Kanji Hint (or turns on Kanji Hint Tap mode), and cache the initialized tokenizer inside the worker for sub-10ms subsequent lookups.
   - Implement a strictly typed worker message contract (`src/workers/kuromoji-messages.ts` or inside `src/workers/`):
     - `tokenize({ id, sentence })` → returns `KuromojiToken[]` (`surface`, `reading`, `basicForm`, `pos`, `wordPosition`).
     - Clean timeout/error handling and `dispose()` cleanup.
   - Update `eslint.config.js` + `tests/unit/eslint-boundaries.test.ts` so ONLY `src/workers/` may import the Kuromoji package directly.

3. **Layer 3 Japanese Service (`src/services/japanese-service.ts`) & EPUB Chapter Extraction (`src/engines/epub/`)**
   - **`src/services/japanese-service.ts`:**
     - Coordinates `kuromoji.worker.ts` (injectable/mockable worker client for fast Vitest unit tests, plus real worker verification).
     - Exposes `getKanjiHint({ sentence, offsetInSentence, endInSentence })` returning `{ surface, readingHiragana, baseForm, pos } | null`.
     - Exposes `analyzeSelection({ sentence, offsetInSentence, endInSentence })` returning `{ surface, readingHiragana, baseForm, tokens }` (clean contract ready for Slice 12's JMdict de-conjugation!).
   - **EPUB Chapter Context & Tap-to-Hint Resolution (`src/engines/epub/`):**
     - **Selection Context:** Extend `text-selection.ts` / `FoliateWrapper` so `onSelectionChange` can provide the enclosing plain-text sentence and exact offset of the selected range—**strictly stripping `<rt>` / `<rp>` furigana nodes** (reusing/matching Slice 09's `ChapterTextBuilder` rules so publisher `<ruby>行<rt>い</rt></ruby>く` never corrupts the sentence sent to Kuromoji!).
     - **Single-Word Tap Target (for Kanji Hint Tap mode):** Add an opt-in mode on `FoliateWrapper` / `section-gestures.ts`:
       - Strictly **OFF by default** (zero behavior change during normal reading!).
       - When **Kanji Hint Tap mode** is toggled ON:
         - Tapping on a text node inside a chapter iframe resolves the exact tapped character offset (`caretPositionFromPoint` / `caretRangeFromPoint`), checks whether the tapped node is inside an existing `<ruby>` element (if already rubied by the publisher, do NOT inject a duplicate hint!), extracts the enclosing `<rt>`-free sentence + tapped character offset, resolves the exact token span's DOM `Range` + viewport-translated bounding `DOMRect`, and emits an `onKanjiTap` event without turning the page or toggling the HUD!
         - Tapping outside text / on left-right page-turn margins when no hint is active (or swiping / arrow keys) still lets the user turn pages comfortably—and tapping anywhere while a hint is visible clears the hint immediately.
     - Works cleanly across **Paginated (LTR & Japanese `vertical-rl`)** AND **Seamless Continuous Scroll** modes, while keeping chapter iframes strictly free of `allow-scripts`!

4. **Layer 4 Ephemeral Hint Popover, `SelectionMenu` & Quick Toggle (`src/components/reader/`, `src/store/`)**
   - **Strict Invariant #6 Enforcement:**
     - Default state renders **ZERO** synthetic furigana anywhere in any book.
     - Never permanently mutate book DOM or inject `<ruby>` elements into chapter HTML.
   - **Selection Menu `"Hint"` Action (`SelectionMenu.tsx`):**
     - Add a **"Hint"** action button to `SelectionMenu.tsx` (shown cleanly when the selected text contains kanji) alongside existing Highlight / First Mention / Search / Copy actions.
     - Tapping **"Hint"** runs `JapaneseService.getKanjiHint()` and shows the ephemeral floating ruby hint popover anchored cleanly to the targeted word (positioned **above** the word in horizontal mode and **to the right / beside** the word in `vertical-rl` mode, clamped cleanly inside viewport & Android 17 safe areas via `menu-placement.ts`!).
   - **Quick-Toggle `"Kanji Hint Tap"` Mode (`ReaderHud.tsx` / `reader-store.ts`):**
     - Add a clean, accessible toggle button in `ReaderHud` (for EPUBs—visible and easy to reach while reading Japanese books; strictly **OFF by default** on every book open / or clearly indicated with a compact, unobtrusive active pill/chip when ON so you can turn it off with one tap and never accidentally rely on it).
     - While active, tapping any un-rubied kanji word opens the ephemeral floating Hiragana ruby popover directly above/beside ONLY that single word (showing a subtle loading state if IPAdic is warming up on the very first tap).
   - **Instant Dismissal Lifecycle:**
     - The floating ruby hint popover is registered as a floating panel in `ui-store.ts` (`isFloating()`), so it **clears immediately** on:
       - Tapping anywhere outside the hint
       - Turning the page / scrolling / jumping chapters
       - Pressing `Escape` or Android Back
       - Switching books or closing the reader
     - Keep the popover UI clean and ready for Slice 12 to add a `"Look up in Dictionary"` link later—do **NOT** render any disabled/placeholder Dictionary or Translate buttons yet!

---

### 3. Explicit Out-of-Scope Guardrails (Do NOT Implement Yet)
- Do NOT implement offline SQLite dictionary packs (`JMdict` / `KANJIDIC2`), `DictionaryService`, `DictSheet`, `scripts/build-dict-db.ts`, Saved Vocab / Anki `.tsv` export, or Android `ACTION_PROCESS_TEXT` / DeepL / LibreTranslate translation yet (Slice 12).
- Do NOT implement Jellyfin client (Slice 13) or volume keys / brightness swipe / image dimming / JSON backup (Slice 14).
- Do NOT alter the locked SQLite DDL in `SPEC.md §3`.
- Do NOT inject permanent synthetic `<ruby>` tags across chapters or enable hints by default (Invariant #6).
- Zero internal terminology ("Slice 11", "Phase 5", etc.) anywhere in user-facing UI.

---

### 4. Technical Pitfalls & Invariants to Guard Against
- **Contextual Disambiguation Proof:** Make sure the **entire enclosing sentence** (not just the isolated character!) is sent to Kuromoji, and verify with a real contextual disambiguation test—e.g.:
  - `学校へ行く。` → `行` / `行く` reads `い` / `いく`
  - `式を行う。` → `行` / `行う` reads `おこな` / `おこなう`
  - `日本語を勉強する。` → `日本語` reads `にほんご`, `勉強` reads `べんきょう`
- **Publisher `<ruby>` Protection:**
  - When a chapter contains `<ruby>転生<rt>てんせい</rt></ruby>して行く`, stripping `<rt>`/`<rp>` before sending to Kuromoji prevents corrupted tokens, AND tapping a word already inside `<ruby>` does not spawn a redundant synthetic hint over publisher furigana.
- **Vertical-RL & Scrolled Coordinate Mapping:** Verify `DOMRect` translation out of `foliate-js` iframes places the floating ruby hint accurately adjacent to the tapped/selected word in **both** horizontal paginated/scrolled books AND Japanese `vertical-rl` books (never floating off-screen or behind the Pixel 10 Pro camera cutout).
- **Zero Impact on Existing Reading & Startup:**
  - Startup time and memory on non-Japanese books must remain unaffected (lazy worker boot).
  - Turning off Kanji Hint Tap mode restores 100% normal tap-to-turn-page behavior immediately.
- **No Unhandled Network Calls / CI Speed:** All dictionary assets load from local bundled URLs (Playwright's strict outside-request blocker and zero-console-warning check must pass on both dev server and production bundle!). Keep an eye on CI shard durations (`ci.yml` 12-minute Playwright limit per shard).

---

### 5. Required Test Coverage
1. **Synthetic Japanese EPUB3 Fixture (`tests/fixtures/synthetic-epub.ts`):**
   - Extend/add a synthetic Japanese EPUB3 fixture (supporting both horizontal and `vertical-rl`) containing:
     - Context-dependent kanji sentences: `学校へ行く。` and `式を行う。`, plus standard compounds (`日本語を勉強する。`, `食べられなかった。`).
     - A word already wrapped in publisher `<ruby>転生<rt>てんせい</rt></ruby>` alongside un-rubied kanji in the same sentence.
2. **Vitest Unit & Integration Tests (`tests/unit/`):**
   - `japanese-text.test.ts`: Katakana → Hiragana conversion, kanji detection (including `々`), sentence extraction across Japanese punctuation and quotes, token span matching, okurigana handling.
   - `kuromoji-worker.test.ts` / `japanese-service.test.ts`: real Kuromoji + IPAdic contextual tokenization in Node verifying `学校へ行く` (`い`/`いく`) vs `式を行う` (`おこな`/`おこなう`), `食べられなかった` (`baseForm: '食べる'`), caching/reuse, and error recovery on mocked worker failure.
   - `eslint-boundaries.test.ts`: verifies Kuromoji package may only be imported inside `src/workers/`.
3. **Playwright Web E2E Tests (`tests/e2e/kanji-hints.spec.ts` — dev server AND production bundle):**
   - **Zero Crutches Default:** Open the Japanese EPUB (both horizontal and `vertical-rl`) → verify **zero** synthetic furigana or hint overlays exist in the DOM and Kanji Hint Tap mode is OFF by default.
   - **Selection Menu Hint:** Select a kanji word inside the chapter → tap **"Hint"** in `SelectionMenu` → verify contextual Hiragana reading appears anchored next to the word (and verify `学校へ行く` vs `式を行う` produce different contextual readings!) → tap outside / turn page → verify hint disappears immediately.
   - **Kanji Hint Tap Mode:** Toggle **Kanji Hint Tap** ON → tap an un-rubied kanji word in both horizontal and `vertical-rl` modes (and in Continuous Scroll!) → verify ephemeral Hiragana hint renders cleanly above (horizontal) / beside (`vertical-rl`) that single word only → tap an already-`<ruby>` word → verify no duplicate hint spawns → turn page / press `Escape` → verify hint clears immediately → toggle mode OFF → verify normal tap-to-turn-page works cleanly.
   - Zero console warnings/errors, zero outside network requests, zero `allow-scripts` in chapter iframes.

---

### 6. Workflow & Definition of Done (Mandatory)
1. **Plan Mode First:** Present a concrete implementation plan detailing the chosen Kuromoji ESM package & offline IPAdic bundling strategy, sentence extraction (`<rt>`-free) & `caretPositionFromPoint` / `DOMRect` positioning across horizontal + `vertical-rl` + scrolled modes, `SelectionMenu` & `ReaderHud` UX, files to create/modify, and tests. **WAIT for my explicit approval before editing any files.**
2. **Immediate `devlog/` Recording:** Immediately after plan approval, save:
   - `devlog/phase-5/slice-11/prompt.md` (this prompt verbatim)
   - `devlog/phase-5/slice-11/plan.md` (the confirmed implementation plan)
3. **Living Documentation Updates:**
   - Update `docs/CODEBASE_MAP.md` (<= 300 lines).
   - Create `docs/modules/japanese-nlp.md` documenting `kuromoji.worker.ts`, offline IPAdic bundling/lazy-loading, sentence extraction & `<rt>` stripping, contextual disambiguation, and Kanji Hint Tap lifecycle.
   - Update `docs/DECISIONS.md` (document Kuromoji package/bundling choices), `SPEC.md §1` (exact pinned Kuromoji package/version), `ARCHITECTURE.md` file tree, and `README.md`.
4. **Verification:**
   - Run `./kanso test` (typecheck, lint, Vitest, Playwright on dev + prod bundle — all passing, zero skipped/weakened tests).
   - Run `pnpm build` (verify IPAdic assets are cleanly bundled into `dist/` with zero external URLs).
   - Run `./kanso apk` if any `android/` files changed (or optionally to verify IPAdic bundles cleanly inside the Android APK).
5. **Handoff, Git & CI Verification via `gh` (Mandatory):**
   - Write `devlog/phase-5/slice-11/done.md` and mirror **"What Was Built & How to Run / Verify"** in chat.
   - Create **ONE** clean SSH-signed Conventional Commit on `main` (`feat(slice-11): ...`, no `Signed-off-by:` or `Co-Authored-By:` trailers) and push via SSH to `origin main`.
   - **CI Verification via `gh`:** After pushing, find and watch the GitHub Actions run for the pushed commit (`gh run list --commit "$(git rev-parse HEAD)" --limit 1`, then `gh run watch <run-id> --exit-status`). Confirm all jobs and JUnit check runs pass before reporting completion. If any job fails, inspect it with `gh run view <run-id> --log-failed`, fix the root cause cleanly without weakening tests, update `done.md`, commit (`fix(slice-11): ...`), push, and re-watch until green. Never run `gh auth token` or print credentials.
