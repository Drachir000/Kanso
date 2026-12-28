# Kanso

簡素 — _simplicity, clarity, zero clutter_.

A local-first reader for ebooks, light novels and manga. Built for Android (Pixel 10 Pro, Android 17)
and usable as a web app on the desktop. No accounts, no ads, no tracking.

## Status

Early development. You can import EPUB books, manga and comics, read them, and always continue exactly where you
stopped.

- [x] App shell for Android and web, local database, themes, test and build tooling
- [x] EPUB reader with library, table of contents and exact resume
- [x] Continuous scrolling, Japanese vertical text and furigana
- [x] Typography settings, custom themes and fonts
- [x] Full-screen image viewer with lossless export
- [x] Comics in the library (CBZ, CBR, CB7), with cover, title and author
- [x] Manga and comic viewer: right to left, left to right, vertical pages and webtoons
- [x] Bookmarks, highlights and notes
- [x] Full-text search, spoiler-free "First mention" lookup and series glossary
- [ ] Series grouping, shelves and device file browser
- [ ] On-demand kanji hints, offline dictionary, vocabulary export, translation
- [ ] Jellyfin client
- [ ] Volume-key page turns, reading stats, backup and restore

## Reading

- **Add books**: "Import book" in the library takes one or more `.epub` files. Kanso keeps its own copy.
  MOBI, AZW3 and FB2 files are accepted too, but are untested so far. Copy-protected books (DRM) are not supported.
- **Add comics**: the same button takes `.cbz`, `.cbr` and `.cb7` files. Kanso looks at the content, so a wrong
  file ending does not matter. Title and author come from `ComicInfo.xml` if the comic has one. Archives with a password
  or in several parts are not supported.
- **Turn pages**: tap the left or right side, swipe, or press the arrow keys. In books that run from right
  to left, the next page is on the left.
- **Controls**: tap the middle for the title, reading settings, table of contents and a slider for the whole
  book.
- **Reading settings** (the letters at the top right) change the open book at once and keep your place:
  - _Theme_: Paper Light, Warm Sepia, Dark Gray, OLED Black, or your own colours for background, text, links and
    highlights. The whole app uses it.
  - _Typography_: font, size, weight, line height, letter and paragraph spacing. "Publisher" means that the
    book decides.
  - _Layout_: top, bottom and side margins, alignment, hyphenation.
  - _Reading Flow_: separate pages, or one continuous column through all chapters. While scrolling, a tap
    on the sides moves by almost a screen. Books with vertical text remember this separately, and show
    horizontal lines while you scroll.
  - _Writing Mode_: normally detected. Choose another one if a book gets it wrong. Saved for each book.
  - _Native Furigana_: show, dim or hide the readings that the publisher printed next to kanji.

  Typography and layout are saved separately for horizontal books and vertical Japanese ones.

- **Bookmarks**: tap the bookmark at the top. It is saved at once, and you can add a label. Works for comics, too.
- **Highlights and notes**: select text in an ebook, then pick one of five colours, write a note, or copy. Tap a highlight
  to change or delete it. Books made of fixed pages only offer copying.
- **Bookmarks and notebook**: next to the table of contents. The notebook lists all highlights and notes of the book,
  filters them by colour, and exports them as a Markdown file: a download in the browser, `Documents/Kanso` on Android
  (11 or newer).
- **Search**: tap the magnifying glass, or select text and tap it there. Works in EPUB books, offline. Kanso prepares books for
  that in the background after the import.
- **First mention**: select a name and tap the clock to see where it came up first, in this book and in earlier volumes
  of its series. Nothing from after your current place is shown. Kanso cannot set volume numbers yet, so for now
  this covers the open book.
- **Series glossary**: pin a name from there, with a description of your own. All volumes of a series share it.
- **Jump and return**: after a jump, _Return to …_ at the bottom leads back to exactly where you were, even into another
  book. `×` means that you stay. Until then, a look into another volume does not change your place in it.
