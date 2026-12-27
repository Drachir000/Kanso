# Comic engine

How Kanso opens CBZ, CBR and CB7 files: `src/engines/comic/` on top of `src/workers/archive.worker.ts`.
Comics never go through foliate-js. Only `src/workers` may import the archive libraries; ESLint enforces that.

There is no viewer yet. The library can import comics, and opening one shows its details.

| File                                | Purpose                                                              |
| ----------------------------------- | -------------------------------------------------------------------- |
| `engines/comic/comic-archive.ts`    | `ComicArchive`: one open comic. What everything else should use      |
| `engines/comic/comic-metadata.ts`   | What the library needs: title, author, language, pages, cover        |
| `engines/comic/image-decoder.ts`    | `decodeForDisplay()`: an image as a URL, made smaller if necessary   |
| `engines/comic/archive-client.ts`   | Starts, replaces and ends the worker; matches answers to requests    |
| `workers/archive-messages.ts`       | Messages between both sides, `ArchiveError` and its codes            |
| `workers/archive/archive-host.ts`   | What the worker does: picks a reader, sorts the pages                |
| `workers/archive/*-reader.ts`       | One per library: fflate, libarchive, UnRAR                           |
| `workers/archive/archive-reader.ts` | What the readers share: which entries are pages, limits              |
| `core/archive-headers.ts`           | Is a RAR or 7z file complete, solid, encrypted? Without unpacking it |
| `core/zip-directory.ts`             | Lists the entries of a ZIP file, also ZIP64                          |
| `core/natural-sort.ts`              | Order of the pages: `2` before `10`, loose files before folders      |
| `core/comic-info.ts`                | Reads `ComicInfo.xml`; knows which entries are junk                  |

## From file to pages

```text
ComicArchive.open(bytes)
  -> ArchiveClient -> archive.worker.ts -> ArchiveHost
     1. detectArchiveType()       first bytes only, the file name is not even sent
     2. a reader lists the files  isExcludedArchiveEntry() drops junk
     3. detectImageFormat()       the first 16 bytes must be an image, whatever the name says
     4. comparePaths()            sorts what is left
  <- { archiveType, pages, comicInfo }

extractRawPage(index) -> ImageFile, the exact bytes from the archive
extractCover()        -> the page marked as FrontCover, or the first one
close()               -> frees the archive. Always call it.
```

| Archive            | Reader                                  | Unpacked          |
| ------------------ | --------------------------------------- | ----------------- |
| ZIP                | fflate; libarchive for rare compression | page by page      |
| RAR4, RAR5         | libarchive, then UnRAR                  | page by page      |
| solid RAR5, all 7z | libarchive                              | all pages at once |
| solid or old RAR4  | UnRAR                                   | all pages at once |

In a solid archive, a page can only be reached by unpacking everything before it. So all pages are unpacked once and
kept, and the archive itself is dropped. UnRAR always works like that, also when it only steps in.

Empty files and files that are no images are left out. So is a page of a ZIP file that cannot be unpacked.

## Errors

`ArchiveError.code` is one of these. The library turns it into a message.

| Code        | Meaning                                             |
| ----------- | --------------------------------------------------- |
| `encrypted` | Protected with a password, even if only one page is |
| `no-pages`  | A healthy archive without images                    |
| `damaged`   | Cut off or unreadable. The whole file is refused    |
| `too-large` | One file above 256 MB, or not enough memory         |

If the worker crashes, all waiting calls are rejected and the next call starts a new one. It ends when no archive is open.

## WASM files

The worker imports them with `?url`, fetches them itself and passes the bytes on. So Vite serves them in development and
puts them into `dist/assets/`, and neither library looks for files on its own. They need no threads and no
COOP/COEP headers. A normal CBZ never loads them. Licenses: `public/licenses/archives.txt`.

`fflate`, `libarchive.js` and `node-unrar-js` are in `optimizeDeps.exclude`. Otherwise the dev server would find them in the
middle of an import and reload the page.

## For the viewer

- `ComicArchive.open(bytes, { transfer: true })` gives the bytes to the worker instead of copying them.
- `extractRawPage()` returns an `ImageFile`, which `uiStore.openLightbox()` takes as it is. Export those bytes, never
  the result of `decodeForDisplay()`.
- `decodeForDisplay()` gives away `displayUrl`. The caller must revoke it.
- **Tall webtoon strips must be cut into tiles.** The limit of 4096 px would shrink a strip of 800 x 20000 px to a width
  of 164 px. See [decision 027](../DECISIONS.md).
- The reading direction is in `comicInfo.direction` (`rtl`, `ltr`, `auto`). It is not stored in the database.

## Tests

`tests/fixtures/rar.ts` writes RAR4 and RAR5 files, stored, compressed and solid; `unrar t` accepts them. 7z files
were made once with `7z` and are embedded. `archive-readers.test.ts` runs the real WASM of both libraries in Node,
also on archives that are cut off or damaged. `comic-library.spec.ts` runs on the dev server and on the production
build.

## Known limits

- Archives in several parts (`.part1.rar`) are not supported.
- Checksums are not compared, so a damaged picture in an otherwise healthy archive can go unnoticed.
- A RAR4 file that was cut off exactly between two pages looks like a complete one from an old version of RAR.
- Large imports on Android are slow, because files are written in pieces of 3 MB.
