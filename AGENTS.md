# Project Rules & Agent Operating Manual (Kanso)

## Documentation Map (Read Before Coding)
- **`VISION.md`**: Product rationale, target hardware (Pixel 10 Pro / Android 17 + CachyOS/Windows web), pain points solved, UX philosophy, complete feature specifications, and anti-goals. Read before designing UI flows, typography, comic behavior, or new features.
- **`ARCHITECTURE.md`**: Strict 4-layer architecture, dependency rules, directory layout, Web Worker topology, memory management, core data flows, and the locked 6-Phase / 14-Slice roadmap. Read before creating modules, workers, adapters, or cross-layer imports.
- **`SPEC.md`**: Locked tech stack & package versions, SQLite DDL schema & FTS5 contracts, dictionary schema, PlatformAdapter interfaces, Kotlin plugin contract (`KansoNativePlugin`), external API specs (Jellyfin, DeepL/LibreTranslate), `./kanso` CLI contract, CI/JUnit workflow, and slice-by-slice acceptance criteria. Read before every schema, adapter, plugin, or engine change.
- **`docs/CODEBASE_MAP.md`** *(created in Slice 01)*: High-signal live index of modules, entry points, and invariants. Read at the start of every session to orient quickly without scanning the entire repository.
- **`docs/DECISIONS.md`** *(created in Slice 01)*: Architectural Decision Records (ADRs). Check before changing any non-obvious workaround.
- **Schema Lock**: The SQLite schema in `SPEC.md` §3 is locked. Never alter tables, columns, indexes, or FTS5 definitions without updating `SPEC.md` first, adding a numbered additive migration in `src/adapters/database/migrations.ts`, and updating migration tests.
- **Ignore `devlog/` During Coding**: `devlog/` is a historical archive of past prompts, plans, and handoff reports. Do NOT read past `devlog/` slices during normal implementation unless explicitly asked by the user; rely on `AGENTS.md`, `VISION.md`, `ARCHITECTURE.md`, `SPEC.md`, and `docs/` instead.

## Locked Stack & Target Environment
- **Development Host**: Linux x86_64 (CachyOS / Arch-based, KDE Plasma Wayland, `fish` shell) + Node.js 24 LTS + `pnpm` 10+ + Java 21 JDK + Android SDK (`compileSdk 37` / Android 17) + ADB (`android-tools`).
- **Primary Runtime Target**: Google Pixel 10 Pro (Android 17, OLED display, punch-hole camera cutout, edge-to-edge gesture nav) via **Capacitor 9** (`@capacitor/core@^9.2.0`, `@capacitor/android@^9.2.0`).
- **Secondary Runtime Target**: Local Web App / PWA running in Chromium/Firefox on CachyOS Linux and Windows (`127.0.0.1:5173`), powered by the exact same React/TS core via the `PlatformAdapter` abstraction.
- **iOS Policy**: Do NOT add iOS-blocking hacks, but do NOT spend effort writing iOS Swift plugins or iOS testing boilerplate.
- **Core App Stack**: React 19, TypeScript 5.8+ (`strict: true`, `noUncheckedIndexedAccess: true`), Vite, Tailwind CSS v4, Zustand 5, Zod, `lucide-react`.
- **Reading & Media Engines**:
  - EPUB2/EPUB3 (+ MOBI, AZW3, FB2): `foliate-js` (MIT) wrapped behind `src/engines/epub/`.
  - Comics/Manga (CBZ, CBR incl. RAR4/RAR5, CB7): Dedicated image-first viewer + `fflate` (ZIP) + `libarchive.js` WASM inside `src/workers/archive.worker.ts`.
  - Database & Full-Text Search: SQLite (WAL mode, `PRAGMA foreign_keys = ON`, FTS5 `trigram` tokenizer) via `@capgo/capacitor-fast-sql@^9.0.0` in SQLCipher mode on Android (the system SQLite has no FTS5) and `@sqlite.org/sqlite-wasm` + OPFS in `src/workers/sqlite.worker.ts` on Web.
  - Japanese NLP & Offline Dictionary: `@patdx/kuromoji` (Web Worker) + local SQLite JMdict & KANJIDIC2 databases.
