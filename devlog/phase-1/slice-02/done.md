# Phase 1 / Slice 02: Done

## What was built

**Core and engine**
- `src/core/`: tap zones, ebook format detection, metadata text clean-up, progress helpers, hex
- `src/engines/epub/`: `FoliateWrapper` around foliate-js, tap detection, metadata and cover reading,
  theme colours inside the book
- `src/services/`: `library-service.ts` (import, duplicates, delete), `progress-service.ts` (saving in
  time), `system-service.ts` (Android system bars)
- `NativeHooksAdapter.onAppHidden()` for the last chance to save

**UI**
- Library: import with feedback, grid and list, Continue Reading, generated covers, removal with
  confirmation
- Reader: taps, swipes, arrow keys, translucent controls, slider, percentage line, nested table of
  contents, exact resume
- `library-store.ts`, `reader-store.ts`; `ui-store.ts` now also holds the reader page, panels and toasts

**Tooling and docs**
- foliate-js pinned to a commit of the author's repository, with `patches/foliate-js@0.0.0.patch`
- ESLint: foliate-js may only be imported in `src/engines/epub`
- `tests/fixtures/`: EPUB 2/3, ZIP and PNG files built in memory
- New `docs/modules/epub-engine.md`, decisions 008 to 012, updated map, README, `ARCHITECTURE.md`,
  `SPEC.md` §1 and §4. The database schema is unchanged.

## Differences from the plan

- The plan said that layout events from foliate-js are never forwarded. That was wrong: right after a
  chapter opens, foliate-js sometimes miscounts its pages and corrects itself that way. Those
  corrections are now passed on. Events after a rotation are still ignored.
- foliate-js also left object URLs behind when a book was closed while a chapter loaded. Fixed in the
  wrapper.

## Verification

| Check | Result |
| --- | --- |
| Vitest | 201 passed, 0 skipped |
| Playwright (Chromium) | 53 passed, 0 skipped (36 on the dev server, 17 on the built bundle) |
| `pnpm build` | ok |
| `./kanso apk` | ok, `dist-apk/kanso-debug.apk` (13 MB) |
| Leaving within the 400 ms save delay (Chromium) | 16 of 16 positions kept |

On a Pixel 10 Pro (Android 17), through USB debugging with the screen locked:
- Import works, the cover is shown, the stored file is identical, duplicates are recognised
- Book and list view survive a forced stop
- After three page turns and a forced stop, Continue Reading opens the same position (16 %)
- The controls open without moving the text
- Removing the book deletes its files. The test book is gone from the phone.

Firefox 162, production build: import, tap, arrow key, controls, same position after a reload.

**Not verified**
- On the phone's screen, because it was locked: the look of the app, touches and swipes with a finger,
  page animation, hiding of the system bars, the Back gesture, selecting text by long press, the file
  picker, opening web links.
- MOBI, AZW3 and FB2 files. They are accepted, but no test covers them.

**Known limits**
- A double-click near the left or right edge turns the page instead of selecting a word. Dragging works.
- Images that a book loads from the internet are not blocked.

## Follow-up: failed CI run on `2a5b149`

`reader.spec.ts` › "uses the colours of the theme inside the book" failed once on GitHub Actions with
`Cannot destructure property 'style' of 'el' as it is null`.

- **Cause**: foliate-js treats a chapter as current while its iframe is still loading. For a moment,
  that document has no `<html>`. A resize event in that moment laid out the empty document. On two CPU
  cores, the error appeared exactly as often as such a document was seen, and never otherwise.
- **Fix**: the patch makes a chapter's document available only after it has loaded. This also covers
  dark-mode switches, style changes and touches in that moment.
- **Also found and fixed**: closing a book during a swipe caused uncaught errors, and closing it during
  a page turn into the next chapter left one object URL behind.
- **Tests**: two new engine tests force these moments every time. Both failed before the fix.

| Check after the fix | Result |
| --- | --- |
| Vitest | 201 passed, 0 skipped |
| Playwright (Chromium) | 55 passed, 0 skipped (38 on the dev server, 17 on the built bundle) |
| The failing test, repeated | 20 of 20 passed |
| Engine and reader tests on two cores, 3 times each | 72 of 72 passed |
| `pnpm build`, clean install with the new patch | ok |

The APK was not rebuilt, since no Android files changed. The one on the phone does not have this fix yet.

## Run it

```sh
./kanso web              # http://127.0.0.1:5173
./kanso phone            # live reload on the phone
./kanso apk --install    # standalone app on the phone
./kanso test
```
