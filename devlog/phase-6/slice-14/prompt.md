You are implementing **Phase 6, Slice 14 (Native Android Polish, Stats & JSON Backup/Restore)** for **Kanso**, completing the final vertical slice of the roadmap and performing the full release-readiness pass across Web and Android 17 (Google Pixel 10 Pro).

### 1. Mandatory Pre-Read (Do This First)
Read these files completely before designing your plan:
- `AGENTS.md` (all 10 non-negotiable invariants, 4-layer boundaries, single-statement SQLite rule, Schema Lock, zero internal UI leakage, Definition of Done, Git/SSH signing & `gh` CI verification rules)
- `VISION.md` (§3 UX Philosophy, Pillar 6 JSON Backup/Restore, Pillar 7: Native Android & Ergonomic Polish)
- `ARCHITECTURE.md` (4-layer rules, directory structure, Phase 6 Slice 14 scope)
- `SPEC.md` (§2 Capacitor 9 / Android 17 & R8 contract, §3 `reading_sessions` & `app_settings` tables, §4 `NativeHooksAdapter` volume keys & brightness, §5 `KansoNativePlugin` items #5 & #6, Slice 14 acceptance criteria)
- `docs/CODEBASE_MAP.md`, `docs/DECISIONS.md`, `docs/modules/android-native.md`, `docs/modules/epub-engine.md`, and `docs/modules/comic-engine.md`

Do NOT read past `devlog/` slices.

---

### 2. Exact Scope for Slice 14 (Deliverables)
Implement strictly Slice 14:

1. **Layer 1 Pure Ergonomics, Stats & Backup Schema Logic (`src/core/`)**
   - **Extend `src/core/tap-zones.ts`:**
     - Support customizable tap-zone regions covering `left`, `center`, `right`, `top`, and `bottom` (configurable actions: `'next' | 'prev' | 'hud' | 'none'`) plus clean ergonomic presets (e.g., *Classic*, *One-Handed Right*, *One-Handed Left*, *Top/Bottom*) AND custom per-region assignment.
     - Automatically mirror left/right tap assignments in RTL / `vertical-rl` / Manga RTL modes (while keeping `center` and top/bottom intuitive) via pure unit-testable functions with Zod validation for `app_settings`.
   - **Pure Brightness Gesture & Dimming Math (`src/core/`):**
     - Pure helper mapping vertical drag delta along the left edge strip (e.g., leftmost ~12–15% of viewport width, excluding Android 17's system back-gesture inset band so dragging brightness NEVER fights Android's edge Back gesture!) to clamped brightness `0.02..1.0` (with crisp dead-zone so normal taps never trigger brightness changes).
     - Dark-mode image dimming config (Zod-validated in `app_settings`: `dimImagesInDarkMode: boolean`, optional dimming strength e.g. `0.70–0.95`, defaulting cleanly around `0.85`), plus pure `shouldDimImages(theme, setting)` returning `true` ONLY when the active theme is dark (Dark Gray, OLED Black, or dark custom theme).
   - **Pure Reading Stats Math (`src/core/reading-stats.ts`):**
     - Pure session aggregation (total reading time, per-book duration, books finished/reading/unread counts, clean duration formatting like `"1h 24m"` / `"18m"`), clamping abnormally long idle spikes safely.
   - **`src/core/backup-schema.ts`:**
     - Strict versioned Zod schema (`KansoBackupV1Schema`, `version: 1`, `exportedAt`, `appVersion`) covering:
       - `books` metadata (keyed/matched cross-device by `file_hash`! Never relies on device-specific absolute `file_path` to match books between Pixel 10 Pro and CachyOS!)
       - `series`, `shelves`, `bookShelves` (linked via `file_hash` + shelf/series natural keys)
       - `progress` (by `file_hash`, with `updated_at` timestamp for smart merge)
       - `bookmarks`, `highlights`, `seriesGlossary`, `savedVocab`, `readingSessions`
       - `settings`: safe user preferences (theme, customTheme, typography/comic presets, tapZones, furigana, imageDimming, brightnessGesture, volumeKeys, showFooterClock, seriesAliases, standaloneBooks, libraryView, libraryFilters) — **EXPLICITLY EXCLUDING secrets** (never export `jellyfin_servers.access_token`, DeepL API keys, or LibreTranslate API keys so users can safely sync backups via Syncthing or store them in cloud folders!).

2. **Layer 2 Native Android 17 Kotlin Hooks & Web Fallbacks (`KansoNativePlugin.kt`, `MainActivity.java`, `src/adapters/native/`)**
   - **Hardware Volume-Button Page Turns (`SPEC.md §5` item #5):**
     - Implement `setVolumeKeyInterception({ enabled })` in `KansoNativePlugin.kt` + wire `MainActivity.dispatchKeyEvent(KeyEvent)` so when interception is enabled:
       - `KEYCODE_VOLUME_UP` and `KEYCODE_VOLUME_DOWN` emit Capacitor event `volumeKeyPressed` (`{ direction: 'up' | 'down' }`) on `ACTION_DOWN` (handling long-press repeat cleanly or rate-limiting politely) AND return `true` on **both** `ACTION_DOWN` and `ACTION_UP` so Android's system volume slider does NOT pop up over the book!
       - Automatically disable interception whenever the user exits `ReaderPage`, opens `ImageLightbox` / a modal/input, or backgrounds the app so hardware volume keys always control media volume normally outside reading!
     - On Web (`web-native.ts`): graceful no-op returning an unsubscribe function.
   - **Screen Brightness (`SPEC.md §5` item #6):**
     - Implement `setBrightness({ value })` in `KansoNativePlugin.kt` running on the Android UI thread (`activity.runOnUiThread`): sets `window.attributes.screenBrightness` (`0.01f..1.0f`, or `WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE` (`-1f`) when `value < 0` to cleanly restore Android's system/adaptive brightness when leaving `ReaderPage`!).
     - Ensure `getBrightness()` returns the current window override (or `-1` / normalized system brightness cleanly so the first drag starts smoothly from current brightness rather than jumping abruptly!).
     - On Web (`web-native.ts`): graceful fallback driving a smooth CSS brightness-dimming overlay (`pointer-events: none`) inside the reader viewport so the left-edge gesture still works smoothly when reading on CachyOS/Windows!
   - **Verify R8 Keep Rules:** Confirm `proguard-rules.pro` retains `setVolumeKeyInterception`, `setBrightness`, `getBrightness`, and `MainActivity.dispatchKeyEvent` via a release build + `dexdump` check!

3. **Layer 3 Reading Session Stats & Backup/Restore Services (`src/services/`)**
   - **Reading Session Tracker (in `progress-service.ts` or dedicated `src/services/stats-service.ts`):**
     - Records active reading sessions into the locked `reading_sessions` table (`SPEC.md §3`, single-statement `db.execute()`, zero DDL changes):
       - Starts timing when a book opens and is visible; pauses and flushes a session row on `onAppHidden`, reader close, book switch, or idle inactivity timeout (e.g., > 5 minutes with zero interaction).
       - Ignores trivial accidental opens (`< 5` seconds).
       - Exposes `getBookReadingTimeMs(bookId)` and `getReadingStatsSummary()` (total time read, sessions count, per-book breakdown with completion %).
   - **`src/services/backup-service.ts`:**
     - `createBackupJson()`: reads all portable tables + safe `app_settings` from SQLite, validates against `KansoBackupV1Schema`, and exports cleanly via `NativeHooksAdapter.exportTextFile()` (`kanso-backup-YYYY-MM-DD.json` — browser download on Web, `Documents/Kanso/` on Android!).
     - `inspectBackupJson(jsonText)`: validates with Zod and returns a human-readable dry-run preview (`{ valid, bookCount, matchedLocalBooks, unmatchedBooks, bookmarkCount, highlightCount, glossaryCount, vocabCount, sessionCount, hasSettings }`) so the user sees exactly what will be restored before confirming.
     - `restoreBackupJson(jsonText, { includeSettings: boolean })`: executes a safe, idempotent, non-destructive **Merge** inside a transaction (using strictly single-statement `execute()` calls):
       - Matches books by `file_hash` to existing local books (never creates broken book rows pointing to non-existent files; reports unmatched books clearly as *"N books in backup aren't downloaded on this device yet"*).
       - Merges `progress` keeping the **most recent `updated_at`** per matched book (and updates `books.read_status` / `last_opened_at` accordingly).
       - Merges `series`, `shelves`, `book_shelves`, `bookmarks`, `highlights`, `series_glossary`, `saved_vocab`, and `reading_sessions` without creating duplicates on repeated restores (idempotent!).
       - Restores safe `app_settings` (when opted in) without touching local Jellyfin tokens, DeepL/LibreTranslate keys, or device-specific `watched_folders` / `dictPacks` file paths!

4. **Layer 4 Ergonomic Reader Polish, Stats & Backup UI (`src/components/`, `src/pages/`)**
   - **Left-Edge Brightness Gesture (`src/components/reader/BrightnessGesture.tsx`):**
     - Mounted cleanly on both `EbookReader` and `ComicReader` (respecting Android 17's system back-gesture inset band so Android Back swipes from the absolute screen edge remain 100% reliable!).
     - Vertical drag smoothly adjusts screen brightness (Android hardware brightness / Web CSS dim overlay) and shows a subtle, auto-fading translucent brightness indicator pill (e.g., sun icon + `%`), disappearing immediately on release.
     - Can be toggled ON/OFF in Reader Settings / SettingsPage (ON by default, restores system brightness automatically on leaving `ReaderPage`).
   - **Hardware Volume-Button Page Turns Toggle:**
     - Clean toggle in Reader Settings / SettingsPage (`volumeKeyNavigation: boolean`, plus optional `"Invert volume keys"` if helpful — default: Volume Down = next page, Volume Up = previous page, which feels natural one-handed on a Pixel 10 Pro!).
     - Works identically across **both** EPUB (Paginated, Continuous Scroll step, `vertical-rl`) and Comic readers (all 4 modes).
   - **Smart Dark-Mode Image Dimming:**
     - Clean toggle (and optional intensity slider) in Settings / Reader Settings (`dimImagesInDarkMode`, default ON or easy 1-tap toggle).
     - Applies subtle `filter: brightness(0.85)` to inline EPUB illustrations (`style-injector.ts`) AND comic pages (`ComicViewport.tsx`) **ONLY** when an active dark theme is selected.
     - **CRITICAL INVARIANT:** Automatically **DISABLED** inside `ImageLightbox` (never dim the image when the user opens full-screen Lightbox to inspect details!).
   - **Customizable Tap Zones UI:**
     - Clean visual 5-region / preset Tap Zone editor inside Settings / Reader Settings showing the current layout visually (Left, Center, Right, Top, Bottom) with instant preset buttons + per-zone action pickers and a clear note that Left/Right automatically mirror in RTL / Manga / Japanese vertical books.
   - **Optional Minimal Footer Clock & Lightweight Reading Stats:**
     - Add an unobtrusive toggle for showing the current time alongside the ambient progress % in the minimal reader footer (`showFooterClock`, respecting Android 17 gesture-bar safe area — `VISION.md §3`).
     - Show subtle per-book reading time (e.g., `"2h 15m"`) in Book Details / Library actions and add a clean, lightweight **Reading Stats** card/section (total time spent, finished books, per-book time & completion %).
   - **JSON Backup & Restore UI (`SettingsPage.tsx`):**
     - Add a clean **Backup & Restore** section in `SettingsPage.tsx`:
       - **"Export Backup (.json)"** button (saves portable backup, confirms with path/toast, explicitly noting credentials/API keys are excluded for safety).
       - **"Import & Merge Backup (.json)"** file picker → shows dry-run preview modal (matched books, bookmarks, highlights, glossary, vocab, sessions, checkbox for *"Also restore themes & reader settings"*) → **Restore** button → refreshes stores cleanly with clear summary toast!
   - **Android 17 Edge-to-Edge & Cutout Final Verification:**
     - Audit every page (`LibraryPage`, `ExplorerPage`, `JellyfinPage`, `SettingsPage`, `ReaderPage` EPUB + Comic, `ImageLightbox`, `BottomNav`, `ReaderHud`, `PeekReturnPill`, `BrightnessGesture`) to confirm `env(safe-area-inset-*)` and Capacitor 9 native SystemBars leave zero clipping behind the Pixel 10 Pro camera cutout or gesture pill!

---

### 3. Explicit Out-of-Scope Guardrails (Final Polish Discipline)
- Do NOT introduce any new cloud backend, telemetry, accounts, or ads (`VISION.md §5`).
- Do NOT alter the locked SQLite DDL in `SPEC.md §3` (`reading_sessions` already exists!).
- Do NOT export secrets (Jellyfin tokens, DeepL/LibreTranslate API keys) in JSON backups.
- Do NOT break any existing tests or weaken any assertions during the final release-readiness pass.
- Zero internal terminology ("Slice 14", "Phase 6", etc.) anywhere in user-facing UI.

---

### 4. Technical Pitfalls & Invariants to Guard Against
- **Android 17 Edge Back Gesture vs. Left-Edge Brightness Gesture:** On Pixel 10 Pro (Android 17 gesture navigation), the outermost ~24–32dp of the left screen edge triggers Android's system Back gesture. Position `BrightnessGesture`'s drag strip slightly inset (or respect `safe-area-inset-left` + a small horizontal offset / vertical-dominance threshold `|dy| > |dx| * 1.5`) so vertical brightness drags feel effortless while horizontal Back swipes NEVER break!
- **Restoring System Brightness:** Leaving `ReaderPage` or backgrounding the app MUST restore Android's system brightness (`setBrightness(-1)`) cleanly so the user's phone isn't stuck dim in other apps!
- **Dark-Mode Image Dimming Invariant:** Explicitly assert in Playwright that:
  1. In OLED Black / Dark Gray with dimming enabled, inline EPUB `<img>` and Comic `<img>` have `filter: brightness(...)` applied.
  2. In Paper Light / Sepia, `filter` is `none`.
  3. Inside `ImageLightbox` (even in OLED Black with dimming enabled!), the image has `filter: none`!
- **Backup Idempotency & Cross-Device `file_hash` Matching:** Importing the exact same JSON backup **twice in a row** MUST NOT double bookmarks, highlights, glossary items, saved vocab, or reading sessions—and importing a backup exported from Device A (with different `book.id` UUIDs!) onto Device B holding the same EPUB (`file_hash` match) MUST merge progress, bookmarks, highlights, and sessions cleanly!

---

### 5. Required Test Coverage
1. **Vitest Unit & Integration Tests (`tests/unit/`):**
   - `tap-zones.test.ts`: 5-region (`left`/`center`/`right`/`top`/`bottom`) custom tap zones, presets, automatic RTL / `vertical-rl` / Manga RTL mirroring, Zod validation.
   - `brightness-gesture.test.ts` & `image-dimming.test.ts`: vertical-dominance detection, clamping `0.02..1.0`, dark-theme-only dimming predicate.
   - `reading-stats.test.ts` & `stats-service.test.ts`: session tracking, `< 5s` ignore threshold, idle clamping, `onAppHidden` flush, `reading_sessions` persistence & `ON DELETE CASCADE` on book delete, summary totals.
   - `backup-schema.test.ts` & `backup-service.test.ts`:
     - Full round-trip export → wipe/fresh DB with same book `file_hash` (different UUID!) → import & merge: verifies `progress` (newer timestamp wins!), `series`, `shelves`, `book_shelves`, `bookmarks`, `highlights`, `series_glossary`, `saved_vocab`, `reading_sessions`, and `app_settings` all restore accurately!
     - **Idempotency:** importing the same backup twice produces zero duplicate rows.
     - **Secret Exclusion:** verifies exported JSON contains **zero** Jellyfin `access_token` or DeepL/LibreTranslate API key strings even when configured in DB.
     - **Corrupt / Unsupported Version Backup:** rejected cleanly by Zod with zero partial DB mutations.
   - `native-hooks.test.ts`: volume key interception lifecycle (enable, dispatch up/down, disable on cleanup) and brightness get/set/restore against mocked `KansoNative`.
2. **Playwright Web E2E Tests (`tests/e2e/polish-and-backup.spec.ts` — dev server AND production bundle):**
   - **Dark-Mode Image Dimming (Auto-Disabled in Lightbox):** Open illustrated EPUB and synthetic Comic in OLED Black with image dimming enabled → verify inline/comic `<img>` has `brightness(...)` filter → open `ImageLightbox` → assert lightbox image has **zero** dimming (`filter: none`) → switch to Paper Light → assert dimming turns off.
   - **Customizable Tap Zones:** Customize tap zones in Settings (e.g., set top/left/right custom actions) → open EPUB and verify custom tap regions perform the configured actions (and mirror cleanly in Japanese `vertical-rl`!).
   - **Left-Edge Brightness Gesture (Web Fallback):** Vertical drag along the left-edge strip inside the reader → verify brightness indicator appears and web dim overlay adjusts cleanly, and resets on leaving the reader.
   - **Reading Stats & Optional Clock Footer:** Verify minimal footer clock toggle works cleanly and reading session duration appears in Reading Stats after reading.
   - **Full JSON Backup & Restore Round-Trip:** Create a book with progress, bookmark, highlight + note, shelf, series glossary entry, and saved vocab → export JSON backup (capture download, verify valid JSON & zero secrets) → clear/modify progress or delete annotations → import & merge backup via Settings → confirm dry-run preview → verify all annotations, vocab, glossary, shelves, and newer progress restore cleanly with zero duplicates on a second import!
   - Zero console warnings/errors and zero outside requests across the entire E2E suite.

---

### 6. Workflow & Final Release-Readiness Definition of Done (Mandatory)
1. **Plan Mode First:** Present a concrete implementation plan detailing Kotlin volume-key + brightness hooks (`MainActivity.dispatchKeyEvent`, UI-thread `setBrightness`, restore on exit), left-edge gesture inset/back-gesture safety, 5-region tap zones, dark-mode image dimming (excluded from Lightbox), reading session tracker, cross-device `file_hash` JSON backup/restore merge rules, files to create/modify, and tests. **WAIT for my explicit approval before editing any files.**
2. **Immediate `devlog/` Recording:** Immediately after plan approval, save:
   - `devlog/phase-6/slice-14/prompt.md` (this prompt verbatim)
   - `devlog/phase-6/slice-14/plan.md` (the confirmed implementation plan)
3. **Final Living Documentation & Release Readiness Pass:**
   - Update `docs/CODEBASE_MAP.md` (keep <= 300 lines — final complete map of Kanso!).
   - Update `docs/modules/android-native.md` (all `KansoNativePlugin` methods now complete — mark none remaining unimplemented!), `docs/DECISIONS.md`, `SPEC.md` (§3 settings keys, §4/§5 final sync), `ARCHITECTURE.md` file tree.
   - Finalize `README.md` (complete feature list with all 6 Phases / 14 Slices checked off, clean installation/build/sideload/Jellyfin/dictionary/backup user guide, license & attribution summary — ready for optional MIT GitHub Releases publication!).
4. **Full Final Verification Suite (Mandatory):**
   - Run `./kanso doctor`.
   - Run `./kanso test` (complete typecheck, ESLint, Prettier, all Vitest unit/integration tests, and all Playwright dev-server + production-bundle E2E tests — 100% green, zero skipped/weakened tests).
   - Run `pnpm build` (clean production bundle).
   - **Final Android APK + Release R8 Check:** Run `./kanso apk` (verify `dist-apk/kanso-debug.apk` compiles cleanly) AND run a release R8 build + `dexdump` check proving every `@PluginMethod`, `MainActivity.dispatchKeyEvent`, and `KansoWebView` survives R8 minification. If your Pixel 10 Pro is connected via ADB, optionally verify volume-key interception, brightness override + restore, and Android 17 edge-to-edge cutout layout on device (cleaning up test data afterward).
5. **Handoff, Git & CI Verification via `gh` (Mandatory):**
   - Write `devlog/phase-6/slice-14/done.md` and mirror **"What Was Built & How to Run / Verify"** in chat.
   - Create **ONE** clean SSH-signed Conventional Commit on `main` (`feat(slice-14): ...`, no `Signed-off-by:` or `Co-Authored-By:` trailers) and push via SSH to `origin main`.
   - **CI Verification via `gh`:** After pushing, find and watch the GitHub Actions run for the pushed commit (`gh run list --commit "$(git rev-parse HEAD)" --limit 1`, then `gh run watch <run-id> --exit-status`). Confirm all jobs and JUnit check runs pass before reporting completion. If any job fails, inspect it with `gh run view <run-id> --log-failed`, fix the root cause cleanly without weakening tests, update `done.md`, commit (`fix(slice-14): ...`), push, and re-watch until green. Never run `gh auth token` or print credentials.
