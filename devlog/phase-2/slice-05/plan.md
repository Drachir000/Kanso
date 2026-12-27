# Slice 05: Full-screen image lightbox and lossless export

## Context

Tapping an illustration today turns the page or toggles the controls, and there is no way to enlarge or save it.
This slice adds a zero-chrome full-screen viewer and an export that writes the exact bytes from the book. It
closes Phase 2. The viewer takes a format-agnostic payload, so the comic viewer (Slice 07) can reuse it.

## Choices (all confirmed by the user)

1. **Fixed-layout books: taps keep turning pages, only pinching opens the viewer.** This departs from "tapping
   opens the lightbox". In picture books and manga EPUBs every page *is* one image, so tapping could never turn
   a page or show the controls. `VISION.md` treats comic pages the same way. Known limit: no way to open
   these images with a mouse.
2. **Images shown smaller than 48 px on either side count as text.** Japanese books use tiny images for rare
   characters (gaiji), and ornaments separate scenes. Tapping those keeps turning pages.
3. **Links win over images.** Tapping a linked image follows the link. Pinching it opens the viewer.
4. **`exportImageToGallery` takes `{ cachePath, filename, mimeType }` instead of base64**, not as an overload.
   One path is enough. (Capacitor 9 sends plugin calls as in-process web messages, not through Binder, so
   `TransactionTooLargeException` would not occur. A 20 MB image would still be copied several times as a 27 MB
   string, so the file handoff is right anyway. The docs will give this reason.)
5. **Android 8 and 9**: export fails with a message, because it would need the legacy storage permission.

## How it works

**Finding the original file.** foliate-js replaces every `src` with a `blob:` URL, so the shown chapter no longer
knows the path. The extractor parses the untouched chapter again (`section.createDocument()`), takes the image at
the same position among all `img, image` elements, and resolves its `src` / `href` / `xlink:href` with
`section.resolveHref()`. That is the function foliate-js itself uses, so `../` and URL encoding always match what
is on screen. `book.loadBlob(path)` then returns the unpacked entry. Books without archive paths (MOBI, FB2) and
`data:` images are read from their URL, which also holds the original bytes. No canvas anywhere.

**foliate-js gap.** It ignores `<svg><image href>` without the `xlink:` prefix, so such images do not show at all.
One more line in `patches/foliate-js@0.0.0.patch` fixes that.

**Taps and pinches.** `detectTaps()` also passes the element, so links, drags and text selection keep their rules.
A new `detectPinch()` fires once two fingers spread on an illustration. It then swallows further finger movement but
lets `touchend` through, so foliate-js snaps back to the same page instead of staying shifted.

**Viewer state.** `ui-store` gets `lightbox: ImageFile | null` and the panel `{ kind: 'lightbox' }`. Only the marker
goes into the browser history, never the bytes. So Back, Escape and swipe all close it the same way as other
panels. After a reload or Forward, a marker without an image is ignored.

**Viewer.** `Modal` gets a `fullscreen` placement (focus, Escape and inert page come for free).
- One full-size button holds the image and receives all gestures. It also makes the viewer usable by keyboard and
  TalkBack.
- Gestures use Pointer Events and write `transform` straight to the element, not through React state.
  `will-change` is set only during a gesture, because Chromium would otherwise keep zoomed images blurry.
- The mouse wheel zooms around the cursor, clamped to 1x-8x by `lightbox-transform.ts`. It lives in
  `lightbox-gestures.ts`, next to double-click and dragging. (Added by the user when approving the plan.)
- A single tap waits 300 ms for a second one. Taps right after opening are ignored, so double-tapping the inline
  image does not show the toolbar.
- At 1x the image fits inside the safe area. Zoomed in, it uses the whole screen.
- The toast is rendered inside the dialog while it is open, since a modal dialog covers everything else.
- The system bars stay hidden while the viewer is open. No resize, so no change of pages.

**Android export.** Bytes go to a uniquely named cache file in 3 MB chunks, Kotlin streams that file into MediaStore
(`IS_PENDING` 1, copy, 0; the row is deleted if anything fails), and TypeScript deletes the cache file in `finally`.
MediaStore renames duplicates itself, but gives up after about 32. Then Kotlin retries once with a timestamp in the
name, since many books call their images `image1.jpg`.

