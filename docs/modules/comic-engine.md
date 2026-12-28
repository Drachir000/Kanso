# Comic engine and viewer

How Kanso opens and shows CBZ, CBR and CB7 files: `src/components/reader/Comic*` and `src/store/comic-store.ts` on top of
`src/engines/comic/` and `src/workers/archive.worker.ts`.
Comics never go through foliate-js. Only `src/workers` may import the archive libraries; ESLint enforces that.

| File                                | Purpose                                                              |
| ----------------------------------- | -------------------------------------------------------------------- |
| `engines/comic/comic-archive.ts`    | `ComicArchive`: one open comic. What everything else should use      |
| `engines/comic/comic-metadata.ts`   | What the library needs: title, author, language, pages, cover        |
| `engines/comic/image-decoder.ts`    | `decodeForDisplay()`: an image as a URL, made smaller if necessary   |
| `engines/comic/preloader.ts`        | `ComicPreloader`: which pages are in memory, and their addresses     |
| `engines/comic/archive-client.ts`   | Starts, replaces and ends the worker; matches answers to requests    |
| `workers/archive-messages.ts`       | Messages between both sides, `ArchiveError` and its codes            |
| `workers/archive/archive-host.ts`   | What the worker does: picks a reader, sorts the pages                |
| `workers/archive/*-reader.ts`       | One per library: fflate, libarchive, UnRAR                           |
| `workers/archive/archive-reader.ts` | What the readers share: which entries are pages, limits              |
| `core/archive-headers.ts`           | Is a RAR or 7z file complete, solid, encrypted? Without unpacking it |
| `core/zip-directory.ts`             | Lists the entries of a ZIP file, also ZIP64                          |
| `core/natural-sort.ts`              | Order of the pages: `2` before `10`, loose files before folders      |
| `core/comic-info.ts`                | Reads `ComicInfo.xml`; knows which entries are junk                  |
| `core/image-size.ts`                | Width and height from the first bytes of an image                    |
| `core/comic-layout.ts`              | Where every page lies. All the math of the viewer                    |
| `core/preload-window.ts`            | Which pages may be in memory                                         |
| `core/display-copy.ts`              | How to show images above 4096 px                                     |

## From file to pages

```text
ComicArchive.open(bytes)
  -> ArchiveClient -> archive.worker.ts -> ArchiveHost
     1. detectArchiveType()       first bytes only, the file name is not even sent
     2. a reader lists the files  isExcludedArchiveEntry() drops junk
     3. detectImageFormat()       the first 16 bytes must be an image, whatever the name says
        readImageSize()           from at most 64 KB, null if it is not in there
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

## The viewer

```text
ComicReader            opens the comic through comic-store, shows HUD and settings
  ComicViewport        screen size -> layOutComic() -> one box per slot; only pages in memory have an <img>
    ComicScroller      moves, snaps, resumes; reports what is on the screen and where the reader went
    comic-gestures     tap, double tap, pinch. Swipes belong to the browser
    edge-drag          brightness, beside the left edge. The same one as for ebooks
comic-store
  ComicPreloader       show(visible) loads and evicts
  ProgressSaver        the same one as for ebooks
```

A **slot** is what is turned at once: a page, or a pair of pages. An **offset** is the distance from the start of the
comic, also from right to left, where `scrollLeft` is negative.

| Mode           | Direction          | Swipe turns | Tap with the zones "Classic"   |
| -------------- | ------------------ | ----------- | ------------------------------ |
| Manga (RTL)    | right to left      | one slot    | left is forward                |
| Comic (LTR)    | left to right      | one slot    | right is forward               |
| Vertical Pages | down               | one slot    | bottom is forward              |
| Webtoon        | down, without gaps | nothing     | only the middle does something |

Other zones than "Classic" apply to all four modes, with left and right swapped in manga ([decision 070](../DECISIONS.md)).

- **Dimmed images**: a `filter` on each `<img>` of the viewport, in dark themes only. The image viewer never has one.
- **Wide pages** (wider than high) fill the height of a portrait screen and are panned. Tap and key move by at most 90 %
  of the screen until the end of the page, then turn. Going back arrives at the end of the page before.
- **Two pages** stand side by side in the horizontal modes if the window is wider than high. Wide pages are always alone,
  and so is the cover if the setting says so.
- **Position**: the page at the leading edge and how much of it has passed. The percentage counts the last visible page,
  so the end is always 100 %.
- The controls lie on top of the pages. Neither they nor the system bars may change the size of the area.

### Memory

- `planPreload()` keeps `[i - 1, i, i + 1, i + 2]`, and with two pages the pairs before and after, so 6. If a strip is so
  flat that 4 or more pages are visible, exactly the visible ones stay.
- Pages are loaded one at a time, always the most urgent one at that moment. A page that nobody wants any more
  when it arrives is dropped, and its address is revoked.
- `ComicArchive.open(bytes, { transfer: true })` gives the bytes to the worker, so the archive is in memory only once.
- `decodeForDisplay()` gives away `displayUrl`, which `ComicPreloader` revokes. `columns` in its result means that a strip
  was laid out in columns. `placeColumns()` puts it together again.
- The image viewer gets the page from `getRawPageForLightbox()`, straight from the archive. Never give it what is on the
  screen, because that may be a smaller copy.

Measured on a Pixel 10 Pro with a CBZ of 403 MB and 103 pages: the first page after 2.1 s, at most 4 addresses, and
about 650 MB in the renderer while reading, of which the archive is 403 MB. 270 MB again after closing it.

### Traps

- Sizes from the headers can be wrong. `comic-store` corrects them after decoding, and `ComicScroller.setLayout()` keeps
  the place. It must be called right after React has laid out the slots, before the browser paints.
- Only `onMove` may lead to saving. `setLayout()` never calls it.
- `goTo()` can come before the first layout, for example with a position from a server. `ComicScroller` keeps it and starts there.
- `data-settled` belongs to `ComicScroller`, not to React. Without it, fast swipes stop in the middle of wide pages.
  See [decision 028](../DECISIONS.md).

## Tests

`tests/fixtures/rar.ts` writes RAR4 and RAR5 files, stored, compressed and solid; `unrar t` accepts them. 7z files
were made once with `7z` and are embedded. `archive-readers.test.ts` runs the real WASM of both libraries in Node,
also on archives that are cut off or damaged. `createReaderCbz()` has 12 pages, each with a width of its own, so a test can
tell which one is on the screen. `comic-library.spec.ts` and `comic-reader.spec.ts` run on the dev server and on the
production build.

## Known limits

- An open archive is in memory as a whole. Very large ones can be too much for phones with little of it.
- Archives in several parts (`.part1.rar`) are not supported.
- Checksums are not compared, so a damaged picture in an otherwise healthy archive can go unnoticed.
- A RAR4 file that was cut off exactly between two pages looks like a complete one from an old version of RAR.
- Large imports on Android are slow, because files are written in pieces of 3 MB.
