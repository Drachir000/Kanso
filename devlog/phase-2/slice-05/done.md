# Slice 05: Full-screen image lightbox and lossless export

## What was built

- Tapping an illustration in a book, or spreading two fingers on it, shows it on a black screen without anything
  around it. The page stays where it was.
- Pinch, double tap and mouse wheel zoom from 1x to 8x around the finger or cursor. Dragging moves the image.
- One tap shows the controls: Close, Lossless Export, size in pixels, format and file size.
- It closes with a swipe down, by pinching it together, with Escape, Back or the Close button.
- Lossless Export writes the exact bytes from the book to `Pictures/Kanso` on Android, or downloads them.

## Choices

- Fixed-layout books: taps keep turning pages, only pinching opens the viewer. No way with a mouse.
- Images below 48 px count as text. Links win over images when tapped, but not when pinched.
- `exportImageToGallery` takes a file in the cache instead of base64.
- Android 8 and 9: saving fails with a message, because it would need the permission for the whole storage.

## Files

- **Core**: `magic-bytes.ts`, `image-file.ts`, `lightbox-transform.ts` (new)
- **Engine**: `image-extractor.ts` (new), `section-gestures.ts`, `foliate-wrapper.ts`, `foliate-js.d.ts`,
  `patches/foliate-js@0.0.0.patch` (SVG images with a plain `href`)
- **Adapters**: `chunked-write.ts` (new), `android-fs.ts`, `android-native.ts`, `kanso-native.ts`, `web-native.ts`
- **Android**: `KansoNativePlugin.kt`
- **Services, store, UI**: `media-service.ts`, `components/lightbox/` (new), `ui-store.ts`, `reader-store.ts`,
  `Modal.tsx`, `App.tsx`, `ReaderPage.tsx`
- **Docs**: `modules/android-native.md` (new), `modules/epub-engine.md`, `CODEBASE_MAP.md`, `DECISIONS.md` (008,
  019 to 021), `SPEC.md`, `ARCHITECTURE.md`, `README.md`

## Verification

- `./kanso test`: type check, lint, 457 unit tests, 150 browser tests
- `pnpm build` and `./kanso apk`: `dist-apk/kanso-debug.apk`
- `:app:assembleRelease`: R8 keeps `exportImageToGallery`. No storage permission in the manifest.
- Pixel 10 Pro, Android 17, through the interface of the app, with a synthetic book:
  - A PNG of 18 MB, exported four times: every file has the SHA-256 of the original. About 3 seconds each.
  - Equal names become `name (1).png` and so on. After 32 of them, the time is added.
  - No cache file stays behind, and a failed export leaves no entry in the gallery.
  - The test book and all test images were removed again.
- **Not checked on the phone**: how the gestures feel. It was locked, so nothing was visible. Browser tests cover them
  with real touch events in Chromium.

## Found while testing

- Chromium leaves out the click of the first tap after a flick, so a double tap did not zoom out. Taps now come from
  `pointerup`.
- Chromium keeps a text selection when an image is tapped, so the image could not be opened any more. The tap now
  removes the selection.
- MediaStore gives up after 32 equal names when the image is published, not when the entry is created. The first
  version only handled the latter.
- `reading-modes.spec.ts` failed now and then, also before this slice: `choose()` did not wait until the pages were
  built again. Now it does.

## Run and check

```sh
./kanso web              # http://127.0.0.1:5173
./kanso apk --install    # build, install and start on the phone
./kanso test
```

1. Open a book with illustrations and tap one. Only the image is visible, on black.
2. Zoom with two fingers, a double tap or the mouse wheel, and drag the image around.
3. Tap once, then "Lossless Export". The message says where the file is.
4. Swipe down. The book is on the same page as before.
