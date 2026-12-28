You are implementing a focused follow-up to **Phase 5, Slice 12** (**One-Click In-App Dictionary Catalog, Automated Download & Compile, and Language Auto-Detection**) for **Kanso**.

### 1. Mandatory Pre-Read (Do This First)
Read these files completely before designing your plan:
- `AGENTS.md` (4-layer boundaries, single-statement SQLite rule, Schema Lock, Web + Android graceful degradation, zero internal UI leakage, offline tests, Git/SSH signing & `gh` CI verification rules)
- `VISION.md` (Pillar 4: Offline SQLite Dictionary & extensible language packs)
- `ARCHITECTURE.md` (4-layer rules, worker topology)
- `SPEC.md` (§3 Offline Dictionary SQLite Schema `dict_<pack_id>.db`, §4 `HttpAdapter` & `DictionaryDbAdapter`)
- `docs/CODEBASE_MAP.md`, `docs/DECISIONS.md`, `docs/modules/japanese-nlp.md`, `docs/modules/database.md`, and `docs/modules/comic-engine.md`

Do NOT read past `devlog/` slices.

---

### 2. Exact Scope (Deliverables)
Implement a Kindle-style **1-click offline dictionary installer** that downloads open-licensed upstream dictionary files and compiles them into Kanso's standard `dict_<pack_id>.db` SQLite format directly inside the app (zero custom server infrastructure):

1. **Layer 1 Pure Dictionary Catalog & Parsers (`src/core/`)**
   - **`src/core/dictionary-catalog.ts`:**
     - Define a clean, Zod-validated catalog of curated open-licensed dictionaries with language tag(s), display name, approximate download size, license/attribution text, and upstream source descriptor:
       - **English (`en`):** Open English WordNet 2026 (`https://en-word.net/static/english-wordnet-2026-json.zip` or XML/JSON release, CC-BY 4.0) — ~162,000 English words with definitions & part of speech.
       - **Japanese → English (`ja`):** Official EDRDG JMdict (`JMdict_e.gz`) + KANJIDIC2 (`kanjidic2.xml.gz`) (CC-BY-SA 4.0).
       - **Additional Languages via FreeDict:** Support curated top language pairs (e.g., German ↔ English `deu-eng` / `eng-deu`, French → English `fra-eng`, Spanish → English `spa-eng`) plus optional on-demand browsing/filtering of FreeDict's official `https://freedict.org/freedict-database.json` catalog (strictly user-triggered when the user opens "More languages", never fetched on app boot!).
     - Pure helper `findRecommendedPacksForLanguage(bookLanguage, installedPacks, catalog)` matching BCP-47 primary language tags (`en-US` → `en`, `ja-JP` → `ja`, `de-DE` → `de`) to suggest the right 1-click pack when none is installed for that book's language.
   - **Shared Pure Parsers (`src/core/`):**
     - Extract/share the existing JMdict + KANJIDIC2 XML parsing logic (currently in `scripts/build-dict-db.ts`) into Layer 1 pure modules so BOTH `scripts/build-dict-db.ts` and the in-app Web Worker use the exact same tested parser.
     - Add a pure **Open English WordNet** parser (JSON or LMF XML) producing normalized `{ headword, reading, pos, glosses, frequencyRank }` rows (including clean English lemmatization/inflection lookup support in `src/core/dictionary.ts` if helpful, e.g., simple plural/`-ed`/`-ing` fallback candidates when an exact English word misses!).
     - Add a pure **FreeDict** parser (TEI XML or `dictd` `.index` + `.dict.dz` format—whichever is cleanest, smallest, and most reliable across FreeDict releases!) producing the same normalized rows.

