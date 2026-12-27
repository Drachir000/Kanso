# Phase 1 / Slice 02: Core EPUB3 Reader, CFI Persistence & Basic Library

## Context

The app starts, stores data and has themes, but cannot open a book. This slice adds import, a library, an EPUB reader and exact resume, on web and Android, and closes Phase 1. Later slices (03–05, 08) extend the engine wrapper built here, so its shape matters.

## What I found that shapes the plan

I read the foliate-js source and ran it in memory in headless Chromium, jsdom and Vite. The project is untouched.

| Finding | Consequence |
| --- | --- |
| npm's `foliate-js@1.0.1` was published by an unrelated account from a commit that is not in the upstream repo, and it is older than upstream | Pin the author's git commit `78914aef4466eb960965702401634c2cb348e9b1` |
| `vite build` **fails** on foliate's `pdf.js` | Remove the PDF branch with a small pnpm patch. What remains is about 147 kB of JavaScript, loaded on demand |
| foliate runs book pages same-origin with `allow-scripts`. **A script inside my test EPUB really ran.** On Android, Capacitor's native bridge is exposed to same-origin frames | Remove `allow-scripts` in the patch. Verified in Chromium: script blocked, clicks and keys still arrive |
| The same attribute logs a browser warning for every chapter | Also fixed by the patch; our E2E tests fail on any warning |
| On open, foliate first reports the **start of the chapter**, then the restored position | This is the "0% overwrites progress" race. See "CFI safety" |
| A saved CFI restored to the identical CFI and text; 30 page round trips showed no drift | Store foliate's CFI unchanged |
| A jump made while a page turn is running is **silently dropped** | The wrapper queues navigation |
| A CFI pointing to a missing chapter gives a **blank page** | The wrapper detects it and falls back |
| Closing right after a chapter loads throws uncaught errors | Null guards in the patch, plus a "destroyed" check after every await |
| Swipes work natively, across chapters too, and cause no click | No custom swipe code needed |

## Engine: `src/engines/epub/`

- **Dependency**: `foliate-js` as a git dependency on the commit above, plus `patches/foliate-js.patch`. The patch does three things: no `allow-scripts` (`paginator.js`, `fixed-layout.js`), no PDF/CBZ branches in `view.js` (this also enforces "comics never go through the EPUB engine"), and null guards on teardown.
  - The first step is to prove that pnpm patches a git dependency, including with `--frozen-lockfile`. If not, I copy the needed upstream files plus licence into `vendor/foliate-js/` and record that in the ADR.
- `foliate-js.d.ts`: types for the small part we use.
- `foliate-wrapper.ts`: class `FoliateWrapper(host)`
  - `open(bytes, filename, initialCfi?)`, `next()`, `prev()`, `goTo(cfi | href | chapterIndex)`, `goToFraction(0..1)` (scrubber), `getToc()`, `getMetadata()`, `setStyles(css)`, `destroy()`
  - `onRelocate`, `onTap`, `onKeydown`, `onExternalLink`; each returns an unsubscribe function
  - `RelocateEvent`: `{ cfi, chapterIndex, chapterTitle, fraction, percent }` as you specified, plus `chapterFraction`, `tocItemId` and `reason`
  - `destroy()` also calls the book's own `destroy()`, which foliate does not do by itself; otherwise object URLs leak.
- `section-gestures.ts`: attaches to each loaded chapter document and to the margins around it. It converts coordinates out of the page-wide iframe and ignores links, form/media elements, drags (>10 px), long presses, and clicks that make or dismiss a text selection.
- `book-metadata.ts`: `readBookMetadata(bytes, filename)` for import, using foliate's parser without rendering.
- `style-injector.ts`: minimal. It only applies the current theme's background, text and link colours, because black text on the OLED theme would be unreadable. Typography stays in the later slice.

### CFI safety (no 0% overwrite)

1. While opening, the wrapper swallows all position events, then emits exactly one with `reason: 'open'`.
2. `anchor` events (re-layout after rotation, font or image load) are never forwarded, so rotating cannot shift the saved place.
3. The reader store **never saves an `open` event**. Only real navigation writes progress.
4. An unusable CFI falls back to its chapter, then to the start. The stored value stays until the user moves.

## Layer 1: `src/core/`

- `tap-zones.ts`: `TapZoneConfig { sideFraction, actions: { left, center, right } }`, `resolveTapAction(x, width, config)`. RTL later is just another `actions` record.
- `book-text.ts`: `normalizeSortTitle` (NFKC, lower case, leading English/German article by language), title/author/language from foliate's mixed shapes, file-name fallback
- `book-format.ts`: format from content first, extension second. Comics are rejected with a clear message.
- `hex.ts` (`toHex`), `reading-progress.ts` (`clampPercent`, `readStatusFor`)
- `types.ts`: `AppSettings.libraryView: 'grid' | 'list'`

## Layer 2: one addition to a contract

`NativeHooksAdapter.onAppHidden(listener): Promise<() => void>`. Web: `visibilitychange` (hidden) and `pagehide`. Android: those plus Capacitor `appStateChange`. Services may not import Capacitor, so this has to live here. I update `SPEC.md` §4 first. **The SQLite schema is unchanged.**

## Layer 3: `src/services/`

- `library-service.ts`: `importBookFiles`, `listBooks`, `getBookById`, `deleteBook`, `loadBookBytes`, `loadCoverObjectUrl`
  - Files are imported one after another, so picking the same file twice yields one `duplicate`. Each file returns `imported`, `duplicate` or `failed`; one bad file does not stop the others.
  - Import writes files first, then the row, and removes the files if the insert fails. Delete removes the row first, then the files.
