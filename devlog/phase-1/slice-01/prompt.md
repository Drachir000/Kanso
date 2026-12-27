You are implementing **Phase 1, Slice 01 (Project Scaffolding, Adapters, SQLite Core, `./kanso` CLI & CI)** for **Kanso**, a local-first Android + Desktop Web Ebook & Manga Reader.

### 1. Mandatory Pre-Read (Do This First)
Read these root project specifications completely before designing your plan:
- `AGENTS.md` (rules, invariants, devlog/docs automation, Git/SSH signing & push rules)
- `VISION.md` (product vision, target hardware: Pixel 10 Pro / Android 17 + CachyOS/Windows web)
- `ARCHITECTURE.md` (4-layer boundaries, directory layout, Phase 1 Slice 01 scope)
- `SPEC.md` (locked tech stack/versions, Capacitor 9 / Android 17 contract, full locked SQLite DDL, PlatformAdapter interfaces, `KansoNativePlugin` contract, `./kanso` CLI contract, CI/JUnit workflow, Slice 01 acceptance criteria)

Do NOT read any files inside `devlog/` (historical archive).

---

### 2. Exact Scope for Slice 01 (Deliverables)
Implement strictly Slice 01:

1. **Web + TypeScript + Tailwind v4 Project Scaffolding**
   - Initialize `package.json` with `pnpm`, Node `>= 24.0.0`, TypeScript `^5.8.0` (`strict: true`, `noUncheckedIndexedAccess: true`), React `^19.1.0`, Vite `^6.3.0`, Tailwind CSS `^4.1.0`, `lucide-react`, Zustand `^5.0.0`, Zod `^3.24.0`, Vitest `^3.1.0` + Testing Library + jsdom, Playwright `^1.52.0`, ESLint `^9.x` (flat config) + Prettier.
   - Configure ESLint flat config (`eslint.config.js`) with explicit import-boundary enforcement (`no-restricted-imports`) guaranteeing `ARCHITECTURE.md §2`:
     - `src/core/**` cannot import React, DOM/Capacitor, adapters, workers, engines, services, store, pages, or components.
     - `src/pages/**`, `src/components/**`, and `src/store/**` cannot directly import `@capacitor/*` or `@capgo/capacitor-fast-sql`.
   - Create `public/manifest.webmanifest` and clean placeholder app icons in `public/icons/`.
   - Create `src/styles/index.css` (Tailwind v4, theme CSS custom properties, Android 17 `env(safe-area-inset-*)` helpers) and `src/styles/reader-themes.css` (base tokens for Paper Light, Warm Sepia, Dark Gray, True OLED Black `#000000`).

2. **Capacitor 9 & Android 17 (`compileSdk 37`) Project Setup**
   - Configure `capacitor.config.ts` strictly per `SPEC.md §2`:
     - `appId: 'app.kanso.reader'`, `appName: 'Kanso'`, `webDir: 'dist'`
     - `plugins.SystemBars.insetsHandling: 'native'`
     - `android.allowMixedContent: false`
   - Initialize the `android/` Capacitor 9 project targeting `compileSdk 37`, `minSdk 26`, `targetSdk 37` (OpenJDK 21 / Gradle).
   - Add `android/app/src/main/res/xml/network_security_config.xml` explicitly permitting cleartext for `127.0.0.1` and `localhost` (required by `@capgo/capacitor-fast-sql`), and wire `android:networkSecurityConfig="@xml/network_security_config"` in `AndroidManifest.xml`.
   - Add R8/ProGuard keep rules in `android/app/proguard-rules.pro` preserving `app.kanso.reader.KansoNativePlugin` and Capacitor plugin reflection classes.
   - Scaffold a clean, minimal `KansoNativePlugin.kt` (registered in `MainActivity.java` under `app.kanso.reader` with plugin name `KansoNative`) containing stubbed/safe base methods matching `SPEC.md §5` (e.g., `hasAllFilesAccess`, `getBrightness`, `getInitialIntentFile`) so Kotlin compilation + Capacitor bridge registration are proven from Slice 01. Full feature-specific native implementations belong to Slices 05, 10, 12, and 14.

