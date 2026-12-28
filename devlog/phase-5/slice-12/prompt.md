You are implementing **Phase 5, Slice 12 (Offline SQLite Dictionary, Saved Vocab / Anki Export & Two-Tier Translation)** for **Kanso**, completing Phase 5 with instant offline dictionary lookups, vocabulary saving + Anki export, Two-Tier Android/in-app translation, and a verified Android 17 APK build.

### 1. Mandatory Pre-Read (Do This First)
Read these files completely before designing your plan:
- `AGENTS.md` (4-layer boundaries, single-statement SQLite rule, Schema Lock, Web + Android graceful degradation, zero internal UI leakage, offline tests, Git/SSH signing & `gh` CI verification rules)
- `VISION.md` (Pillar 4: Text Selection Action Bar, Instant Offline SQLite Dictionary, Two-Tier Passage Translation, One-Tap Vocabulary & Anki Export)
- `ARCHITECTURE.md` (4-layer rules, directory structure including `scripts/build-dict-db.ts`, Phase 5 Slice 12 scope)
- `SPEC.md` (§3 `saved_vocab` table & Offline Dictionary SQLite Schema `dict_<pack_id>.db`, §4 `NativeHooksAdapter.invokeNativeTranslate`, §5 `KansoNativePlugin.invokeProcessText`, §7B DeepL API Free & LibreTranslate contracts, Slice 12 acceptance criteria)
- `docs/CODEBASE_MAP.md`, `docs/DECISIONS.md`, `docs/modules/japanese-nlp.md`, `docs/modules/database.md`, and `docs/modules/android-native.md`

Do NOT read past `devlog/` slices.

---

### 2. Exact Scope for Slice 12 (Deliverables)
Implement strictly Slice 12:

1. **Layer 1 Pure Dictionary, Vocab/Anki & Translation Logic (`src/core/`)**
   - **`src/core/anki-export.ts`:**
     - Pure Anki-ready `.tsv` formatter (`exportVocabToAnkiTsv(items)`) and RFC-4180 `.csv` formatter (`exportVocabToCsv(items)`): columns `Word`, `Reading`, `Meaning`, `Context Sentence`, `Book` (cleanly escaping tabs/newlines/quotes so Anki imports every card cleanly without broken fields).
   - **Pure dictionary & translation helpers (`src/core/`):**
     - Candidate lookup-term builder (`buildLookupCandidates({ surface, baseForm, readingHiragana })`): generates prioritized, deduplicated lookup keys (e.g., exact surface, Kuromoji de-conjugated `baseForm`, Hiragana reading, lowercased/trimmed Latin word, and unique kanji characters extracted via `japanese-text.ts`) so `食べられなかった` cleanly resolves to `食べる` AND also looks up `食` in `kanji_entries`.
     - Zod schemas for installed dictionary pack metadata (`dictPacks` in `app_settings`) and Tier-2 translation settings (`translation`: `{ preferredTier: 'native-first' | 'in-app', provider: 'none' | 'deepl-free' | 'libretranslate', targetLanguage: string, deeplApiKey: string, libreTranslateUrl: string, libreTranslateApiKey: string }`).
     - Pure URL/request builders & response validators (Zod) for DeepL API Free (`POST https://api-free.deepl.com/v2/translate`) and LibreTranslate (`POST <userBaseUrl>/translate`) matching `SPEC.md §7B`.