- **Testing & Quality**: Vitest (with JUnit XML reporter), React Testing Library, Playwright (web E2E with JUnit XML reporter), ESLint, Prettier, `tsc --noEmit`.

## Non-Negotiable Domain & Architectural Invariants
1. **Strict 4-Layer Boundaries (`ARCHITECTURE.md` §2)**:
   - Layer 1 (`src/core/`): Pure TypeScript domain logic (magic-byte sniffing, natural page sorting, 3-tier series parsing, spoiler-guard rank math, katakana-to-hiragana conversion, Anki TSV formatting, tap-zone math, CFI helpers). MUST have zero imports from React, DOM/WebView, Capacitor, `window`, or network APIs.
   - Layer 2 (`src/adapters/` & `src/workers/`): Platform abstractions (`FileSystemAdapter`, `DatabaseAdapter`, `NativeHooksAdapter`) and Web Workers. No React/UI imports.
   - Layer 3 (`src/engines/` & `src/services/`): `foliate-js` wrapper, comic loader/preloader, FTS5 indexer, library manager, Japanese NLP/dictionary service, Jellyfin client. Must access storage/SQLite/native hooks strictly through Layer 2 interfaces—NEVER call Capacitor plugins directly inside UI components.
   - Layer 4 (`src/components/`, `src/pages/`, `src/store/`): React UI and Zustand stores.
2. **One SQL Statement Per `execute()` Call**: `@capgo/capacitor-fast-sql` prepares only the first SQL statement in a string on native Android. NEVER pass semicolon-delimited multi-statement SQL strings to `execute()`. Run multi-statement migrations sequentially inside an explicit transaction or via `executeBatch()`.
3. **Never Route Comics Through the EPUB Engine**: CBZ/CBR/CB7 files MUST use the dedicated `src/engines/comic/` viewer. Archive format MUST always be detected via **magic bytes** (`PK\x03\x04`, `Rar!\x1a\x07`, `7z\xbc\xaf\x27\x1c`), NEVER by trusting the file extension. Non-image archive junk (`__MACOSX/`, `.DS_Store`, `Thumbs.db`, `ComicInfo.xml`) MUST be filtered out before page indexing, and pages MUST be sorted with natural numeric sorting.
4. **Memory-Safe Comic Preloading & Oversized Image Protection**: Keep only `[current - 1, current, current + 1, current + 2]` decoded image Blob URLs alive at any time and explicitly call `URL.revokeObjectURL()` on evicted pages. Never re-encode or mutate original archive bytes—keep raw bytes intact for lossless Lightbox export.
5. **Clutter-Free Reading & Image Immersion**:
   - In-book illustrations MUST render with zero overlaid buttons, badges, or borders.
   - The Full-Screen Image Lightbox MUST open with zero UI chrome visible by default; a single tap toggles minimal controls (Close, Lossless Export, Dimensions).
   - Lossless Export MUST write the **exact original unmodified bytes** from the archive to Android MediaStore (`Pictures/Kanso/`) or browser download—NEVER a canvas screenshot or re-compressed JPEG.
6. **On-Demand Kanji Hints Are Strictly Off By Default**: Never auto-inject synthetic furigana across a chapter or page. Publisher-authored `<ruby>` tags render natively; synthetic Kuromoji hints appear ONLY after explicit user action (word selection or Kanji Hint Tap mode) on the targeted word using surrounding sentence context, and clear immediately on dismiss or page turn.
7. **Strict Spoiler Guard on Series First-Mention Search**: Series-wide "First Mention" queries MUST strictly enforce `(series_index < current_series_index) OR (series_index = current_series_index AND (chapter_index < current_chapter_index OR (chapter_index = current_chapter_index AND char_offset <= current_char_offset)))`. Never leak matches from later chapters or unread future volumes.
8. **Zero Internal Leakage in User-Facing UI**:
   - NEVER display Slice numbers, Phase names, `SPEC.md` references, milestone IDs, or developer placeholders (e.g., `"Slice 4"`, `"Phase 2"`, `"TODO in S7"`) anywhere in user-visible UI text, headers, buttons, tooltips, empty states, or toasts.
   - DO write concise code comments (`// ...`) referencing architectural invariants or slice boundaries where helpful for future sessions.
