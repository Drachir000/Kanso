# Phase 1 / Slice 01: Scaffolding, Adapters, SQLite Core, `./kanso` CLI & CI

## Context

The repo holds only specs (`AGENTS.md`, `VISION.md`, `ARCHITECTURE.md`, `SPEC.md`). This slice creates the foundation the other 13 slices build on: a web + Android app shell, a migrated SQLite database on both platforms, one CLI, CI, and living docs. No reader, comic, or search features.

## What I found that shapes the plan

| Finding (checked on this machine, the phone, or the package source) | Consequence |
| --- | --- |
| The Pixel's system SQLite (3.50.6) has no FTS5 | Android opens the DB through fast-sql's SQLCipher mode (**you approved this**). The library contains FTS5 + `trigram` |
| SQLCipher's `execSQL` throws on PRAGMAs that return a row, and fast-sql's `walMode: true` uses exactly that call | Never pass `walMode: true`. Set WAL through `query()` and read the result back |
| On the web, WAL over OPFS requires `PRAGMA locking_mode = EXCLUSIVE` first | WAL on web (required by SPEC §9) means **one Kanso tab at a time**. A second tab gets a clear message and Retry |
| The OPFS "SAH pool" storage deletes its files by default if initialisation fails. The opt-out exists in sqlite-wasm 3.55 but not in fast-sql's pinned 3.53 | Use `@sqlite.org/sqlite-wasm` 3.55 with `preserveOnInitFailure: true`, plus a Web Lock |
| `cap run --url` temporarily rewrites the tracked `AndroidManifest.xml` | `./kanso phone` does not use it (see CLI) |
| nvm's Node 22 shadows the installed Node 24.22.3 in your shells | `./kanso` finds Node >= 24 itself. Plain `pnpm …` still needs Node 24 on PATH |
| `/opt/android-sdk/platforms` does not exist | I install it once: `sdkmanager "platforms;android-37.0"` (licence already accepted) |

## Key technical choices

- **Versions**: newest inside your locked ranges: TypeScript 5.9, Vite 6.4, Vitest 3.2, ESLint 9.39, Zod 3.25, React 19, Tailwind 4.3, Zustand 5.1, Playwright 1.66.1 (its Chromium is already cached), Capacitor 9.2.1, fast-sql 9.0.2.
- **Web SQLite**: `@sqlite.org/sqlite-wasm` 3.55 directly, in our own `src/workers/sqlite.worker.ts`, using the `opfs-sahpool` VFS.
  - It needs **no COOP/COEP headers**, so I leave them out. `require-corp` would also block Jellyfin cover images later.
  - I skip fast-sql's web mode: it depends on the Worker1 API, which SQLite's authors have deprecated.
  - A pnpm override keeps a single sqlite-wasm version in the bundle.
- **When storage is unavailable** (e.g. private windows): in-memory database plus a visible notice that nothing will be saved. Any other open error shows an error screen, never an empty library.
- **Android SQLite**: `net.zetetic:sqlcipher-android:4.20.0` (the version fast-sql compiles against), opened with a fixed raw key. Documented as an FTS5 enabler, not as security.
- **Android build**: Capacitor's template as is (AGP 9.4.1, Gradle 9.8.2, JDK 21, compile/target 37, min 26). AGP 9 compiles Kotlin itself, so no Kotlin plugin is added.
- **Extra dependencies beyond the spec table**: `@capacitor/filesystem` (requested in your scope) and `@capacitor/app` (without it, Android Back in Settings would close the app).
- **Layering**: the UI may not import adapters, so two small Layer 3 services sit between them: `app-startup.ts` and `settings-service.ts` (Zod-validated).

## Files to create

