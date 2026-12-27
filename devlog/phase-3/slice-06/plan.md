# Slice 06: Magic-byte archive engine and WASM worker

## Context

Kanso refuses comics today ("is a comic archive, which Kanso can't open"). This slice adds the archive engine and the
library import for CBZ, CBR and CB7. The viewer follows in Slice 07 and builds on it. The goal from `VISION.md`: every
archive that Calibre opens also opens here, and no page is ever blank.

## What I checked before planning

I ran the published WASM builds in memory on archives built in code, and compared the RAR files with the system `unrar`.

| Archive | libarchive.js 2.0.2 (libarchive 3.7.2) |
| --- | --- |
| RAR5 stored, compressed, solid; RAR4 stored, compressed; Japanese names | works |
| 7z with copy, LZMA, LZMA2, Deflate, BZip2, PPMd | works, LZMA2 at about 80 MB/s on this PC |
| **RAR4 solid** | **refused: "RAR solid archive support unavailable"** (also in upstream's newest source) |
| RAR5 cut off in the middle | **looks like a normal, shorter archive**, no error |
| Damaged data in a stored RAR entry | returned without an error |

The JavaScript class that comes with libarchive.js is also a problem. It cannot tell an error from the end of the
archive, `open()` never rejects, and it reopens the archive for every extraction without closing the previous one.

## Choices

1. **UnRAR as fallback (confirmed by you).** If libarchive fails on a RAR, `node-unrar-js@^2.0.2` (official UnRAR as WASM,
   208 KB) tries as well. It is loaded only then. The UnRAR licence text ships in `public/licenses/`.
2. **libarchive.js without its `Archive` class.** `archive.worker.ts` uses the WASM module of the same package directly.
   This gives real errors and real cleanup, and avoids a worker inside a worker.
3. **`pickBookFiles()` returns files that are read one by one** (`{ name, read() }` instead of `{ name, bytes }`).
   Today all picked files are loaded at once, so choosing ten volumes of 300 MB would need 3 GB. **This changes the
   contract in `SPEC.md` §4**, so please object if you don't want it. `pickFontFile()` stays as it is.
4. **Damaged archives are refused as a whole**, never imported with missing pages. A single entry that is empty, not an
   image or cannot be unpacked is left out.
5. **Order of pages**: natural, folder by folder, and loose files before folders, so `cover.jpg` comes before `ch01/001.jpg`.
6. **`Manga` in `ComicInfo.xml`**: `YesAndRightToLeft` is `rtl`, `No` is `ltr`. `Yes` alone names no direction, so it is `auto`,
   like `Unknown`.

## How it works

### Bundling the WASM offline

- The worker imports the files with `?url`: `libarchive.js/src/webworker/wasm-gen/libarchive.wasm?url` and
  `node-unrar-js/esm/js/unrar.wasm?url`. Vite serves them in development and writes them with a hash into `dist/assets/`.
  No copy in `public/`, no CDN, no path that has to be guessed at runtime.
- The worker fetches the bytes itself and passes them in (`instantiateWasm`, `wasmBinary`). So neither library looks for
  its own files, and the MIME type of the server does not matter. Capacitor 9 also serves `.wasm` correctly.
- The build has no threads and needs no `SharedArrayBuffer`. No COOP/COEP headers. A browser test asserts
  `crossOriginIsolated === false` while a 7z is unpacked.
- Both libraries load through `import()` inside the worker, so a CBZ never loads them.
- `vite.config.ts`: `fflate`, `libarchive.js` and `node-unrar-js` go into `optimizeDeps.exclude`. Otherwise Vite would discover
  them in the middle of an import and reload the page. `vitest.config.ts` inlines the two WASM packages.
- libarchive is compiled once, and every archive gets its own instance (1 to 3 ms). WASM memory cannot shrink, so
  dropping the instance is the only way to give it back.

This is the riskiest part, so I build it first and prove it on the dev server and the production bundle before the rest.

### Worker protocol (`src/workers/archive-messages.ts`, same pattern as `sqlite-messages.ts`)

| Request | Answer |
| --- | --- |
| `openArchive(archiveId, bytes)` | `{ archiveType, pages: { path, size, format, mimeType }[], comicInfo }` |
| `extractEntry(archiveId, path)` | `{ bytes, mimeType, format }`, transferred |
| `closeArchive(archiveId)` | nothing; frees everything of this archive |

Errors carry a code: `encrypted`, `no-pages`, `damaged` or `too-large`. Every request is answered. If the worker itself
crashes, all waiting calls are rejected and the next one starts a new worker. It is terminated when no archive is open.

Opening an archive:
1. `detectArchiveType()` looks at the first bytes. The name is not even sent to the worker.
2. The matching reader lists the entries. `isExcludedArchiveEntry()` drops junk, `ComicInfo.xml` is found in any case and
   folder.
3. The first 16 bytes of every candidate must be an image (`detectImageFormat()`), whatever its ending says.
4. What is left is sorted. Nothing left: `no-pages`.

| Reader | Used for | Notes |
| --- | --- | --- |
| `zip-reader.ts` | ZIP | `core/zip-directory.ts` lists entries, fflate inflates. Only the first bytes are inflated for the check. |
| `libarchive-reader.ts` | RAR4, RAR5, 7z | One pass. An error text at the "end" means damaged, not finished. |
| `unrar-reader.ts` | RAR that libarchive fails on | Also decides whether such a file is damaged or has a password. |

- **Own ZIP directory reader** (about 100 lines, with ZIP64): fflate hides the password flag and the position of entries,
  and `book-format.ts` needs the list of names anyway to tell EPUB from CBZ. Names that are not UTF-8 are read as
  Shift_JIS, then Latin-1.
- **Solid archives** (7z, solid RAR) have to be unpacked from the start for every page. So all images are kept from
  the one pass, and the archive itself is dropped. That needs about the same memory, and every page is then instant.
- **Cut-off RAR5**: `core/rar-header.ts` walks the block headers. No end marker means damaged, as in `unrar`. The same
  walk reads the solid flag.
- **Size limits**: entries above 256 MB and failed allocations become `too-large`. libarchive's wrapper would otherwise
  write to address 0.

### Formats (`src/core/book-format.ts`)

`detectEbookFormat()` becomes `detectBookFormat(): BookFormat | null`. RAR is `cbr`, 7z is `cb7`. A ZIP is `epub` if it has the EPUB
marker or `META-INF/container.xml`, `fb2` if it is a zipped FB2, and otherwise `cbz`. So a ZIP called `.cbr` is stored as `cbz`, and a RAR
called `.cbz` as `cbr`. Comics never reach foliate-js.

### `ComicInfo.xml` (`src/core/comic-info.ts`)

Plain string parsing without a DOM: comments and CDATA, attributes in both kinds of quotes, named and numeric entities,
namespaces, any case. Returns null instead of throwing. Fields: title, series, `seriesIndex` (`Number`, also `4.5`), volume,
writer, penciller, author (both, without repeats), language, direction, page count and the index of the front cover.
UTF-8 and UTF-16 are told apart by their byte order mark. Slice 10 can use the result as it is.

### Images (`src/engines/comic/image-decoder.ts`)

`decodeForDisplay({ bytes, mimeType }, { maxDimension = 4096 })` returns `{ displayUrl, naturalWidth, naturalHeight, displayWidth, displayHeight, wasDownscaled }`.
- It decodes with `createImageBitmap`, and with an `<img>` element if that fails.
- Up to 4096 px, `displayUrl` is simply the original bytes. Above, a smaller copy is drawn on an `OffscreenCanvas` (or
  `<canvas>`): JPEG stays JPEG, everything else becomes WebP to keep transparency.
- It only reads `bytes`. The caller owns `displayUrl` and must revoke it.

### Library

`ComicArchive` (`src/engines/comic/comic-archive.ts`): `open()`, `getManifest()`, `extractRawPage(index)`, `extractCover()`, `close()`. Pages come as
`ImageFile`, so the image viewer from Slice 05 can show them in Slice 07. The worker is injectable for tests.

Import: detect, hash, check for duplicates, open the archive, then store files first and the row last, as for ebooks.
- The worker gets a copy of the bytes, because they are still needed for storing. With `transfer: true`, it takes them over
  instead, which is meant for the viewer.
- Title from `ComicInfo.xml` or the file name, author, language, `page_count`, and the untouched bytes of the cover page.
  `writing_mode` stays `auto`. The direction is read from the archive on opening, never stored. No schema change.
- New messages: protected with a password, contains no images, too large, could not be read.

### UI

- `BookCard` shows a quiet line such as "CBZ · 24 pages" for comics.
- Opening a comic: `reader-store` sees the format and sets the phase `comic` without passing the file to the engine.
  `ReaderPage` then shows cover, title, author and details, says that Kanso can't show its pages yet, and leads back to the
  library. The comic does not appear under "Continue Reading".

## Files

- **New core**: `natural-sort.ts`, `comic-info.ts`, `zip-directory.ts`, `rar-header.ts`. **Changed**: `magic-bytes.ts`, `book-format.ts`.
- **New workers**: `archive.worker.ts`, `archive-messages.ts`, `archive/` (`open-archive.ts`, the three readers, types for the WASM modules).
- **New engine**: `src/engines/comic/comic-archive.ts`, `image-decoder.ts`, `comic-metadata.ts` (what the import needs).
- **Adapters**: `filesystem/types.ts`, `file-input.ts`, `web-fs.ts`, `android-fs.ts` for choice 3. The web picker already accepts
  `.cbz`, `.cbr` and `.cb7`. Android's picker shows all files on purpose, because it would grey out comics.
- **Services, store, UI**: `library-service.ts`, `import-message.ts`, `library-store.ts`, `reader-store.ts`, `BookCard.tsx`, `ReaderPage.tsx`,
  new `components/reader/ComicDetails.tsx`.
- **Config**: `package.json`, lockfile, `vite.config.ts`, `vitest.config.ts`, `playwright.config.ts`. `eslint.config.js`: only `src/workers` may import the
  three archive libraries, with new cases in `eslint-boundaries.test.ts`.
- **Reused**: `ImageFile` and `describeImageFile()`, `titleFromFilename()`, `normalizeSortTitle()`, `pickLanguage()`, `formatFileSize()`, `BookCover`, `MessageScreen`,
  `createZip()`, `createPng()`.
- **Docs**: `SPEC.md` §1, §4 and §6, `ARCHITECTURE.md` file tree, `CODEBASE_MAP.md`, new `modules/comic-engine.md`, `DECISIONS.md` from 022 on,
  `README.md`, `public/licenses/archives.txt`, `devlog/phase-3/slice-06/`.

## Tests

**Fixtures** (all synthetic, all built offline)
- `synthetic-comic.ts`: CBZ with patterned images, nested chapters, `ComicInfo.xml` and junk (`__MACOSX/._page1.png`, `.DS_Store`, `Thumbs.db`,
  `desktop.ini`, a text file called `fake.jpg`), and the same as `misnamed.cbr`.
- `rar.ts`: a small writer for RAR4 and RAR5, stored and compressed, with real solid references to the previous file. A
  working draft already passed `unrar t`. No `rar` program is needed.
- 7z: LZMA2 solid, and two with a password (with and without hidden names). Made once with the local `7z` and embedded as
  base64, like the JPEG from Slice 05.
- Images: 5000 x 100 PNG, 16-bit PNG, and tiny WebP, AVIF, GIF and CMYK JPEG files.

**Vitest**
- `magic-bytes`, `natural-sort`, `comic-info`, `zip-directory`, `rar-header`, `book-format`: the cases from your prompt and the rules above.
- `archive-readers`: **the real WASM of both libraries in Node.** RAR4, RAR5, solid RAR4 and RAR5, 7z, Japanese names, exact bytes
  by SHA-256, passwords. Every archive is also cut off at many lengths and gets flipped bits. Each time the result must be
  pages or a proper error, never a hang.
- `comic-archive`: routing, page order and cover choice, plus a fake worker for crashes and for answers in the wrong order.
- `image-decoder`: size limits, fallback, freed URLs, unchanged SHA-256 of the original.
- `library-service`: CBZ, misnamed CBR, cover from `FrontCover`, all columns, duplicates, rollback, delete, one file read at a time.
- `reader-store`: a comic never reaches the engine.

**Playwright**
- `comic-library.spec.ts` on the dev server **and** the production bundle: import CBZ, ZIP as `.cbr`, 7z, solid RAR5 (libarchive)
  and solid RAR4 (UnRAR). Checks covers, titles, authors, page counts, duplicates, removal, a password message, and that opening
  a comic creates no `foliate-view`. Any console warning or outside request fails the test, as everywhere.
- `comic-images.spec.ts` on the dev server: real decoding of every image type, and the 5000 px image shown at 4096 px.

Two existing assertions change because the behaviour does: "is a comic archive, which Kanso can't open" goes away, and "isn't an
ebook" becomes "isn't a book or comic Kanso can open".

## Verification

1. `./kanso test`, then `pnpm build`. Check that both `.wasm` files are in `dist/assets/` and no outside URL is in the bundle.
2. `./kanso apk`, although nothing in `android/` changes: these are the first worker and the first WASM that the Android app uses.
   If the Pixel is connected, I also unpack the 7z and RAR fixtures there. If not, `done.md` will say so.
3. `done.md`, one signed commit `feat(slice-06): …` on `main` without trailers, push to `origin main`.

## Known limits, for later slices

- **Tall webtoon strips (Slice 07)**: the 4096 px limit from `SPEC.md` §6 turns a strip of 800 x 20000 px into one of 164 px width,
  which is unreadable. The webtoon mode will have to cut such strips into tiles. I build the limit as specified and note
  this in `DECISIONS.md`.
- **Speed of large imports on Android**: files are written through the Capacitor bridge in pieces. Slice 05 measured about 6 MB/s
  for a similar path, so 300 MB could take most of a minute. The native file access of Slice 10 can avoid that.
- Archives in several parts (`.part1.rar`) are not supported.

After approval, the first step is saving `prompt.md` and `plan.md` to `devlog/phase-3/slice-06/`.
