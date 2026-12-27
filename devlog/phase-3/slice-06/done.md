# Slice 06: Magic-byte archive engine and WASM worker

## What was built

- "Import book" takes CBZ, CBR and CB7 files. The content decides, not the file ending: a ZIP named `.cbr` is stored as `cbz`.
- Comics appear in the library with cover, title, author, format and number of pages. Title, author, language and the
  choice of the cover come from `ComicInfo.xml` if there is one.
- Opening a comic shows its details and says that Kanso cannot show its pages yet.
- Clear messages for archives with a password, without images, too large or damaged.
- `ComicArchive`, `decodeForDisplay()` and the page order are ready for the viewer.

## Choices

- **UnRAR as fallback** (`node-unrar-js`, 208 KB), because libarchive cannot read solid RAR4. Confirmed by the user.
- **libarchive.js without its `Archive` class**, which hides errors and starts a second worker.
- **`pickBookFiles()` returns `{ name, read() }`**, so ten large volumes are not in memory at once. Changed in `SPEC.md` §4.
- **Cut-off archives are refused as a whole.** libarchive reads a cut-off RAR5 as a shorter one without any error.
- The reasons are in `docs/DECISIONS.md` 022 to 027.

## Files

- **Core**: `archive-headers.ts`, `archive-path.ts`, `comic-info.ts`, `natural-sort.ts`, `zip-directory.ts` (new),
  `magic-bytes.ts`, `book-format.ts`
- **Workers**: `archive.worker.ts`, `archive-messages.ts`, `archive/` (new)
- **Engine**: `engines/comic/`: `comic-archive.ts`, `archive-client.ts`, `comic-metadata.ts`, `image-decoder.ts` (new)
- **Adapters**: `filesystem/types.ts`, `file-input.ts`, `web-fs.ts`, `android-fs.ts`
- **Services, store, UI**: `library-service.ts`, `import-message.ts`, `reader-store.ts`, `ReaderPage.tsx`, `BookCard.tsx`,
  `ComicDetails.tsx` (new)
- **Config**: `package.json`, `pnpm-lock.yaml`, `vite.config.ts`, `vitest.config.ts`, `playwright.config.ts`, `eslint.config.js`
- **Tests**: 7 new unit test files, `comic-library.spec.ts`, `comic-images.spec.ts`, 4 fixture files, 2 helpers
- **Docs**: `modules/comic-engine.md` (new), `CODEBASE_MAP.md`, `DECISIONS.md`, `SPEC.md` (§1, §4, §6), `ARCHITECTURE.md`,
  `README.md`, `public/licenses/archives.txt` (new)

Different from the plan: `archive-headers.ts` instead of `rar-header.ts`, because 7z and RAR4 needed checks as well.
`archive-host.ts` instead of `open-archive.ts`. `archive-client.ts`, `message-loop.ts` and `archive-path.ts` are additional.

## Verification

- All four steps of `./kanso test` (type check, lint, 698 unit tests, 181 browser tests), started side by side with their
  `pnpm` commands. Nothing failed or was skipped.
- `./kanso apk --install`, which includes `pnpm build`: `dist-apk/kanso-debug.apk`. Both WASM files are in `dist/assets/` and in the APK.
- CBZ, ZIP as `.cbr`, 7z, solid RAR5 and solid RAR4 are imported in Chromium, on the dev server and the production build,
  without COOP/COEP headers.
- The system's `unrar t` accepts the RAR files that the tests create.
- Pixel 10 Pro, Android 17, in the WebView of the installed app, with the worker from the APK: CBZ, RAR4, solid RAR4, solid
  RAR5 and 7z give exactly the original bytes (SHA-256). A 7z with a password is refused. A 7z of 24 MB with 24 pages opens
  in about 0.14 seconds. WebP, AVIF, GIF, CMYK JPEG and 16-bit PNG can be decoded.
- **Not checked on the phone**: choosing a comic with the file picker, and how the library looks with comics. The test
  above talks to the worker directly. Real comics were not tested either, only synthetic files.

## Existing tests that changed, because the behaviour did

- `library.spec.ts`, `import-message.test.ts`: the message "is a comic archive, which Kanso can’t open" is gone, and "isn’t an ebook" is
  now "isn’t a book or comic Kanso can open".
- `book-format.test.ts`: a ZIP named `.epub` without any sign of an EPUB is now a comic. With `META-INF/container.xml` it stays an EPUB.
- `library-service.test.ts`: `manga.cbz` with a fake image and `not-a-book.epub` are now refused with `no-pages`.
- `web-fs.test.ts`: nothing is loaded before `read()` is called.

## Found while testing

- The first `ComicInfo.xml` reader took seconds for a few thousand `<` characters. A linear scanner replaced it.
- libarchive does not mark encrypted RAR5 files, and sees a cut-off 7z as empty. The headers are now checked first.
- libarchive.js waits forever if its WASM cannot be started. Now this is an error.

## Known limits

- Tall webtoon strips: the limit of 4096 px makes them too narrow to read. The webtoon mode has to cut them into tiles.
- Large imports on Android are slow, because files are written in pieces.
- Archives in several parts are not supported.
- Damaged pictures in an otherwise healthy archive can go unnoticed, because checksums are not compared.
- A RAR4 file that was cut off exactly between two pages cannot be recognized.

## Run and check

```sh
./kanso web              # http://127.0.0.1:5173
./kanso apk --install    # build, install and start on the phone
./kanso test
```

1. Import a `.cbz`, a `.cbr` and a `.cb7`. Each shows its cover, format and number of pages.
2. Rename a `.cbz` to `.cbr` and import it. Kanso says that it is already in the library.
3. Open a comic. Its details appear, and "Back to library" leads back.
4. Import an archive with a password. A message says why it was not added.
