# Phase 1 / Slice 01: Done

## What was built

**Core and adapters**
- `src/core/`: domain types for every table, SQL statement counter, app path validation
- `src/adapters/database/`: v1 schema as a migration, web adapter (SQLite WASM + OPFS worker), Android
  adapter (fast-sql in SQLCipher mode), shared one-statement guard and transaction queue
- `src/adapters/filesystem/`, `src/adapters/native/`: web and Android implementations
- `src/adapters/index.ts`: picks the platform, opens and migrates the database once

**UI**
- Empty library, settings with four themes and an About section, startup and error screens
- `src/services/app-startup.ts`, `src/services/settings-service.ts`, two Zustand stores

**Android**
- Capacitor 9 project (compile/target 37, min 26), `KansoNativePlugin.kt`, loopback-only cleartext,
  R8 keep rules, placeholder launcher icon and splash

**Tooling and docs**
- `./kanso` (`doctor`, `web`, `phone`, `apk`, `test`), CI workflow, ESLint layer boundaries
- `README.md`, `docs/CODEBASE_MAP.md`, `docs/DECISIONS.md`, `docs/modules/database.md`
- Small updates to `SPEC.md`, `AGENTS.md`, `ARCHITECTURE.md`. The DDL is unchanged.

## Differences from the plan

- `KANSO_PORT` was added, and `web`/`phone` check the port first. Another project was using 5173.
- `initialViewportFitValueHint: 'cover'` was added to the SystemBars config. Without it, the page was
  laid out below the status bar until it first became visible.
- `src/adapters/native/android-back-button.ts` was added, because `@capacitor/app` ignores Back on the
  first page unless the app handles it.
- File pickers use `<input type="file">` only. It returns the same bytes as the File System Access API
  and works everywhere, including the Android WebView.

## Verification

| Check | Result |
| --- | --- |
| `./kanso doctor` | everything found |
| Vitest | 101 passed, 0 skipped |
| Playwright (Chromium) | 15 passed, 0 skipped (10 on the dev server, 5 on the built bundle) |
| `pnpm build` | ok |
| `./kanso apk` | ok, `dist-apk/kanso-debug.apk` (13 MB) |
| Release build with R8 | ok, plugin classes kept |

On a Pixel 10 Pro (Android 17), through USB debugging:
- `journal_mode = wal`, `foreign_keys = 1`, schema version 1, cascade delete works
- FTS5 finds `Rimuru` and `転生したら`
- The theme survives a forced app restart
- A 7 MB file is written, read back identically and deleted
- `./kanso phone` runs, and stopping it with Ctrl+C restores everything

Firefox 162: starts, stores data, keeps the theme after a reload.

**Not verified**
- How the app looks on the phone's screen. The phone was locked, so only the page contents and
  measurements were checked.
- Android Back on the device.
- The GitHub Actions run.

## Run it

```sh
./kanso web              # http://127.0.0.1:5173
./kanso phone            # live reload on the phone
./kanso apk --install    # standalone app on the phone
./kanso test
```
