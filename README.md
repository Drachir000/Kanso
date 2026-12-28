# Kanso

簡素 — _simplicity, clarity, zero clutter_.

A local-first reader for ebooks, light novels and manga. Built for Android (Pixel 10 Pro, Android 17)
and usable as a web app on the desktop. No accounts, no ads, no tracking.

## Status

Everything that was planned for the first version is there. Kanso is developed and tested on a Pixel 10 Pro with Android 17, and in
Chromium on Linux. It is not in any app store: [build it yourself](#install-it-on-your-phone), which takes one command.

- [x] App shell for Android and web, local database, themes, test and build tooling
- [x] EPUB reader with library, table of contents and exact resume
- [x] Continuous scrolling, Japanese vertical text and furigana
- [x] Typography settings, custom themes and fonts
- [x] Full-screen image viewer with lossless export
- [x] Comics in the library (CBZ, CBR, CB7), with cover, title and author
- [x] Manga and comic viewer: right to left, left to right, vertical pages and webtoons
- [x] Bookmarks, highlights and notes
- [x] Full-text search, spoiler-free "First mention" lookup and series glossary
- [x] Series, shelves, filters, device file browser with watched folders, and "Open with" on Android
- [x] Kanji hints: how a word is read in its sentence, offline and only when you ask
- [x] Offline dictionary, installed with one tap, saved words with Anki export, and translation
- [x] Jellyfin: browse your server, download books, and sync what you have read
- [x] Page turns with the volume keys, brightness gesture, tap zones of your own, darker images in dark themes
- [x] Reading time, and backups that also move your library to another device

## Install it on your phone

1. Turn on USB debugging in the developer options of the phone, connect it, and run `./kanso doctor`. It lists what is missing.
2. `./kanso apk --install` builds the app, installs it and starts it.

Without a cable, copy `dist-apk/kanso-debug.apk` to the phone and open it there. Android asks once whether that app may install others.
A new version goes over the old one and keeps your library. It has to be built on the same computer, because Android only accepts
updates with the same signature. Otherwise, [make a backup](#backup-and-restore) first.

To try Kanso without a phone: `./kanso web`, then open <http://127.0.0.1:5173>. More under [Requirements](#requirements) and
[Usage](#usage).

## Library

- **Series**: volumes find together when you add them. Kanso looks at the metadata of the book, then at `ComicInfo.xml`, then at the
  title and the file name (`Vol. 3`, `v03`, `#12`, `第3巻`, `Band 4`). A novel and the manga of the same name stay apart.
- **Correct a series**: open it to rename, merge or reorder it, or to add books. "Series" in the actions of a book (`⋮`) sets its
  series and number, or takes it out. Kanso never undoes what you decided, and new volumes still find a renamed series.
- **Find series**: at the end of the Series tab. Looks through books that you added with an older version.
- **Shelves**: collections of your own. A book can be on several of them.
- **Filters**: by title, author, format, language and reading status, with four sort orders. They are remembered.
- **Explorer**: browse the folders of your device, tap a file to read it, or select several to add them. Switch on _Watch
  Folder_, and new books in it are added when you open Kanso.
  - On Android, choose between access to all files and a single folder. Books are read from where they are, and take up no extra
    space. If you move such a file, add it again from its new place: your progress and notes are kept.
  - In Chrome and Edge, you can open folders of the computer. Other browsers only offer to pick files.
- **Open with** (Android): tap a book in Files or in your downloads and choose Kanso. It opens right away.
- **Removing a book** never deletes your own file, only the copy that Kanso made.

## Reading

- **Add books**: "Import book" in the library takes one or more `.epub` files. Kanso keeps its own copy.
  The Explorer reads books right from their folder on Android, without a copy.
  MOBI, AZW3 and FB2 files are accepted too, but are untested so far. Copy-protected books (DRM) are not supported.
- **Add comics**: the same button takes `.cbz`, `.cbr` and `.cb7` files. Kanso looks at the content, so a wrong
  file ending does not matter. Title and author come from `ComicInfo.xml` if the comic has one. Archives with a password
  or in several parts are not supported.
- **Turn pages**: tap the left or right side, swipe, or press the arrow keys. In books that run from right
  to left, the next page is on the left.
- **Controls**: tap the middle for the title, reading settings, table of contents and a slider for the whole
  book.
- **Tap zones**: _Controls_ in the reading settings shows which part of the page does what. Choose _One-Handed Right_, _One-Handed Left_
  or _Top & Bottom_, or give each of the five zones its own action. Left and right swap by themselves in manga and in vertical
  Japanese books. One zone always opens the controls.
- **Volume keys** (Android): switch on _Turn pages with the volume keys_. Volume down is the next page, or the other way round with
  _Invert volume keys_. While a book is open, they do not change the volume then.
- **Brightness**: drag up or down near the left edge of the page, a little away from the edge itself, where Android's Back starts. On the
  phone this changes the screen, in a browser it darkens the page. When you leave the book, the brightness is as before.
- **Clock**: _Clock below the page_ shows the time next to the percentage.
- **Dark themes** show images a little darker. Under _Theme_, you can choose how much, or switch it off. An image that you open in full
  screen is never changed.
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
  of its series. Nothing from after your current place is shown. Volumes without a number are left out, because
  nobody can tell whether they come earlier. You can set the number in the actions of the book.
- **Kanji hints**: how a word is read in its sentence. 行 is い in 学校へ行く, but おこな in 式を行う. Works offline, and never
  shows anything on its own.
  - Select a word in an ebook and tap the light bulb.
  - Or switch on _Kanji Hint Tap_ in the controls of a Japanese book. From then on, a tap on a kanji shows its reading. Words that
    already have one from the publisher are left alone, and all other taps work as usual. _漢 Hints ×_ at the bottom switches it
    off. It is off whenever you open a book.
  - The next tap, page turn, Back or Escape removes the reading. The very first one may take a moment.
  - Now and then the dictionary picks the wrong reading, mostly for names and numbers.
- **Dictionary**: select a word and tap the book with the letter, or tap it next to a kanji hint. Kanso finds the dictionary form
  (食べられなかった → 食べる, went → go) and explains every kanji. If there is no dictionary for the language of the book yet,
  _Download English Dictionary_ gets it. After that, it works offline. More under [Dictionaries](#dictionaries).
- **Saved words**: "Save word" keeps the word with its meaning and the sentence from the book. The list is in the library, in
  the settings and in the dictionary. _Export Anki_ makes a file that Anki imports as it is, _Export (.csv)_ one for spreadsheets.
- **Translate**: select a passage and tap the letters. On Android, this opens an app such as Google Translate. Everywhere else, or if
  you prefer it, Kanso asks [the service you have set up](#translation).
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

## Jellyfin

Reads the books of your own [Jellyfin](https://jellyfin.org) server without its web page. Made for the versions 10.11 to 12.4. Open _Jellyfin_ in the navigation and
sign in with the address, such as `192.168.1.20:8096`, your username and your password.

- **Browse** the libraries of the type "Books", with covers. Search them, or sort them by title or by date.
- **Download** gets the original file. From then on, it is a book in your library like any other, and needs no server. Formats that Kanso
  cannot open, such as PDF, are marked. Your account needs the permission to download.
- **Finished books** are marked as played on the server. If it cannot be reached, Kanso tells it later. In the actions of a book (`⋮`),
  _Mark as read_ and _Mark as unread_ do the same by hand. Paging back in a finished book changes nothing on the server.
- **Exact place**: with the plugin [BookReader](https://github.com/codevardhan/jellyfin-plugin-bookreader) on the server, switch on _Bookreader
  plugin sync_ in the server settings. Kanso then goes on where you stopped on another device, with a way back.
- **Several servers** are possible. _Disconnect_ keeps all books that you have downloaded.

Kanso does not keep your password, only a token of Jellyfin, which stays on your device. It is not encrypted there. Without `https`, others in the
same network could read along. Android asks once whether Kanso may use the local network.

## Reading time

Settings → Reading Stats shows how long you have read, in total and for each book, and how many books you have finished. The
actions of a book (`⋮`) show its own time. A page counts for at most five minutes, so a phone that you put down does not
count as reading. Nothing of this leaves your device.

## Backup and restore

Settings → Backup & Restore.

- **Export Backup (.json)** saves one file: `Documents/Kanso/kanso-backup-<date>.json` on Android (11 or newer), a download in the browser.
  It has your places in all books, bookmarks, highlights and notes, series, shelves, glossaries, saved words, reading time
  and settings.
- **Not in there**: the books themselves, dictionaries, imported fonts, and everything secret, such as passwords, the sign-in to Jellyfin
  and keys for translation. So the file is safe to keep in a synced folder. It does say what you read, though.
- **Import & Merge Backup (.json)** first shows what is in a file. Nothing on the device is deleted or replaced by something older, and
  restoring the same file twice changes nothing. What you deleted after the backup comes back.
- **On another device**: add your books there first, then restore. Kanso recognizes them by their content, whatever they are
  called. Books that are missing are listed. Add them later and restore the same file again.

## Dictionaries

Kanso comes without a dictionary, because a good one is larger than the whole app. It takes one tap to get one: select a word in a book,
tap _Dictionary_ and then _Download … Dictionary_. The definition appears as soon as the dictionary is ready. Or choose one in
Settings → Dictionaries:

| Dictionary                                                         | Download | On the device | Licence              |
| ------------------------------------------------------------------ | -------- | ------------- | -------------------- |
| [Open English WordNet](https://en-word.net)                        | 9.4 MB   | 22 MB         | CC BY 4.0            |
| [JMdict and KANJIDIC2](https://www.edrdg.org) (Japanese – English) | 12 MB    | 53 MB         | CC BY-SA 4.0         |
| [FreeDict](https://freedict.org) German – English                  | 18 MB    | 51 MB         | GPL 3.0 and AGPL 3.0 |
| FreeDict English – German                                          | 17 MB    | 42 MB         | GPL 3.0 and AGPL 3.0 |
| FreeDict French – English, Spanish – English (small)               | 0.2 MB   | below 1 MB    | GPL 2.0 or later     |

_Browse more languages_ shows more than 300 others from FreeDict. Their size and quality vary a lot.

- Kanso downloads the original files from the projects themselves, and turns them into a dictionary on your device. On a Pixel 10 Pro
  that takes 5 to 20 seconds, plus the download. You can cancel at any time.
- Nothing is downloaded without that tap, not even the list of languages.
- In a browser, this works while `./kanso web` runs. The projects refuse requests from web pages, so Kanso's own server passes the
  files on.
- The server of JMdict is slow at times. Stay in Kanso until the download is done.

### Your own dictionaries

_Import dictionary (.db)_ and _Download from an address_ add packs that were made for Kanso. You can build them with Node.js 24, for
example from a list of words, or if you want JMdict without the download in the app:

```sh
pnpm dict:build --jmdict JMdict_e.gz --kanjidic kanjidic2.xml.gz
adb push dict-packs/dict_jmdict-en.db /sdcard/Download/
```

A list of words has one word per line. The columns are separated by tabs, either `word, meanings` or
`word, reading, part of speech, meanings, rank`, and several meanings by `|`. `.jsonl` files work as well, also the extracts of
Wiktionary from [kaikki.org](https://kaikki.org).

```sh
pnpm dict:build --words words.tsv --id en-de --name "English – German" --language en
```

JMdict and KANJIDIC2 are the property of the [Electronic Dictionary Research and Development Group](https://www.edrdg.org/), and are
used in conformance with its [licence](https://www.edrdg.org/edrdg/licence.html) (CC BY-SA 4.0). Whoever passes a pack on has to say so, too.
See also the pages about [JMdict](https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project) and
[KANJIDIC2](https://www.edrdg.org/wiki/index.php/KANJIDIC_Project).

## Translation

Settings → Translation. Only what you select is sent, and only when you tap _Translate_.

- **DeepL API Free** needs a key from your DeepL account. In a browser, it only works while `./kanso web` runs, because DeepL
  refuses requests from web pages. Kanso's own server passes them on.
- **LibreTranslate** needs the address of a server, such as `http://192.168.1.20:5000` at home. Without `https`, others in the same
  network could read what you translate. Android asks once whether Kanso may use the local network.

Keys stay on your device. They are not encrypted there.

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
pnpm dict:build          # build a dictionary of your own (optional), see above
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
- [`docs/modules/`](docs/modules): how the parts work

## License

Kanso is free software under the [MIT License](LICENSE). It contains the work of others:

| Part                                                                                             | License                   |
| ------------------------------------------------------------------------------------------------ | ------------------------- |
| [foliate-js](https://github.com/johnfactotum/foliate-js), React, Capacitor, Zustand, Zod, fflate | MIT                       |
| Lucide icons                                                                                     | ISC                       |
| SQLite, and its build for browsers                                                               | public domain, Apache 2.0 |
| `@capgo/capacitor-fast-sql`                                                                      | MPL 2.0                   |
| SQLCipher for Android, © Zetetic LLC                                                             | BSD style                 |
| kuromoji.js                                                                                      | Apache 2.0                |

The bundled fonts Literata, Source Serif 4 and Atkinson Hyperlegible Next are licensed under the
[SIL Open Font License](public/licenses/fonts.txt).

Comic archives are opened with fflate, libarchive.js and node-unrar-js. The latter contains UnRAR, which may not be used
to build a RAR compatible archiver. [All licenses](public/licenses/archives.txt).

Readings of Japanese words come from kuromoji.js and the IPAdic dictionary of the Nara Institute of Science and Technology.
[Licenses](public/licenses/japanese.txt).