2. **Layer 2 Read-Only Dictionary SQLite Adapter & Native Android `ACTION_PROCESS_TEXT` (`src/adapters/`, `KansoNativePlugin.kt`)**
   - **Standalone Dictionary SQLite Reader (`src/adapters/database/`):**
     - Add a clean Layer 2 interface (e.g., `DictionaryDbAdapter` or `openReadOnlyDatabase(path)` on the adapter registry — update `SPEC.md §4`!) capable of opening separate, read-only, standard unencrypted SQLite `.db` files (`dict_<pack_id>.db`) on BOTH platforms:
       - **Web (`sqlite.worker.ts`):** Opens stored dictionary `.db` files from app storage (`dicts/<id>.db`) cleanly in SQLite WASM (validating `SQLite format 3\0` header and required tables).
       - **Android (`@capgo/capacitor-fast-sql`):** Opens sideloaded/downloaded plain unencrypted SQLite `.db` files cleanly (note: dictionary tables use standard B-tree indexes, NOT FTS5, so standard unencrypted SQLite opens sideloaded `.db` files directly without needing SQLCipher encryption! Verify this empirically on Android/adapter!).
     - Strictly follows single-statement queries and closes handles cleanly before pack deletion/replacement.
   - **Kotlin `KansoNativePlugin.kt` — `invokeProcessText({ text })` (`SPEC.md §5`):**
     - Implement `invokeProcessText` firing `Intent(Intent.ACTION_PROCESS_TEXT)` with `type = "text/plain"`, `putExtra(Intent.EXTRA_PROCESS_TEXT, text)`, `putExtra(Intent.EXTRA_PROCESS_TEXT_READONLY, true)` via `Intent.createChooser(...)`.
     - Check whether at least one activity handles `ACTION_PROCESS_TEXT` first (`packageManager.queryIntentActivities(...)`); if none exist, return `{ available: false }` cleanly instead of crashing, so `NativeHooksAdapter.invokeNativeTranslate(text)` returns `false` and Kanso gracefully falls back to the Tier-2 in-app translation sheet!
     - Ensure `AndroidManifest.xml` includes `<queries><intent><action android:name="android.intent.action.PROCESS_TEXT" /><data android:mimeType="text/plain" /></intent></queries>` (critical on Android 11–17 package visibility rules—without `<queries>`, `queryIntentActivities` returns empty!).
     - Verify R8 keep rules in `proguard-rules.pro` retain `invokeProcessText` via a release build check!
   - **Native HTTP / CORS Consideration for Tier-2 Translation on Android:**
     - Check whether `fetch()` to `https://api-free.deepl.com/v2/translate` is blocked by browser CORS on Android WebView or desktop browsers! (DeepL's API notably does NOT send permissive browser CORS headers!) Handle this transparently in Layer 2 (e.g., via Capacitor's built-in `CapacitorHttp` on Android and clear, honest CORS/proxy error handling on desktop Web—documenting the exact behavior cleanly in `docs/DECISIONS.md` and `docs/modules/japanese-nlp.md`!).