**Tooling (root)**: `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `.nvmrc`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `playwright.config.ts`, `eslint.config.js`, Prettier config, `index.html`, `capacitor.config.ts`, `public/manifest.webmanifest`, `public/icons/*`

**Layer 1, `src/core/`**
- `types.ts`: domain models mirroring every v1 table
- `sql-statement.ts`: detects multi-statement SQL (understands quotes and comments)
- `app-path.ts`: normalises app-relative paths, rejects `..` and absolute paths

**Layer 2, `src/adapters/` and `src/workers/`**
- `database/`: `types.ts`, `migrations.ts`, `guarded-database.ts` (shared single-statement guard + transaction queue), `sqlite-wasm-engine.ts`, `web-db.ts`, `android-db.ts`
- `filesystem/`: `types.ts`, `web-fs.ts` (OPFS, IndexedDB fallback), `android-fs.ts`, `file-input.ts` (shared picker)
- `native/`: `types.ts`, `web-native.ts`, `android-native.ts`
- `index.ts`: registry; loads only the current platform's modules
- `workers/sqlite.worker.ts`

**Layers 3 and 4**: the two services; `store/settings-store.ts`, `store/ui-store.ts`; `pages/LibraryPage.tsx`, `pages/SettingsPage.tsx`; `components/common/` (`SafeAreaFrame`, `ErrorBoundary`, `StartupScreen`); `App.tsx`, `main.tsx`, `styles/index.css`, `styles/reader-themes.css`

**Android**: generated `android/`, then edited: `AndroidManifest.xml`, `network_security_config.xml`, `proguard-rules.pro`, `app/build.gradle`, `MainActivity.java`, `KansoNativePlugin.kt`, and a Kanso placeholder launcher icon replacing Capacitor's.
- Plugin: `hasAllFilesAccess`, `getBrightness` and `getInitialIntentFile` really work (read-only). The other SPEC §5 methods answer "unimplemented", and the TypeScript adapter falls back gracefully.

**CLI, CI, docs**: `kanso`, `.github/workflows/ci.yml`, `README.md`, `docs/CODEBASE_MAP.md`, `docs/DECISIONS.md`, `docs/modules/database.md`, `devlog/phase-1/slice-01/{prompt,plan,done}.md`

**Small edits to existing files**
- `SPEC.md` §1 and §3: SQLCipher note, direct sqlite-wasm use, web `locking_mode`. **The DDL is untouched.**
- `AGENTS.md`: the matching locked-stack line. `ARCHITECTURE.md`: `sqlite.worker.ts` and the two services in the tree.
- `.gitignore`: a few generated files (e.g. `*.tsbuildinfo`)

## Behaviour details

**Database**
- `init()` opens the connection, sets the pragmas, and reads them back; it fails loudly if WAL or foreign keys did not take effect.
- Migrations run one statement per call inside one transaction, are safe to re-run, and refuse a database newer than the app.
- `transaction()` calls queue up. The locked interface has no transaction handle, so nesting them is not supported (documented).

**UI**
- Library: a clean empty state. Settings: theme picker (Paper Light, Warm Sepia, Dark Gray, OLED Black) and About.
- Hash-based navigation so browser and Android Back work. No tabs or buttons for unbuilt features.

**`./kanso`**
- `phone`: `adb reverse`, sync with a `KANSO_LIVE_RELOAD_URL` environment variable that `capacitor.config.ts` reads, install, launch, run Vite. Only git-ignored files change, and they are restored on exit.
- `apk`: always re-syncs and refuses to package a live-reload URL.
- `doctor`: errors for missing requirements, only a warning when no phone is attached.

**CI**: SPEC §8 step order, with `checkout@v7`, `setup-node@v7`, `pnpm/action-setup@v6`, `dorny/test-reporter@v3` (separate unit and E2E check runs, published even when tests fail).

## Invariants enforced

- Layer boundaries through ESLint, with a test proving the rules fire (including relative imports)
- One SQL statement per call, checked at runtime on **both** platforms so web development catches Android bugs
- WAL + foreign keys on every open; zero `any`; no internal terms in the UI; offline tests

## Tests

**Vitest**
- Migrations: v1 creates every table and index, re-run is a no-op, version 1 is recorded, a failed migration rolls back, every executed statement is single
- `ON DELETE CASCADE` from `books` to `progress` and `bookmarks`; FTS5 `MATCH` for `"Rimuru"` and `"転生したら"`
- Real WAL on a temporary file database using Node 24's built-in SQLite (in-memory databases cannot use WAL)
- Statement guard, path rules, web file round-trip, native web fallbacks, Android DB adapter against a mocked plugin, settings validation, ESLint boundaries

**Playwright (Chromium, non-local requests blocked)**
- Boots with zero console or page errors, against both the dev server and the **built bundle** (worker/WASM bundling often breaks only there)
- Theme survives a full reload and is stored in `app_settings`
- WAL, foreign keys, FTS5 and the file round-trip on real OPFS; a second tab shows the "already open" message

## Order of work

1. Write `devlog/…/prompt.md` and `plan.md`
2. Install the Android platform and scaffold the tooling
3. Core, database and its tests
4. Filesystem and native adapters
5. Services, UI and E2E tests
6. Android project and plugin
7. `./kanso`, CI, docs
8. Full verification, `done.md`, commit, push

## Verification

1. `./kanso doctor`, `./kanso test`, `pnpm build`, `./kanso apk`: all clean, both JUnit files present
2. A release-variant build once, to prove the R8 keep rules work
3. On your Pixel (approved): `./kanso apk --install`, launch, then over USB debugging confirm `journal_mode = wal`, `foreign_keys = 1`, a working FTS5 query, and that the theme survives an app restart. Try `./kanso phone` once and confirm `git status` stays clean
4. No build artifacts staged. One SSH-signed commit `feat(slice-01): …` without trailers, pushed to `origin main`

I can't confirm the GitHub Actions run myself: the repo isn't publicly readable and `gh` isn't installed. Please check that first run.

## Noticed for later slices (recorded in docs, not built now)

- **Slice 09**: trigram search cannot match terms under 3 characters. `転生` returned nothing in my test, so short names need a fallback.
- **Slice 09**: deleting a book cascades to `book_chunks` but not to the FTS index, and searches then fail with "missing row". Needs explicit index cleanup or a migration adding triggers.
- **Slice 13**: apps targeting Android 17 need the `ACCESS_LOCAL_NETWORK` runtime permission to reach a LAN Jellyfin server. SPEC does not mention it.
- **Slice 04**: status-bar icon colours follow the system theme, not Kanso's, so OLED Black on a light-mode phone shows dark icons on black. Fixing it needs an addition to the locked native interface.