3. **Layer 1 Core Types & Layer 2 Platform Adapters (`src/core/` & `src/adapters/`)**
   - Create `src/core/types.ts` with clean, strict TypeScript domain models matching the SQLite schema (`Book`, `Series`, `Shelf`, `Progress`, `Bookmark`, `Highlight`, `SavedVocab`, `ReadingSession`, `AppSettings`, etc.). Zero `any`.
   - Implement `DatabaseAdapter` (`src/adapters/database/`):
     - `types.ts` matching `SPEC.md §4`
     - `migrations.ts`: versioned migration runner executing **strictly ONE SQL statement per `execute()` call** inside an explicit transaction, enabling `PRAGMA journal_mode = WAL;` and `PRAGMA foreign_keys = ON;` on every connection open, and initializing the complete locked v1 schema from `SPEC.md §3` (all tables, indexes, and the `book_text_fts` FTS5 `trigram` virtual table).
     - `android-db.ts`: `@capgo/capacitor-fast-sql` adapter for native Android.
     - `web-db.ts`: SQLite WASM + OPFS adapter for Web (supporting FTS5 `trigram`!) with a clean fallback for non-OPFS/in-memory test environments. Configure Vite dev/preview `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` headers if required by SQLite WASM/OPFS, and verify Playwright works seamlessly.
   - Implement base `FileSystemAdapter` (`src/adapters/filesystem/`):
     - `types.ts` matching `SPEC.md §4`
     - `web-fs.ts`: OPFS/IndexedDB app file storage (`writeAppFile`, `readFileBytes`, `deleteAppFile`) + browser `<input type="file">` / File System Access API `pickBookFiles()` / `pickFontFile()` + graceful stubs for Android-only methods (`hasAllFilesAccess` → `false`, `listDirectory` → `[]`).
     - `android-fs.ts`: Capacitor Filesystem-backed internal storage + graceful base implementation (full All Files Explorer / streaming chunk reader expands in Slice 10).
   - Implement base `NativeHooksAdapter` (`src/adapters/native/`):
     - `types.ts` matching `SPEC.md §4`
     - `android-native.ts`: bridges `KansoNative` plugin & Capacitor SystemBars (`setImmersiveMode`).
     - `web-native.ts`: graceful browser fallbacks (browser download helper, fullscreen/no-op immersive mode, `invokeNativeTranslate` returning `false`).
   - Implement `src/adapters/index.ts` singleton runtime adapter registry selecting Android vs Web cleanly via `Capacitor.isNativePlatform()`.

4. **Minimal, Clean App Shell (`src/App.tsx`, `src/pages/`, `src/components/common/`)**
   - Bootstraps adapters and runs SQLite migrations on app startup with a clean loading/error boundary.
   - Renders a minimalist, safe-area-aware Kanso shell (`SafeAreaFrame`) with a clean empty Library view and basic Settings/About info (showing theme preview: Paper Light / Dark / OLED Black).
   - **Strict UI Rule:** Display ZERO internal terminology anywhere in the UI (no "Slice 01", "Phase 1", "SPEC.md", "Coming soon in Slice X", or developer status banners).

5. **Single Executable CLI (`./kanso`), GitHub Actions CI & Living Documentation**
   - Create executable `./kanso` (POSIX bash, `chmod +x`, 100% compatible when invoked from `fish` shell on CachyOS) implementing all subcommands from `SPEC.md §8`:
     - `./kanso doctor` (checks Node 24+, pnpm, Java 21, `ANDROID_HOME` with fallback check for `/opt/android-sdk`, Android platform 37 / build-tools 37, `adb`, and connected Android devices; handles Android CLI v24+ where `sdkmanager` forwards to `android sdk` cleanly)
     - `./kanso web` (starts Vite dev server on `http://127.0.0.1:5173`)
     - `./kanso phone` (checks `adb devices`, runs `adb reverse tcp:5173 tcp:5173`, launches live-reload on Pixel 10 Pro cleanly and restores/avoids committing temporary live-reload config changes)
     - `./kanso apk [--install]` (runs `pnpm build`, `npx cap sync android`, `./gradlew assembleDebug`, copies APK to `dist-apk/kanso-debug.apk`, prints exact path; with `--install`, runs `adb install -r dist-apk/kanso-debug.apk`)
     - `./kanso test` (runs `pnpm typecheck`, `pnpm lint`, `pnpm test:unit` generating `test-results/vitest-junit.xml`, and `pnpm test:e2e` generating `test-results/playwright-junit.xml`)
   - Create `.github/workflows/ci.yml` strictly matching `SPEC.md §8` (push to `main` & `pull_request`, `permissions: { contents: read, checks: write }`, Node 24 + pnpm, typecheck, lint, Vitest JUnit, Playwright Chromium JUnit, `pnpm build`, and `dorny/test-reporter@v3` publishing unit + E2E JUnit check runs).
   - Bootstrap living docs:
     - `docs/CODEBASE_MAP.md` (concise, <= 300 lines)
     - `docs/DECISIONS.md` (record key Slice 01 technical decisions, e.g., SQLite WASM library choice + FTS5 trigram verification, OPFS/COOP-COEP setup, Kotlin/Capacitor 9 bridge setup)
     - `docs/modules/database.md` (SQLite schema lock, single-statement rule, WAL/FK pragmas, Android vs Web adapter notes)
     - `README.md` (project overview, feature roadmap checklist, prerequisites, `./kanso` quick-start, testing, Android APK build/install steps)