## Files

**Core (new)**
- `magic-bytes.ts`: signature table and `detectImageFormat()`. Slice 06 adds archive rows.
- `image-file.ts`: `ImageFile` type, clean file name with an extension that fits the content, "2.4 MB" formatting.
- `lightbox-transform.ts`: scale clamping, fit size, zoom around a point, pan clamping, double-tap toggle, dismiss
  thresholds.

**Engine**
- New `image-extractor.ts`: `illustrationAt()`, `extractImage()` (bytes, name, type, pixel size).
- `section-gestures.ts` (element in taps, `detectPinch`), `foliate-wrapper.ts` (`onImageActivate`; chapter index from
  the `load` event, because the fixed-layout renderer does not report it), `foliate-js.d.ts`, the patch and lockfile.

**Adapters and Android**
- New `src/adapters/chunked-write.ts`, taken out of `android-fs.ts`, which then uses it too.
- `android-native.ts`, `kanso-native.ts`, `KansoNativePlugin.kt`.
- `web-native.ts` already downloads the exact bytes. Its URL is freed after 10 s instead of 60 s.
- `proguard-rules.pro` already covers the plugin. Checked with a release build, not changed.

**Services, store, UI**
- New `services/media-service.ts` (`exportImage()`), `components/lightbox/ImageLightbox.tsx`,
  `components/lightbox/lightbox-gestures.ts`.
- `ui-store.ts`, `reader-store.ts` (opens the viewer, or a toast if the image is unreadable), `App.tsx`,
  `ReaderPage.tsx` (immersive mode), `Modal.tsx`.
- Reused: `IconButton`, `Toast`, `themeVariables()` with the OLED theme for the toolbar.

**Docs**: `SPEC.md` §5, `ARCHITECTURE.md` file tree, `CODEBASE_MAP.md`, `modules/epub-engine.md`, new
`modules/android-native.md`, `DECISIONS.md` 019 to 021, `README.md`, `devlog/phase-2/slice-05/`.

## Tests

**Fixtures**: `png.ts` gets patterned images with a metadata chunk, which any re-encoding would lose.
`synthetic-epub.ts` gets an `images` option and `ILLUSTRATED_BOOK` with exact bytes and SHA-256: a PNG through
`../images/`, a small JPEG in `<svg><image>`, a linked image and a tiny inline one.

**Vitest**
- `magic-bytes`, `image-file`, `lightbox-transform`.
- `image-extractor`: SHA-256 identity for `../`, encoded paths, both SVG forms, wrong extension, missing file.
- `web-native`: exact bytes, URL freed. The existing web tests move there from `native-hooks.test.ts`.
- `native-hooks`: chunks joined equal the original, cache file deleted on success and failure.
- `ui-store` and `reader-store`: Back, stale marker, failure toast.

**Playwright** (`lightbox.spec.ts`, on the dev server and the production bundle)
- The full flow from your prompt, including the SHA-256 of the downloaded file.
- Same CFI and hidden controls afterwards in paginated, scrolled and vertical books. Arrow keys do nothing meanwhile.
- Real touch: pinch on the page opens; in the viewer it zooms around the fingers, stops at 8x, and closes when
  pinched below 1x or swiped down.
- Links, tiny images, text selection and fixed-layout books behave as described above.
- Mouse wheel: zooms around the cursor, stops at 8x and at 1x, and never closes the viewer.
- Closing with Close, Escape and Back. No object URLs left.

## Verification

1. `./kanso test`, then `pnpm build`.
2. `./kanso apk`, plus `:app:assembleRelease` to confirm that R8 keeps `exportImageToGallery`.
3. On the connected Pixel 10 Pro (Android 17), with a synthetic book:
   - Install with `adb install -r`, which keeps your library.
   - Export a PNG of more than 10 MB twice. Pull both files and compare their SHA-256 with the original.
   - Check that the second one got its own name, that no cache file is left, and that gestures feel right.
   - Delete the test book and only the images this test created.
4. `done.md`, one signed commit `feat(slice-05): …` on `main` without trailers, push to `origin main`.

After approval, the first step is saving `prompt.md` and `plan.md` to `devlog/phase-2/slice-05/`.