9. **Web & Android Parity With Graceful Degradation**: Every feature must run cleanly in the desktop web app without crashing if Android-only native hooks (`MANAGE_EXTERNAL_STORAGE`, volume keys, hardware brightness, `ACTION_PROCESS_TEXT`) are unavailable; gracefully fall back to browser equivalents (File System Access API / `<input type="file">`, keyboard shortcuts, CSS dim overlay, in-app translation sheet / clipboard).
10. **Offline, Deterministic Tests**: Automated tests (`vitest`, `playwright`) MUST NEVER hit live internet APIs (Jellyfin servers, DeepL, LibreTranslate, external dictionary URLs) or depend on copyrighted user books. Use small, programmatically generated synthetic fixtures (minimal valid EPUB3 ZIPs, CBZ/RAR/7z test archives, synthetic SQLite dictionary rows, mocked HTTP fetchers).

## Agent Workflow, `devlog/` Automation & Quota Discipline
- **One Vertical Slice at a Time**: Implement strictly ONE slice per turn/cycle matching `ARCHITECTURE.md` §6 and `SPEC.md` §10. Do not prematurely build future slices or perform unrelated refactors.
- **Plan Before Editing**: Before modifying code on any slice (or any non-trivial change touching >3 files, SQLite schema, workers, or Kotlin code), present a concise plan listing files to create/modify, invariants affected, and test coverage, and wait for user confirmation (unless the user explicitly instructed immediate execution).
- **Automatic `devlog/` Recording**:
  - Immediately after the user confirms a slice plan (at the start of implementation), write:
    - `devlog/phase-<P>/slice-<SS>/prompt.md` — the user's slice prompt verbatim (zero-padded slice number, e.g. `slice-01`).
    - `devlog/phase-<P>/slice-<SS>/plan.md` — the confirmed implementation plan.
  - At the end of the slice (right before committing), write:
    - `devlog/phase-<P>/slice-<SS>/done.md` — concise summary of what was implemented, exact files created/modified, automated test & build counts, and concrete run/test/APK instructions.
- **Living Documentation Maintenance**:
  - Update `docs/CODEBASE_MAP.md` (keep concise, <= ~300 lines) whenever new directories, entry points, stores, adapters, or workers are added.
  - Create or update the relevant focused file in `docs/modules/<subsystem>.md` when completing a slice in that subsystem (focus on architecture, contracts, and gotchas—NOT boilerplate listings of every method).
  - Record any non-obvious workaround or tradeoff in `docs/DECISIONS.md`.
  - Keep `README.md` current (feature checklist, setup prerequisites, `./kanso` commands, Android build/install instructions).
- **Single Launch/Test/Build Script (`./kanso`)**:
  - Create `./kanso` (POSIX bash, `chmod +x`) in Slice 01 and keep it updated whenever dev, test, phone live-reload, or APK build steps evolve. Users should never have to juggle multiple terminals to launch or test the app.
- **Definition of Done (Mandatory Before Reporting Completion)**:
  1. Run `./kanso test` (executes `tsc --noEmit`, ESLint, `vitest run` with JUnit output, and Playwright web smoke/E2E tests when UI/routes change).
  2. Run `pnpm build` to verify clean production bundling.
  3. On Slice 01, any slice modifying `android/` or Capacitor plugins/config, and at the end of every Phase, run `./kanso apk` to verify the Android Gradle build compiles cleanly and produce `dist-apk/kanso-debug.apk`. Fix any Gradle/Kotlin/Capacitor errors before finishing.
  4. Fix ALL type errors, lint errors, test failures, and browser console errors.
  5. **Test Integrity**: Never weaken, skip (`it.skip`), or delete assertions to force green tests.