3. **Layer 3 Dictionary, Vocab & Translation Services (`src/services/`)**
   - **`src/services/dictionary-service.ts`:**
     - **Pack Manager:**
       - `listPacks()`, `importPackFile({ name, bytes })` (validates SQLite magic bytes + `dict_meta`/`entries` tables, copies to `dicts/<packId>.db` via `FileSystemAdapter`, registers in `app_settings`), `deletePack(packId)` (closes handle, deletes file & metadata), `togglePack(packId, enabled)`, `importPackFromUrl(url)` (user-triggered download with progress & validation—never auto-fetched on boot!).
       - Optional convenience: "Import Pack from File" picker accepting `.db` / `.sqlite` files (and readable from Android `/Dictionaries` via existing Explorer/picker!).
     - **Fast Sub-20ms Offline Lookup (`lookupWord({ text, sentence?, offsetInSentence?, endInSentence?, languageHint? })`):**
       - For Japanese text, runs `JapaneseService.analyzeSelection()` (Kuromoji) to de-conjugate inflected forms (e.g., `食べられなかった` → `食べる`) and retrieve contextual reading.
       - Queries enabled SQLite dictionary packs (`entries` on `headword` / `reading` ordered by `frequency_rank ASC`, plus `kanji_entries` breakdown for individual kanji characters) in `< 20ms`, returning structured `{ query, deconjugatedFrom?, entries[], kanji[] }`.
       - Gracefully handles zero installed packs with a clean "No dictionary pack installed" state + direct link to Settings → Dictionaries.
   - **`src/services/vocab-service.ts` (or inside `dictionary-service.ts`):**
     - Full CRUD over the locked `saved_vocab` table in `SPEC.md §3` (strictly single-statement `db.execute()`, zero DDL changes!):
       - `listSavedVocab()`, `saveWord({ word, reading, baseForm, meaning, contextSentence, bookId?, bookTitle? })` (avoids accidental duplicate entries for the same `(word, bookId, contextSentence)`), `deleteSavedVocab(id)`, `restoreSavedVocab(item)` (undo support!).
       - `exportVocab('tsv' | 'csv')`: uses Layer 1 `anki-export.ts` and saves via browser download on Web / `Documents/Kanso/` on Android (reusing Slice 08's document export path!).
   - **`src/services/translation-service.ts`:**
     - Implements Two-Tier translation (`translatePassage(text, options)`):
       - **Tier 1 (Android Native):** When on Android and `preferredTier === 'native-first'`, calls `NativeHooksAdapter.invokeNativeTranslate(text)`. If it returns `true`, done (Pixel's native Google Translate / DeepL sheet handles it, even offline!). If it returns `false` (unavailable or on desktop Web), seamlessly falls back to Tier 2.
       - **Tier 2 (In-App Sheet):** Calls configured DeepL API Free or LibreTranslate endpoint (injectable fetcher for 100% offline mocked unit/E2E tests!), returns `{ translatedText, detectedSourceLang?, provider }`, or returns a clean actionable `"unconfigured"` / error state guiding the user to Settings → Translation.
     - NEVER log or expose the user's DeepL / LibreTranslate API key in console logs, toasts, or error messages.

4. **Offline Dictionary Pack Compiler Script (`scripts/build-dict-db.ts`)**
   - Build a clean, standalone Node 24 TypeScript script (`scripts/build-dict-db.ts`, runnable via `pnpm dict:build ...`) using Node 24's built-in `node:sqlite` (zero native C++ build dependencies!) that compiles:
     - **JMdict XML** (`JMdict_e`) + optional **KANJIDIC2 XML** (`kanjidic2.xml`) → `dict_jmdict-en.db` matching `SPEC.md §3` schema (`dict_meta`, `entries`, `idx_entries_headword`, `idx_entries_reading`, `kanji_entries`).
     - **Simple bilingual TSV / JSONL** (for optional English / German Wiktionary/FreeDict packs) → `dict_<pack_id>.db` matching the exact same schema.
   - Document exact usage in `README.md` and `docs/modules/japanese-nlp.md` so the user can compile a full ~20–25 MB offline Japanese JMdict+KANJIDIC2 pack on CachyOS in seconds and sideload it into Kanso!

5. **Layer 4 Dictionary Sheet, Translation Sheet, Vocab Bank & Settings UI (`src/components/`, `src/pages/`, `src/store/`)**
   - **Complete `SelectionMenu.tsx`:** Now offers the complete Vision action bar cleanly:
     - **Hint** (when kanji selected) | **Dictionary** | **Translate** | **Highlight (5 colors + Note)** | **First Mention** | **Search** | **Copy**
     - Also add a compact **"Dictionary"** button inside Slice 11's Kanji Hint popover so after peeking a kanji reading you can open its full definition in one tap!
   - **`src/components/panels/DictSheet.tsx`:**
     - Clean bottom sheet / drawer showing:
       - Looked-up term, de-conjugation badge when applicable (e.g., `食べられなかった → 食べる`), reading, part of speech, numbered glosses, and expandable/tabbed **Kanji Breakdown** (meanings, on'yomi, kun'yomi, strokes, JLPT, grade).
       - Prominent **"Save Word"** toggle button logging word, reading, base form, top meaning, and the **exact context sentence from the book** into `saved_vocab` (with instant feedback).
       - Quick inline search input to look up another word without leaving the sheet, plus a quick link to view **Saved Vocabulary**.
   - **`src/components/panels/TranslateSheet.tsx`** (or clean Translate view):
     - Shows source passage, translated text, detected source language, provider label, **Copy Translation** button, and a clean setup link to Settings if no Tier-2 provider is configured.
   - **`src/components/panels/VocabPanel.tsx`:**
     - Accessible from `LibraryPage` / `SettingsPage` (and from `DictSheet`): lists saved words with reading, definition, context sentence, and source book title; includes search filter, delete with undo, and one-tap **Export Anki (.tsv)** & **Export (.csv)** buttons.
   - **`SettingsPage.tsx` Extensions:**
     - **Dictionaries section:** Lists installed packs (name, language, entry count, size), enable/disable toggle, delete button, **"Import Pack (.db)"** button (local file picker), and optional **"Download Pack by URL"** field.
     - **Translation section:** Preferred method on Android (System Translate Sheet vs In-App), Tier-2 Provider (`Off` / `DeepL API Free` / `LibreTranslate`), Target Language selector, masked API key input, LibreTranslate URL input, and a **"Test Connection"** button.

---

### 3. Explicit Out-of-Scope Guardrails (Do NOT Implement Yet)
- Do NOT implement the Jellyfin REST client or Jellyfin navigation tab (Slice 13).
- Do NOT implement hardware volume-key interception, edge brightness gesture, dark-mode image dimming, tap-zone customization UI, reading stats dashboard, or full JSON library Backup/Restore (Slice 14).
- Do NOT bundle a 25 MB JMdict `.db` inside the Git repo or APK (packs are sideloaded/imported so the repo and APK stay lean!).
- Do NOT alter the locked SQLite DDL in `SPEC.md §3` (`saved_vocab` already exists!).
- Zero internal terminology ("Slice 12", "Phase 5", etc.) anywhere in user-facing UI.

---

### 4. Technical Pitfalls & Invariants to Guard Against
- **Android 11–17 `<queries>` for `ACTION_PROCESS_TEXT`:** Without the `<queries>` declaration in `AndroidManifest.xml`, Android 17 hides installed Google Translate / DeepL handlers from `PackageManager` and Tier-1 native translation silently fails! Include `<queries>` explicitly.
- **Unencrypted Read-Only Dictionary DBs on Android:** Remember `kanso.db` uses SQLCipher on Android for FTS5 (Decision 001), whereas user-compiled/sideloaded `dict_*.db` files are standard unencrypted SQLite files. Make sure your Android dictionary adapter opens `dict_*.db` cleanly in **unencrypted** mode without interfering with `kanso.db`'s SQLCipher connection!
- **Never Leak API Keys:** DeepL/LibreTranslate keys must never appear in logs, error toasts, or unmasked inputs, and all automated tests MUST mock HTTP fetchers (never hit live DeepL/LibreTranslate endpoints — Invariant #10!).
- **Sub-20ms Lookup Performance:** Use the indexed `idx_entries_headword` and `idx_entries_reading` columns (`WHERE headword = ? OR reading = ? ORDER BY frequency_rank ASC LIMIT 25`) — never full-table `LIKE '%...%'` scans on a 190,000-entry JMdict DB!
- **Strict 4-Layer Boundaries & Single-Statement SQLite Rule:** Zero direct Capacitor/SQLite/fetch calls inside React components or stores.

---

### 5. Required Test Coverage
1. **Programmatic Synthetic Fixtures (`tests/fixtures/`):**
   - Synthetic tiny JMdict XML + KANJIDIC2 XML fixtures + a programmatic synthetic SQLite `dict_jmdict-test.db` builder (matching `SPEC.md §3` schema with entries for `食べる`, `行く`, `行う`, `転生`, `勉強`, plus `kanji_entries` for `食`, `行`, `転`, `生`, and a small synthetic English `dict_en-test.db` pack). Zero copyrighted or large binary DBs committed!
2. **Vitest Unit & Integration Tests (`tests/unit/`):**
   - `anki-export.test.ts`: `.tsv` and `.csv` formatting, escaping tabs/newlines/quotes/commas, empty list handling.
   - `build-dict-db.test.ts`: runs the compiler functions from `scripts/build-dict-db.ts` on synthetic JMdict + KANJIDIC2 XML and TSV inputs → verifies generated `.db` strictly matches `SPEC.md §3` schema and queries return expected rows.
   - `dictionary-service.test.ts`: pack import validation (accepts valid `.db`, rejects corrupt/non-SQLite/wrong-schema files), enable/disable/delete lifecycle, **Kuromoji de-conjugation + SQLite lookup** (`食べられなかった` → `食べる`, verifying lookup latency `< 20ms` and `kanji_entries` breakdown), multi-pack priority (JP + EN).
   - `vocab-service.test.ts`: `saved_vocab` CRUD, duplicate prevention, undo restore, `ON DELETE SET NULL` when source book is deleted, TSV/CSV export.
   - `translation-service.test.ts`: Tier-1 Android native success, Tier-1 unavailable → Tier-2 automatic fallback, mocked DeepL API Free request/header/response parsing, mocked LibreTranslate request/response parsing, invalid key / HTTP error handling, and confirmation that API keys never appear in error messages.
   - `native-hooks.test.ts`: `invokeNativeTranslate` bridging `KansoNative.invokeProcessText` on Android (`available: true/false`) and returning `false` on Web.
3. **Playwright Web E2E Tests (`tests/e2e/dictionary-and-translate.spec.ts` — dev server AND production bundle):**
   - **Dictionary Pack Import & De-Conjugated Lookup:** Open Settings → Dictionaries → import the programmatically generated synthetic `dict_jmdict-test.db` → open the Japanese EPUB → select `食べられなかった` → tap **Dictionary** in `SelectionMenu` → verify `DictSheet` displays `食べる` with definition and `食` kanji breakdown cleanly! Also test opening Dictionary directly from Slice 11's Kanji Hint popover.
   - **Save Word & Anki TSV Export:** Click **Save Word** in `DictSheet` → reload page → open `VocabPanel` → verify saved word + reading + definition + exact context sentence + source book persisted → click **Export Anki (.tsv)** → capture download and verify valid tab-separated Anki content! Delete word with Undo.
   - **Two-Tier Translation (Mocked Offline Route):** Configure LibreTranslate (or DeepL) in Settings → Translation using Playwright `page.route` mocking a local test endpoint (zero external network traffic!) → select a passage in the EPUB → tap **Translate** in `SelectionMenu` → verify `TranslateSheet` displays the mocked translation cleanly without leaving the page. Also verify unconfigured state shows a helpful Settings link with zero errors.
   - Zero console warnings/errors and zero unmocked outside requests.

---

### 6. Workflow & Definition of Done (Mandatory)
1. **Plan Mode First:** Present a concrete implementation plan detailing how standalone unencrypted read-only dictionary `.db` files open on Web (SQLite WASM) and Android (`@capgo/capacitor-fast-sql` alongside SQLCipher `kanso.db`), `scripts/build-dict-db.ts`, `ACTION_PROCESS_TEXT` Kotlin + `<queries>` manifest setup, Android CORS handling for DeepL/LibreTranslate, UI panels, files to create/modify, and tests. **WAIT for my explicit approval before editing any files.**
2. **Immediate `devlog/` Recording:** Immediately after plan approval, save:
   - `devlog/phase-5/slice-12/prompt.md` (this prompt verbatim)
   - `devlog/phase-5/slice-12/plan.md` (the confirmed implementation plan)
3. **Living Documentation Updates:**
   - Update `docs/CODEBASE_MAP.md` (<= 300 lines).
   - Update `docs/modules/japanese-nlp.md` (dictionary SQLite architecture, `scripts/build-dict-db.ts` guide, de-conjugation flow, saved vocab/Anki export, Two-Tier translation & CORS notes).
   - Update `docs/modules/android-native.md` (`invokeProcessText`, `<queries>` manifest rule, unencrypted dictionary DB notes, R8 verification).
   - Update `docs/DECISIONS.md`, `SPEC.md` (any §4/§5/§3-settings additions), `ARCHITECTURE.md` file tree, and `README.md` (mark Phase 5 complete and document how to build/import a real JMdict+KANJIDIC2 pack!).
4. **Full End-of-Phase Verification (Mandatory):**
   - Run `./kanso test` (typecheck, lint, Vitest, Playwright on dev + prod bundle — all passing, zero skipped/weakened tests).
   - Run `pnpm build`.
   - **Mandatory Android Build + R8 Check:** Run `./kanso apk` (verify clean Kotlin compilation + `dist-apk/kanso-debug.apk`) AND verify a release R8 build retains `invokeProcessText` and all `KansoNativePlugin` methods. If your Pixel 10 Pro is connected via ADB, optionally verify opening a synthetic dictionary `.db` on Android and checking `ACTION_PROCESS_TEXT` resolution (cleaning up test files afterward).
5. **Handoff, Git & CI Verification via `gh` (Mandatory):**
   - Write `devlog/phase-5/slice-12/done.md` and mirror **"What Was Built & How to Run / Verify"** in chat.
   - Create **ONE** clean SSH-signed Conventional Commit on `main` (`feat(slice-12): ...`, no `Signed-off-by:` or `Co-Authored-By:` trailers) and push via SSH to `origin main`.
   - **CI Verification via `gh`:** After pushing, find and watch the GitHub Actions run for the pushed commit (`gh run list --commit "$(git rev-parse HEAD)" --limit 1`, then `gh run watch <run-id> --exit-status`). Confirm all jobs and JUnit check runs pass before reporting completion. If any job fails, inspect it with `gh run view <run-id> --log-failed`, fix the root cause cleanly without weakening tests, update `done.md`, commit (`fix(slice-12): ...`), push, and re-watch until green. Never run `gh auth token` or print credentials.
