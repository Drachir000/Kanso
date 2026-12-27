# Slice 07: Comic/manga viewer and Lightbox integration

## Context

Comics can be imported since Slice 06, but opening one only shows `ComicDetails` ("Kanso can't show its pages yet"). This slice adds the viewer: four reading modes, a preloader that never holds more than 4 page URLs, wide-page panning and 2-up spreads, exact resume, comic settings, and the existing `ImageLightbox` with the original bytes. It completes Phase 3 and ends with a verified APK.

Out of scope, as you listed: bookmarks, search, series, explorer, dimming, volume keys, brightness, tap-zone UI. No SQLite DDL change.

## Please check these choices

1. **Tap page turns wait about 200 ms.** You asked for double-tap anywhere to open the viewer without turning the page, so a single tap has to wait for a possible second one. The wait ends as soon as a second finger-down is ruled out. Swipes and keys are instant. Side effect: tapping very fast to skip pages opens the viewer.
2. **Comics without usable `ComicInfo.xml` open as Manga RTL.** You can change this default in the sheet. `Manga=Yes` and `YesAndRightToLeft` give Manga RTL. `No` only rules out Manga RTL and then gives Comic LTR.
3. **More than 4 pages visible at once in Webtoon.** This only happens with very flat strips. Then exactly the visible pages are loaded instead of leaving holes. In every other case the limit of 4 is hard. 2-up holds at most 6 (previous, current and next spread).
4. **Own store for comics.** You named `reader-store.ts`. I propose `store/comic-store.ts`, because the two readers share only about five fields, and this keeps comics visibly away from the EPUB engine. `reader-store` keeps its guard and refuses comics.
5. **The `X / N` footer only shows where it covers no art**, for example below a fitted page in portrait. In Webtoon and at full height, the page number is in the HUD only.

## Design

### Page sizes are known before anything is decoded
Pairing, webtoon placeholders and exact resume all need every page's aspect ratio. The worker reads it from the image header while listing the archive (new `core/image-size.ts`: PNG, JPEG, WebP, GIF, AVIF). `ComicPageEntry` gets `width` and `height`, or null if unreadable. Unknown pages use 2:3, and the decoded size corrects any page (e.g. EXIF rotation) without moving the reader.

### One native scroller for all four modes
All slots lie in one scroll container with exact sizes from pure layout math. Only pages in the window have an `<img>`.

| Mode | Axis | Snap |
| --- | --- | --- |
| Manga RTL | x, `direction: rtl` | one slot per swipe (`scroll-snap-stop: always`) |
| Comic LTR | x | same |
| Vertical Paginated | y | same |
| Webtoon | y | none, whole-pixel heights, zero gap, column at most 800 px wide |

- A wide page at fit-height is a slot longer than the screen. The browser pans inside it, then snaps to the next page. It starts at the right edge in RTL and the left in LTR.
- Tap or key "next" on a wide page shows its second half first, then turns. Going back lands on its end.
- Overflow across the reading axis (fit-width, or wide pages in Vertical) scrolls inside the slot.
- 2-up applies in the two horizontal modes when the window is wider than high. Wide pages stay alone, and so does the cover with `coverSolo`.
- **Main risk:** Chromium's snapping with slots longer than the screen, especially backwards. I test this first, in Chromium and on the Pixel. Fallback: settle on `scrollend` with the same math.

### Preloader (`engines/comic/preloader.ts`)
- `planPreload()` (pure) returns `wanted` in priority order (`i, i+1, i+2, i-1`) and `evict`.
- `show(visible)`: publish the new state, revoke evicted URLs, then load one page at a time, always the most urgent one *now*. A scrub over 300 pages wastes at most the page in flight.
- After extracting and after decoding, a page nobody wants any more is dropped and its URL revoked. A page already in flight is never requested twice.
- `getRawPageForLightbox(i)` extracts from the archive again, so it can never return a display copy.
- `destroy()` revokes everything and closes the archive. Late results are discarded.
- `decodeForDisplay()` currently holds a second, temporary URL for CMYK images. It will release it first, so the limit holds there too.