## Git, Commit Signing & Push Protocol (Strict)
- **Branch Policy**: Work directly on `main` (clean linear history). Do NOT create stray feature branches unless explicitly requested by the user.
- **Commit Cadence**: Create exactly ONE clean atomic commit per completed slice (plus `devlog/`, `docs/`, and `README.md` updates included in that slice commit).
- **Commit Message Format (Conventional Commits)**:
  ```text
  <type>(<scope>): <imperative lowercase summary without trailing period>

  - <concise bullet of key deliverable 1>
  - <concise bullet of key deliverable 2>
  - Tests: <X E2E Y passed passed, unit>; Build: <web ok | web + android apk ok>
  ```
  - Allowed `<type>`: `feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `ci`, `build`.
  - Allowed `<scope>`: `slice-01` .. `slice-14`, `foundation`, `android`, `ci`, `docs`.
  - **Trailers**: Do NOT append `Signed-off-by:` or `Co-Authored-By:` lines. Keep commit footers uniform.
- **Commit Signing**: Rely on the user's pre-configured Git SSH commit signing (`commit.gpgsign = true`, `gpg.format = ssh`). Run plain `git commit -m ...`. NEVER pass `--no-gpg-sign` unless the user explicitly approves a temporary fallback; if signing fails (e.g., `ssh-agent` is locked), abort the commit and inform the user immediately.
- **Auto-Push Security Rule**:
  - After committing a completed slice, check `git remote -v`. If an SSH `origin` remote (`git@github.com:...`) is configured, run `git push origin main`.
  - **CI Verification via `gh`:** After pushing, use `gh` to find and watch the GitHub Actions run for the pushed commit (`gh run list --commit "$(git rev-parse HEAD)" --limit 1`, then `gh run watch <run-id> --exit-status`). Confirm all jobs and JUnit check runs pass before reporting completion. If any job fails, inspect it with `gh run view <run-id> --log-failed`, fix the root cause cleanly without weakening tests, update `done.md`, commit (`fix(slice-<SS>): ...`), push, and re-watch until green. Never run `gh auth token` or print credentials.
  - **NEVER** read `~/.ssh/*`, print environment secrets, embed tokens in remote URLs, or ask the user to paste any GitHub PAT/token into chat.
  - If `git push` fails due to network/SSH-agent lock, keep the local commit intact and report the exact failure cleanly so the user can push via terminal or GitHub Desktop.
- **Never Commit**: `node_modules/`, `dist/`, `dist-apk/`, `android/app/build/`, `android/.gradle/`, `*.jks`, `*.keystore`, `keystore.properties`, `*.epub`, `*.cbz`, `*.cbr`, `*.cb7`, `*.db`, `*.sqlite*`, `test-results/`, `playwright-report/`, `coverage/`, `.env*`.

## Mandatory End-of-Slice Handoff Report
Every time you finish a slice, mirror the key details into `devlog/phase-<P>/slice-<SS>/done.md` and end your chat response with a concise, actionable **"What Was Built & How to Run / Verify"** section containing:
1. **What Was Built / Changed**: Concrete user-facing features and key files created/updated (grouped by Core/Engine, UI, Android Native, Docs/CI).
2. **Verification & Git Status**: Exact test pass counts, build/APK status (including exact path to `dist-apk/kanso-debug.apk` if built), commit SHA, signing status, and push status.
3. **How to Run & Verify**: Exact single-script commands (`./kanso web`, `./kanso phone`, `./kanso apk --install`) compatible with `fish` shell on CachyOS, plus a concrete 3–5 step manual walkthrough to verify the new functionality immediately.