---

### 3. Explicit Out-of-Scope Guardrails (Do NOT Implement Yet)
- Do NOT install or integrate `foliate-js` or build EPUB import/reading/TOC/CFI logic (Slice 02).
- Do NOT implement comic archive workers (`fflate`/`libarchive.js`), FTS5 indexing worker, Kuromoji NLP, Jellyfin client, Image Lightbox, or bookmarks/highlights (Slices 03–14).
- Do NOT add dead navigation tabs or placeholder buttons for unbuilt features.

---

### 4. Non-Negotiable Technical Invariants to Enforce
- **One SQL Statement Per `execute()` Call:** Never pass semicolon-delimited multi-statement SQL strings into `execute()`. Verify this via unit tests (e.g., an assertion or test spy confirming every executed statement has no multiple statements).
- **WAL & Foreign Keys Enabled:** Verify `PRAGMA journal_mode` and `PRAGMA foreign_keys = 1` + actual `ON DELETE CASCADE` behavior in database tests.
- **FTS5 Trigram Ready:** Verify `book_text_fts` virtual table actually accepts and queries both English and Japanese (CJK) substrings via `MATCH` in automated tests.
- **Zero `any`** in `src/core/` and `src/adapters/`.
- **Offline, Deterministic Tests:** Zero network calls in unit or E2E tests.

---

### 5. Required Test Coverage
1. **Vitest Unit & Integration Tests (`tests/unit/`):**
   - SQLite migration tests: initializes v1 cleanly, is idempotent on re-run, records `schema_migrations.version = 1`, enforces foreign keys (`ON DELETE CASCADE` from `books` → `progress`/`bookmarks`), verifies single-statement execution compliance, and verifies `book_text_fts` trigram queries return matches for both English (`"Rimuru"`) and Japanese (`"転生したら"`) strings.
   - `FileSystemAdapter` (web) tests: `writeAppFile` → `readFileBytes` → `deleteAppFile` round-trip.
   - `NativeHooksAdapter` (web) tests: graceful fallback behaviors (`isNativeAndroid() === false`, `invokeNativeTranslate()` returns `false`, `getLaunchIntentFile()` returns `null`).
2. **Playwright Web E2E Tests (`tests/e2e/`):**
   - App boots cleanly in Chromium with zero console errors and zero uncaught page errors.
   - SQLite initializes in browser without errors, renders the Kanso Library shell cleanly, and persists a theme toggle across a full page reload via `app_settings` in SQLite.

---

### 6. Workflow & Definition of Done (Mandatory)
1. **Plan Mode First:** Present a concise, concrete implementation plan listing files to create/modify, key technical choices (exact SQLite WASM package, Capacitor 9 / Android 17 Gradle setup), invariants affected, and tests. **WAIT for my explicit approval before creating or editing any files.**
2. **Immediate `devlog/` Recording:** Immediately after I approve the plan, write:
   - `devlog/phase-1/slice-01/prompt.md` (this prompt verbatim)
   - `devlog/phase-1/slice-01/plan.md` (the confirmed implementation plan)
3. **Verify Everything Before Finishing:**
   - Run `./kanso doctor` (confirm environment health).
   - Run `./kanso test` (all typecheck, lint, Vitest unit/integration, and Playwright E2E tests pass with JUnit XML generated in `test-results/`; zero skipped/weakened assertions).
   - Run `pnpm build` (clean production bundle).
   - Run `./kanso apk` (verify Android 17 Gradle build compiles cleanly and produces `dist-apk/kanso-debug.apk`). Fix any Gradle/Kotlin/Capacitor errors before finishing.
4. **Handoff & Git Protocol:**
   - Write `devlog/phase-1/slice-01/done.md` and mirror the exact **"What Was Built & How to Run / Verify"** summary in chat.
   - Ensure `.gitignore` covers all generated artifacts (`dist-apk/`, `test-results/`, `playwright-report/`, `android/app/build/`, etc.) so zero build artifacts are staged.
   - Create **ONE** clean SSH-signed Conventional Commit on `main` (`feat(slice-01): ...`, no `Signed-off-by:` or `Co-Authored-By:` trailers) and push via SSH to `origin main`.