### Tall webtoon strips (ADR 027)
Shrinking 800 x 20000 px to 4096 px would leave it 164 px wide, and one URL per tile would break the limit of 4. Instead, the strip is laid out in columns on **one** copy of at most 4096 x 4096 px, and the page shows those columns stacked. This is an opt-in option of `decodeForDisplay()`; its present behaviour and tests stay.

### Large files on Android
- Capacitor serves local files without `Content-Length`, so `arrayBuffer()` grows by copying. `android-fs.ts` will `stat` the file and stream it into one buffer of the right size.
- The viewer opens archives with `transfer: true`, so there is no second copy in the page. The archive itself stays in memory; that is a documented limit.

### Progress
- `ProgressUpdate` becomes either an ebook or a comic position. `saveProgress` also writes `page_index`. `ProgressSaver` and its flush on hide are reused.
- Position = page at the leading edge plus the fraction of that page. At the very end it is the last page. Percent uses the last visible page, so the end is always 100 %.
- Opening, resizing, rotating and changing settings restore the position and never save it. Only reader movement saves.

### Gestures and keys
- Pointer events: up to 10 px drift, up to 500 ms, not while a webtoon is moving. `detectPinch` moves out of `engines/epub` to `engines/pinch.ts` and both engines use it.
- Webtoon: the centre toggles the HUD, other zones do nothing, Up/Down scroll natively, Left/Right move by 90 % of the screen.
- Taps and swipes hide the HUD; the scrubber keeps it open.

### Settings (`app_settings` only)
- `preset:comic`: `readingMode`, `fitMode`, `spreadMode`, `coverSolo`, `wideSpreadBehavior`, `background`. Zod repairs single broken fields.
- `comicReadingModes`: `{ [bookId]: mode }` for the per-book choice, removed with the book. `books.writing_mode` cannot store Vertical or Webtoon under its CHECK.
- Order: per-book choice, then `ComicInfo`, then the preset.
- Sheet tabs for comics: **Reading Mode** (this comic incl. "Auto · …", default for others), **Page Layout** (fit, spreads, cover, wide pages, background, reset), **Theme**. Options without effect in Webtoon are disabled with a hint.

### HUD and safe areas
- `ReaderHud` becomes a frame with slots. Comics get Back, title, settings, `Page X / N` (`Pages 2–3 / N` in 2-up) and a page slider that is mirrored in RTL. No table of contents.
- Paged art keeps clear of the camera cutout; Webtoon runs edge to edge. The HUD is an overlay and never changes the size.
- A page that cannot be shown displays a short message in its place.

## Files

**New**
- `src/core/`: `comic-settings.ts`, `comic-layout.ts` (pairing, sizes, position, step), `preload-window.ts`, `image-size.ts`, `display-copy.ts`
- `src/engines/`: `comic/preloader.ts`, `pinch.ts`
- `src/store/comic-store.ts`
- `src/components/reader/`: `EbookReader.tsx`, `ComicReader.tsx`, `ComicViewport.tsx`, `comic-gestures.ts`, `settings/ComicModeTab.tsx`, `settings/ComicLayoutTab.tsx`
- Tests: `tests/e2e/comic-reader.spec.ts`, `tests/e2e/comic-helpers.ts`, and one unit test file per new core module, plus preloader and store

**Changed**
- Core: `tap-zones.ts` (four comic modes, action `none`), `comic-info.ts` (`isManga`), `types.ts`, `typography.ts` (comment on `comic`)
- Worker: `archive-messages.ts`, `archive-reader.ts`, `zip-reader.ts`, `libarchive-reader.ts`, `unrar-reader.ts` (read up to 64 KB of header instead of 16 bytes)
- Engine, adapter, services: `image-decoder.ts`, `section-gestures.ts`, `android-fs.ts`, `progress-service.ts`, `settings-service.ts`
- Stores: `settings-store.ts`, `library-store.ts` (forget the mode of a removed book), `reader-store.ts` (phase `comic` removed)
- UI: `ReaderPage.tsx` (picks the reader by format), `ReaderHud.tsx`, `SettingsSheet.tsx`, `ChoiceGroup.tsx` (five options)
- `playwright.config.ts` (new spec also runs on the production bundle), fixtures `synthetic-comic.ts` and `png.ts` (faster, same bytes)

