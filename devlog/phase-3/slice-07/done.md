# Slice 07: Comic/manga viewer and Lightbox integration

## What was built

- **Viewer** with four reading modes: Manga (RTL), Comic (LTR), Vertical Pages, Webtoon. Taps, swipes, arrow keys, slider.
- **Wide pages** fill the height of a portrait screen and can be panned. Two pages side by side on wide windows.
- **Memory**: at most 4 pages (6 with two pages side by side), revoked on eviction and on closing.
- **Exact resume** by page and place within the page. Opening, rotating or changing settings saves nothing.
- **Settings** for comics: reading mode for this comic and as default, page layout, background, theme.
- **Original page** by double tap or pinch in the existing image viewer, with lossless export of the archive's bytes.
- **Long strips** above 4096 px stay sharp (laid out in columns on one copy).

## Files

- New core: `comic-settings`, `comic-layout`, `preload-window`, `image-size`, `display-copy`
- New elsewhere: `engines/comic/preloader`, `engines/pinch`, `store/comic-store`, `adapters/read-response`
- New UI: `ComicReader`, `EbookReader`, `ComicViewport`, `comic-scroller`, `comic-gestures`, `page-label`, `ReaderMessages`,
  `use-reader-page`, `settings/ComicModeTab`, `settings/ComicLayoutTab`
- Changed: `tap-zones`, `comic-info`, `types`, `image-decoder`, archive readers (page sizes), `android-fs`, `progress-service`,
  `settings-service`, `settings-store`, `library-store`, `reader-store`, `ReaderPage`, `ReaderHud`, `SettingsSheet`, `ChoiceGroup`
- Removed: `ComicDetails`
- Docs: decisions 028 to 032, `comic-engine.md`, `android-native.md`, `CODEBASE_MAP.md`, `ARCHITECTURE.md`, `SPEC.md`, `README.md`

No change to the SQLite schema and none in Kotlin.

## Differences from the plan

- A tap on a wide page moves by at most 90 % of the screen until its end, not straight to "the second half". A 16:9 page is
  about 3.6 phone screens wide, so one jump would have skipped parts of it.
- Five small files were not in the plan: `comic-scroller`, `page-label`, `ReaderMessages`, `use-reader-page`, `read-response`.
- Resetting the page layout keeps the default reading mode.
- Two tests of the old placeholder page were replaced, as planned: comics now open in the viewer and never reach the ebook engine.

## Checks

- 898 unit tests in 52 files; 223 browser tests (144 dev server, 79 production bundle). None skipped.
- Type check, ESLint, Prettier and `pnpm build` clean. The parts of `./kanso test` were run side by side.
- `./kanso apk`: `dist-apk/kanso-debug.apk` (15 MB) contains `libarchive-*.wasm`, `unrar-*.wasm` and `archive.worker-*.js`.

On the Pixel 10 Pro, with synthetic comics that were removed afterwards:

| Check                                          | Result                                                    |
| ---------------------------------------------- | --------------------------------------------------------- |
| 7z and solid RAR4                              | every page opens                                          |
| Controls and system bars                       | the page does not move                                    |
| Force-stop                                     | resumes on the same page                                  |
| Page of 2900 x 4200 px, strip of 400 x 9000 px | visible in the viewer and in the image viewer             |
| Lossless export                                | same SHA-256 as in the archive                            |
| CBZ of 403 MB, 103 pages                       | import 33 s, first page 2.1 s, never more than 4 addresses |
| Memory of the renderer                         | 249 MB before, up to 715 MB while reading, 273 MB after   |

Not checked on the phone: pinching (cannot be sent over adb), and panning wide pages in the finished app. Both are covered by
browser tests, and the snapping of wide pages was tried on the phone with a test page before.

## Run

```sh
./kanso web              # http://127.0.0.1:5173
./kanso apk --install    # build and install on the phone
./kanso test
```