- **Manga and comics** have settings of their own, behind the same button:
  - _Reading Mode_: Manga (RTL), Comic (LTR), Vertical Pages or Webtoon. "Auto" follows `ComicInfo.xml`, and otherwise your
    default. You can choose another one for a single comic.
  - _Page Layout_: how pages fit the screen, two pages side by side on wide windows, the cover alone, wide pages at full
    height, and the background.
  - Wide pages fill the height of the phone. Move them with a finger, or tap to see the next part before the page turns.
  - With vertical pages, tap the bottom or the top to turn. In a webtoon, just scroll.
  - Tap a page twice, or spread two fingers on it, to see the original on the whole screen. Because of that, a single
    tap takes a moment to turn the page.
- **Images**: tap an illustration, or spread two fingers on it, to see it on the whole screen without anything
  around it.
  - Zoom with two fingers, a double tap or the mouse wheel, up to 8 times. Move it with a finger or the mouse.
  - Tap once for the controls. _Lossless Export_ saves exactly the file from the book, to `Pictures/Kanso` on
    Android (10 or newer) or as a download in the browser.
  - Close it with a swipe down, by pinching it together, or with Back or Escape. The page stays where it was.
  - In picture books and manga with a fixed layout, taps still turn the pages. Use two fingers there.
  - An image inside of a link opens the link when tapped. Two fingers enlarge it.

- **Your own fonts**: "Import Font" under Typography takes `.ttf`, `.otf` and `.woff2` files. Kanso keeps its own
  copy until you delete the font there.
- **Remove a book**: open its menu with ⋮, a long press or a right click. The file you imported it from
  is not touched.

## Requirements

| For        | You need                                                       |
| ---------- | -------------------------------------------------------------- |
| Web        | Node.js 24+, pnpm 10+                                          |
| Android    | JDK 21, Android SDK with Platform 37 and Build-Tools 37, `adb` |
| Your phone | USB debugging turned on in the developer options               |

`./kanso doctor` checks all of this and prints the command to install whatever is missing.

If your shell defaults to an older Node (for example through nvm), `./kanso` finds a newer installed
one by itself. Plain `pnpm` commands need Node 24 on your `PATH`.

## Usage

```sh
./kanso web              # web app at http://127.0.0.1:5173
./kanso phone            # app on the connected phone, reloading as you edit
./kanso apk              # build dist-apk/kanso-debug.apk
./kanso apk --install    # build, install and start it
./kanso test             # type check, lint, unit tests, browser tests
```

- Port taken? `env KANSO_PORT=5180 ./kanso web` (also works for `phone`).
- Several phones? `env ANDROID_SERIAL=<serial> ./kanso phone`. `adb devices` lists the serials.
- After `./kanso phone`, the installed app only works while the dev server runs.
  `./kanso apk --install` puts a standalone version back. Your data is kept.
- On the web, Kanso can be open in one tab at a time.

The browser tests need Playwright's Chromium once: `pnpm exec playwright install chromium`.
Reports are written to `test-results/`.

## Project documentation

- [`VISION.md`](VISION.md): what Kanso is for
- [`ARCHITECTURE.md`](ARCHITECTURE.md): layers, folders, roadmap
- [`SPEC.md`](SPEC.md): versions, database schema, interfaces
- [`docs/CODEBASE_MAP.md`](docs/CODEBASE_MAP.md): where to find things
- [`docs/DECISIONS.md`](docs/DECISIONS.md): why things are the way they are

The bundled fonts Literata, Source Serif 4 and Atkinson Hyperlegible Next are licensed under the
[SIL Open Font License](public/licenses/fonts.txt).

Comic archives are opened with fflate, libarchive.js and node-unrar-js. The latter contains UnRAR, which may not be used
to build a RAR compatible archiver. [All licenses](public/licenses/archives.txt).