- `progress-service.ts`: `getProgress`, `markOpened`, `saveProgress`, and `ProgressSaver` (400 ms debounce, `flush()`, flush on `onAppHidden`)
  - `percent` is 0–100, `scroll_fraction` is the position within the chapter (0–1).
  - Status follows percent: `finished` from 99, `reading` above 0. It goes back to `reading` if you page back, so an accidental jump to the end does no harm.
  - The two writes are separate single statements, **deliberately without a transaction**: when a page is closing, a `BEGIN` whose `COMMIT` never arrives would lose the position. The `progress` row goes first, and it alone is enough to resume.
- `system-service.ts`: immersive mode for the UI

## Layer 4

**Stores**: `library-store.ts` (books, import state, view mode, remove), `reader-store.ts` (book, position, TOC, HUD, drawer; owns the `ProgressSaver`), `ui-store.ts` (adds route `#/read/<id>`, toasts, and "Back closes the open panel first").

**Library**: `LibraryPage`, `BookCard`, `BookGrid`, `BookCover` (generated typographic cover as fallback, object URL revoked on unmount), `ContinueReading`, `BookActionsDialog` (⋮ button, right click or long press → remove → confirm), `Toast`, `Modal` (native `<dialog>`).

**Reader**: `ReaderPage`, `EpubViewport`, `ReaderHud`, `TocPanel`
- Tap left/right turns the page and hides the HUD; centre toggles it. Left/Right arrow keys and swipe also turn pages. The 300 ms slide is off with "reduce motion".
- The HUD **overlays** the page and never resizes it. A fixed footer band, at least as tall as Android's navigation bar, holds the ambient percentage. Text is never covered, and showing the system bars does not re-paginate.
- The scrubber previews while dragging and jumps on release.
- Reloading inside a book reopens it at the same place. A missing or unreadable book shows a message with a way back.
- Only `http(s)` and `mailto` links open externally; `javascript:` links do nothing.

## Choices you may want to veto

1. **Immersive mode only on Android.** The web adapter would switch the desktop browser in and out of fullscreen on every centre click.
2. **Finished books leave "Continue Reading"** but stay in the library.
3. `books.writing_mode` stays `auto`. The detected hint is returned by `getMetadata()`; storing it would look like a manual override to the next slice.
4. MOBI, AZW3 and FB2 are accepted, but only EPUB is tested, and I will say so in the report.
5. Not blocked for now: images a book loads from the internet. Recorded as an open point in `docs/DECISIONS.md`.

## Tests

**Fixture** `tests/fixtures/synthetic-epub.ts`: pure code, small ZIP writer on `node:zlib`, no new dependency. Builds an EPUB3 with `mimetype` stored first, OPF, nested `nav.xhtml`, a tiny PNG cover and 5 chapters with numbered paragraphs, so tests can check the exact page. Options: no cover, EPUB2/NCX, language, a script in a chapter, extra links.

**Vitest**
- `tap-zones.test.ts`: boundaries in portrait and landscape, custom config
- `library-service.test.ts`: metadata, byte-identical cover, row, stored files, duplicate (also within one pick), broken file, clean-up after a failed insert, `deleteBook` including cascade
- `progress-service.test.ts`: upsert, status transitions, debounce, `flush()`, flush when hidden, persistence across a reopened on-disk database (reuses `tests/helpers/node-file-database.ts`)
- `reader-store.test.ts`: an `open` event never writes progress
- Small tests for the other core helpers
- Extended: `settings`, `app`, `native-hooks`, `eslint-boundaries` (UI may not import `foliate-js`). Expected values grow with the new setting; no assertion is removed.

**Playwright**
- `library.spec.ts`: import through the file picker, grid and list with title/author/cover, view mode after reload, duplicate message, remove with confirmation
- `reader.spec.ts` (dev server **and** production bundle): Chapter 1 text, HUD, TOC jump to Chapter 3, progress changes, **full reload → same CFI and same first visible paragraph**, then again through "Continue Reading"; arrow keys, touch swipe, link and text selection do not turn the page
- `epub-engine.spec.ts`: book scripts never run, broken CFI falls back, a jump during a page turn arrives, closing during load is clean, no leaked object URLs, rotation keeps the CFI

## Order of work

1. After approval: `devlog/phase-1/slice-02/prompt.md` (verbatim) and `plan.md`
2. Dependency + patch proof, fixture, core helpers
3. Engine with `epub-engine.spec.ts`
4. Adapter method, services, stores
5. Library UI, reader UI, remaining E2E tests
6. Docs: new `docs/modules/epub-engine.md`; update `CODEBASE_MAP.md`, `DECISIONS.md` (git pin and patch, no scripts in books, progress without transaction, immersive on Android only), `README.md`, `SPEC.md` §1 and §4, the `ARCHITECTURE.md` tree

## Verification

1. `./kanso test`, `pnpm build`, `./kanso apk` all clean
2. **On your connected Pixel 10 Pro**: `./kanso apk --install` replaces the installed debug build and keeps its data. I copy one synthetic EPUB to Downloads, then check import, taps, swipe, HUD without re-pagination, cutout and gesture bar, Back closing the drawer, and resume after a force stop. Afterwards I remove the test book and file. Anything I cannot check there is reported as unchecked.
3. I measure what happens when the page is reloaded within the 400 ms debounce, and report the result.
4. `done.md`, then one SSH-signed commit `feat(slice-02): …` without trailers, pushed to `origin main`