**Removed**: `ComicDetails.tsx`

No Kotlin change is expected.

## Order of work

1. Write `devlog/phase-3/slice-07/prompt.md` (verbatim) and `plan.md`.
2. Test the snapping risk in Chromium and on the Pixel.
3. Core modules with unit tests, then worker sizes, decoder and preloader.
4. Settings, progress, store.
5. Viewport, gestures, HUD, sheet, Lightbox.
6. E2E tests, device check, docs, commit.

## Tests

**Fixture**: 12 numbered pages, each with its own width. One wide page, one page of 2900 x 4200 px with a metadata chunk, `ComicInfo.xml` as RTL or LTR. Also one strip of 400 x 9000 px, and the RAR/7z fixtures of Slice 06.

**Vitest**
- Window: at most 4 for turns both ways, scrubs, jumps and both ends; exact eviction list; 2-up at most 6.
- Preloader: revocations equal evictions, 0 URLs after `destroy()`, also with loads in flight; no duplicate loads; raw bytes match by SHA-256.
- Pairing: portrait and wide, `coverSolo` on and off, wide page alone, RTL and LTR order.
- Position and step: round trip in every mode, wide-page halves, end of a webtoon.
- Tap zones in 4 modes; image sizes per format; strip columns.
- `preset:comic`: repair, defaults, never touches the two EPUB presets.
- Progress: `page_index`, `scroll_fraction`, `percent`, `read_status`, restart, nothing saved on open.
- Two existing tests describe the old placeholder (`reader-store`: phase `comic`; `comic-library.spec`: details page). I replace them with stricter ones: comics open in the viewer and never reach foliate. No other assertion is loosened.

**Playwright** (dev server and production bundle)
- All four modes by tap and key; swipes; discrete vertical steps.
- Webtoon: no gap between pages, reload restores page and scroll position.
- URLs: peak of 4 from page 1 to 10 and on a jump; none left in the library except its covers.
- Wide page: pans in portrait from the correct edge, then turns; 2-up on desktop with cover and wide page alone.
- Double tap and pinch on the oversized page: nothing but the image; one tap, Lossless Export, SHA-256 equals the archive entry; the same page and HUD state afterwards.
- 7z and RAR comics show every page; "Continue Reading" resumes the exact page; settings persist per book and as default.

## Documentation

`CODEBASE_MAP.md`, `modules/comic-engine.md`, `modules/android-native.md` (streamed reading), `DECISIONS.md` (native scroller, sizes from headers, strip columns replacing the open part of 027, tap delay, per-book mode in settings), `ARCHITECTURE.md` file tree, `SPEC.md` (§3 setting keys, §6 strip rule), `README.md` (viewer done, Phase 3 complete).

## Verification

1. `./kanso test`, then `pnpm build`.
2. `./kanso apk`; list the APK to confirm `libarchive-*.wasm`, `unrar-*.wasm` and `archive.worker-*.js`.
3. On the connected Pixel 10 Pro, installed with `adb install -r` so your library stays:
   - 7z and RAR comics open (WASM works inside the APK).
   - A synthetic comic of about 400 MB opens and pages through; memory measured before and after.
   - An oversized page and a tall strip are not blank, in the page and in the Lightbox. If the Lightbox is blank, it shows a display copy but still exports the original.
   - Lossless Export matches by SHA-256; force-stop resumes the exact page; the HUD does not move the art.
   - Afterwards I remove only my test comics and exported images.
4. `done.md`, then one signed commit `feat(slice-07): …` without trailers (AGENTS.md overrides the default co-author line), pushed to `origin main`. If signing or the push fails, I stop and report it.