2. **Layer 2 In-App Dictionary Compiler Worker & Allowlisted Proxy (`src/workers/`, `src/adapters/`, `vite.config.ts`)**
   - **In-App SQLite Compiler Worker (`src/workers/dict-builder.worker.ts` or extended `sqlite.worker.ts`):**
     - Runs 100% off the main thread so the UI stays smooth while unpacking and compiling.
     - Unpacks downloaded source archives (`.gz` via `DecompressionStream`, `.zip` via `fflate`, and `.tar.xz`/`.tar.gz` via existing `libarchive.js` WASM if needed by FreeDict), runs the Layer 1 parser, builds an in-memory SQLite database matching `SPEC.md §3` (`dict_meta`, `entries`, `idx_entries_headword`, `idx_entries_reading`, `kanji_entries`), serializes it cleanly (`sqlite3_serialize`) into a `Uint8Array`, and reports progress phases (`downloading` → `unpacking` → `compiling` → `saving`) + supports cancellation!
     - Reuses Slice 12's existing `DictionaryDbAdapter.stage()` / `commit()` pipeline to save the compiled `.db` (on both Web OPFS and Android `files/dict_<id>.db`) cleanly with zero duplicate storage logic.
   - **Desktop Web CORS Handling (`vite.config.ts` & `src/adapters/http/`):**
     - Verify which upstream hosts send permissive CORS headers vs. block browser `fetch()`. For hosts that block browser CORS on desktop Web, add a tightly allowlisted proxy route in `vite.config.ts` (for `server` and `preview`, matching the existing DeepL relay pattern—strictly allowlisted to the catalog's upstream dictionary hosts, never an open proxy!). On Android, `HttpAdapter` downloads directly via native HTTP without CORS issues.
     - Verify `network_security_config.xml` / HTTPS URLs work cleanly on Android 17 (prefer HTTPS URLs everywhere; handle HTTP EDRDG mirror cleanly if EDRDG lacks valid HTTPS).

3. **Layer 3 Automated Install Service (`src/services/dictionary-service.ts`)**
   - Add `installCatalogPack(packId, { onProgress, signal })`:
     - Downloads upstream file(s) via `HttpAdapter` (with progress & cancel), compiles in the worker, imports atomically via the existing pack pipeline, records attribution/version/source in `dict_meta`, and cleans up all temporary buffers/workers on success, failure, or cancellation.
   - Add optional `fetchMoreCatalogPacks()` (user-triggered fetch of FreeDict JSON catalog, Zod-validated, cached in memory for the session).
   - Keep existing `importPackFile()` and `importPackFromUrl()` fully working for custom/sideloaded `.db` packs.

4. **Layer 4 Kindle-Like UX (`DictSheet.tsx` & `DictionarySettings.tsx`)**
   - **Auto-Language Suggestion inside `DictSheet.tsx`:**
     - When the user looks up a word in a book whose language (`book.language`, e.g., `en`, `ja`, `de`, `fr`, `es`) has no enabled dictionary pack installed (or returns no results because the matching language pack is missing), display a clean, non-intrusive card right inside `DictSheet`:
       - e.g., *"No English dictionary installed"* + a single **"Download English Dictionary (~9 MB)"** button.
       - Shows a clean inline progress bar (`Downloading…` → `Preparing dictionary…`) with a **Cancel** button.
       - Immediately re-runs the word lookup automatically as soon as installation finishes!
   - **Upgraded `Settings → Dictionaries` (`DictionarySettings.tsx`):**
     - **Installed Dictionaries** list (enable/disable, attribution, size, delete).
     - **Available Dictionaries** catalog with 1-click **Install** buttons for the curated packs (English, Japanese, German, etc.) + a **"Browse more languages"** toggle/search (FreeDict) showing download size and progress.
     - Keep **"Import (.db)"** and **"Download from URL"** cleanly accessible under an *"Import custom pack"* section so power users still have full control.
   - **Zero Internal Leakage:** No slice/phase names, no developer jargon, and clear attribution/license display.

---

### 3. Explicit Out-of-Scope Guardrails (Do NOT Implement Yet)
- Do NOT bundle any compiled `.db` dictionary inside the Git repo or APK.
- Do NOT auto-download any dictionary in the background without an explicit user tap (keep Kanso 100% offline by default!).
- Do NOT alter the locked `kanso.db` DDL or `dict_<pack_id>.db` schema in `SPEC.md §3`.
- Do NOT start Phase 6 features (Jellyfin, volume keys, brightness gesture, image dimming, stats, JSON backup/restore).

---

### 4. Technical Pitfalls & Invariants to Guard Against
- **Memory Safety on Android & Web:** Compiling a 160k–190k entry dictionary in SQLite WASM inside a worker must stay within safe memory bounds on Android WebView (stream/batch inserts in transactions, build indexes *after* inserting rows, and terminate the builder worker immediately on completion/cancel to free WASM heap!).
- **Single-Statement SQLite Rule & 4-Layer Boundaries:** Zero direct `fetch`/Capacitor/SQLite calls in React components or stores; ESLint boundary rules remain green.
- **Offline, Deterministic Tests (Invariant #10):** ALL Vitest and Playwright tests MUST use small synthetic fixtures and mocked HTTP responses (`page.route` / mocked `HttpAdapter`)—NEVER hit live `en-word.net`, `edrdg.org`, or `freedict.org` during automated test runs!

---

### 5. Required Test Coverage
1. **Vitest Unit & Integration Tests (`tests/unit/`):**
   - `dictionary-catalog.test.ts`: language tag matching (`en-US` → English, `ja-JP` → Japanese, `de` → German), already-installed suppression, FreeDict JSON Zod validation, English simple inflection candidate generation (e.g., `books` → `book`, `walked` → `walk`, `running` → `run`).
   - Pure parser tests for **Open English WordNet** (synthetic JSON/XML snippet), **FreeDict** (synthetic TEI/`dictd` snippet), and shared **JMdict + KANJIDIC2** parser (confirming `scripts/build-dict-db.ts` still passes all existing tests).
   - In-app compiler worker / `installCatalogPack` integration test: takes mocked compressed synthetic OEWN + JMdict payloads → runs the real compiler pipeline → produces a valid `SPEC.md §3` `.db` → queries an English word and a Japanese word cleanly; also tests cancellation and corrupt-download error handling with clean rollback.
2. **Playwright Web E2E Tests (`tests/e2e/dictionary-and-translate.spec.ts` — dev server AND production bundle):**
   - **Kindle-Style Auto-Detect & 1-Click Install in `DictSheet`:** Open an English synthetic EPUB with **zero** dictionaries installed → select a word → tap **Dictionary** → verify `DictSheet` detects English and shows the 1-click **"Download English Dictionary"** button → click it (served via `page.route` returning a tiny synthetic compressed OEWN fixture—100% offline!) → verify progress UI, automatic install, and that the English definition immediately appears in `DictSheet` without re-selecting!
   - **Settings Catalog 1-Click Install:** Open Settings → Dictionaries → click **Install** on a curated pack (mocked route) → reload page → verify the pack persists in Installed Dictionaries and works offline.
   - Verify zero console errors/warnings and zero unmocked external network requests.

---

### 6. Workflow & Definition of Done (Mandatory)
1. **Plan Mode First:** Empirically verify the exact upstream URLs, formats, compressed sizes, and CORS behavior for Open English WordNet 2026, EDRDG JMdict/KANJIDIC2, and FreeDict, and present a concrete implementation plan (including worker memory/speed strategy, files to create/modify, and tests). **WAIT for my explicit approval before editing any files.**
2. **Immediate `devlog/` Recording:** Immediately after plan approval, save under `devlog/phase-5/slice-12b/` (so Slice 12's original archive remains untouched):
   - `devlog/phase-5/slice-12b/prompt.md` (this prompt verbatim)
   - `devlog/phase-5/slice-12b/plan.md` (the confirmed implementation plan)
3. **Living Documentation Updates:**
   - Update `docs/CODEBASE_MAP.md` (<= 300 lines), `docs/modules/japanese-nlp.md`, `docs/DECISIONS.md`, `ARCHITECTURE.md` (if files added), `SPEC.md` (if adapter/proxy notes change), and `README.md` (highlighting 1-click in-app dictionary installation first, with `pnpm dict:build` as an optional power-user tool).
4. **Verification:**
   - Run `./kanso test` (typecheck, lint, Vitest, Playwright on dev + prod bundle — all passing, zero skipped/weakened tests).
   - Run `pnpm build`.
   - Run `./kanso apk` (since a new worker / Android download path is added; if your Pixel 10 Pro is connected via ADB, optionally verify 1-click English + Japanese dictionary install end-to-end on Android and measure install time & memory, cleaning up test data afterward).
5. **Handoff, Git & CI Verification via `gh` (Mandatory):**
   - Write `devlog/phase-5/slice-12b/done.md` and mirror **"What Was Built & How to Run / Verify"** in chat.
   - Create **ONE** clean SSH-signed Conventional Commit on `main` (`feat(slice-12): ...`, no `Signed-off-by:` or `Co-Authored-By:` trailers) and push via SSH to `origin main`.
   - **CI Verification via `gh`:** After pushing, find and watch the GitHub Actions run (`gh run list --commit "$(git rev-parse HEAD)" --limit 1`, then `gh run watch <run-id> --exit-status`) and confirm all jobs and JUnit check runs pass before reporting completion. If any job fails, inspect with `gh run view <run-id> --log-failed`, fix cleanly, update `done.md`, commit (`fix(slice-12): ...`), push, and re-watch until green. Never run `gh auth token` or print credentials.
