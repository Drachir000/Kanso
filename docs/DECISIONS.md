# Decisions

Non-obvious choices and their reasons. Check here before "fixing" something that looks odd.

## 001: SQLCipher on Android, for FTS5 only

**Context.** The schema needs FTS5 with the `trigram` tokenizer. Android 17's SQLite (3.50.6, checked
on a Pixel 10 Pro) is built without FTS5, so the first migration fails with fast-sql's default mode.

**Decision.** Open the database in fast-sql's `encrypted` mode with
`net.zetetic:sqlcipher-android`, which bundles a SQLite that has FTS5. The key is a constant.

**Consequences.**

- About 1 MB of native code per CPU architecture.
- `kanso.db` can only be opened with SQLCipher and the key from `android-db.ts`.
- This is not protection for secrets. The app sandbox is.
- Keep the SQLCipher version equal to the one fast-sql compiles against (its `build.gradle`).

**Rejected.** Patching fast-sql to bundle plain SQLite (must be redone on every update). A different
schema on Android (breaks the schema lock).

## 002: sqlite-wasm directly on the web, with the SAH pool VFS

**Context.** fast-sql has a web mode, but it is built on SQLite's Worker1 API, which the SQLite
authors have deprecated and advise against. It also pins sqlite-wasm 3.53, which lacks
`preserveOnInitFailure`.

**Decision.** Use `@sqlite.org/sqlite-wasm` in our own worker with the `opfs-sahpool` VFS.

**Consequences.**

- FTS5 with `trigram` is included. Unit tests run the same engine in memory.
- Fastest OPFS option according to SQLite's documentation.
- One tab at a time. WAL requires exclusive locking on the web anyway, so other VFSes would have the
  same limit.
- A pnpm override gives fast-sql the same sqlite-wasm version, so only one WASM file is bundled.

## 003: No COOP/COEP headers

The SAH pool does not need them. Leaving them out also avoids `require-corp`, which would block
images from other servers, such as Jellyfin covers. Do not add them without a concrete need.

## 004: Kotlin without a Kotlin Gradle plugin

Android Gradle Plugin 9 compiles Kotlin itself. Applying `kotlin-android` in addition breaks the
build. `KansoNativePlugin.kt` sits next to `MainActivity.java`, and `MainActivity` registers it
before `super.onCreate()`, because Capacitor only discovers plugins from npm packages by itself.

## 005: `./kanso phone` does not use `cap run --url`

That command temporarily edits the tracked `AndroidManifest.xml`, which stays modified if it is
interrupted. Instead, `capacitor.config.ts` reads `KANSO_LIVE_RELOAD_URL`, which only affects a
git-ignored file. `./kanso apk` syncs again and refuses to package a live-reload address.

`adb reverse` makes the dev server reachable as `localhost` on the phone. That needs neither Wi-Fi
nor Android 17's local network permission.

## 006: Services between UI and adapters

Layers may not be skipped, so the UI cannot call adapters. `app-startup.ts` and `settings-service.ts`
were the first ones. Every feature that touches the database, files or Android gets its own.

## 007: `@capacitor/app` for the Back gesture

Without it, Back closes the app even from Settings. With it but without a listener, Back does nothing
on the first page. `android-back-button.ts` handles both cases.

## 008: foliate-js from a pinned commit, with a patch

The npm package `foliate-js` was published by an account unrelated to the author, from a commit that
is not in the author's repository. Kanso uses the author's repository at a fixed commit instead.
`patches/foliate-js@0.0.0.patch`, applied by pnpm, changes five things:

- **No PDF and no comics.** The bundled `pdf.js` breaks `vite build`, and comics must not go through
  this engine anyway.
- **No scripts in books.** See decision 009.
- **No access to half-loaded chapters.** `View.document` is null until the chapter has loaded, and
  everything that reads it checks for that. Without this, a resize while a chapter loads, or closing a
  book during a page turn, caused uncaught errors. A swipe that is still moving when its view is closed
  no longer loads another chapter.
- **Another renderer.** `View.open()` accepts one as its second argument. See decision 013.
- **SVG images with a plain `href`.** foliate-js only replaced `xlink:href`, so others stayed invisible.

To update: change the commit in `package.json`, run `pnpm patch foliate-js`, apply the same changes,
then `pnpm patch-commit`. The `epub-*.spec.ts` and `lightbox.spec.ts` tests cover all of them.

## 009: Scripts inside books never run

foliate-js shows chapters in a same-origin iframe that allows scripts. A script in a test book really
ran. On Android it could also reach Capacitor's native bridge, and with it the library and files. The
patch removes `allow-scripts` from the sandbox. Books with interactive content lose it.

foliate-js allows scripts because of a [WebKit bug](https://bugs.webkit.org/show_bug.cgi?id=218086)
that otherwise swallows events. Chromium, Android's WebView and Firefox are not affected. Safari would
be, so taps on pages would probably not work there.

Links open only if they start with `http`, `https` or `mailto`.

## 010: Saving the position without a transaction

`saveProgress()` sends two single statements, `progress` first, without waiting in between. It often
runs while the page is closing. Then only statements that were already sent still arrive, and a
`BEGIN` without its `COMMIT` would lose the position. The first statement alone is enough to resume.
If the second is lost, the library shows an outdated status until the next page turn.

Measured in Chromium: 16 of 16 positions survived leaving the page right after a page turn.

## 011: Immersive mode only on Android

In a browser, `setImmersiveMode()` means fullscreen, which would switch the whole window back and
forth whenever the controls appear. `system-service.ts` calls it on Android only.

## 012: Panels are part of the browser history

Opening the table of contents or a dialog adds a history entry (`ui-store.ts`, `panel`). That way
Back closes the panel first, on Android and in the browser, without any special handling.

## 013: An own renderer for continuous scrolling

foliate-js has a `scrolled` mode, but it shows one chapter at a time and stops at its end. Joining chapters
inside it would have meant rewriting its largest file in the patch. `SeamlessScrollController` is a separate
element with the same interface instead. The patch only lets `View.open()` accept it, and stops a swipe that
is still moving from loading a chapter into a closed view.

Browsers can keep text in place on their own (scroll anchoring), but not reliably while iframes change their
height. The controller does it itself. Measured in Chromium: a fling travels as far with a chapter of
3000 px added above in the middle of it as without (982 to 1005 px compared to 980 to 1009 px).

## 014: Continuous scrolling shows horizontal lines only

Vertical text would have to scroll sideways, from right to left, against the "scroll down" that the mode
promises. So a vertical book gets horizontal lines while it is scrolled, and its own ones back with pages.
The options say so.

This is why vertical books remember their flow separately. With one setting for all books, choosing
continuous scrolling in an English novel would silently turn the lines of every Japanese one.

## 015: The styles of a book are rewritten so that they can be adjusted

Many books set `font-size: 16px`, `font-weight: normal` and `text-align: justify` on every paragraph. A size on
`<html>` then has no effect. Overriding all paragraphs with `!important` would work, but it would also flatten bold
text, small print and centred titles, which are often plain paragraphs with a class.

So `publisher-css.ts` changes the styles while a chapter is unpacked: `px` and `pt` become `rem` for text sizes,
and normal weight and plain alignment become `var(--kanso-…, <original>)`. Without a choice by the reader, the
result is the same as before. Bold, italic, centred and right-aligned text is never touched.

It works with search and replace instead of a CSS parser, on `<style>`, `style="…"` and style sheets only. The
shorthand `font: 16px …` is not covered, so such text keeps its size.

## 016: Weight, line height and paragraph spacing start as "Publisher"

Their default is `null` instead of a number. With numbers, simply opening a book would already replace its design.
Letter spacing needs no such value, because 0 changes nothing.

## 017: Three bundled fonts, and none for Japanese

Literata, Source Serif 4 and Atkinson Hyperlegible Next come from Fontsource npm packages, as variable fonts with
all weights. Together they add about 1 MB, and a browser only reads the parts it needs. Nothing is
loaded from the internet.

A Japanese font would add several MB per weight. Android ships Noto Serif and Sans CJK, and desktops have their
own, so "Mincho" and "Gothic" are lists of system fonts. Anything else can be imported.

## 018: The app adapts a custom theme, books do not

Pages use exactly the chosen colours. The app around them uses the same background, but falls back to black or white
if text or links would be hard to read (contrast below 4.5 and 3). Otherwise a bad choice could hide the setting that
undoes it. All other colours of the app are mixed from background and text.

## 019: In fixed-layout books, only pinching opens an image

Tapping an illustration opens it, except in books with a fixed layout. Every page of a picture book or manga EPUB is one
image, so a tap could never turn the page or show the controls. Known limit: with a mouse, there is no way to open
these images.

## 020: Images reach the gallery through a file

`exportImageToGallery` takes the path of a file in the cache instead of the image as base64. Capacitor 9 sends
messages within the process, so Android's 1 MB limit for Binder does not apply. But an image of 20 MB would become a
text of 27 MB that is copied several times. The adapter writes the file in pieces of 3 MB, Kotlin copies it as a
stream, and the adapter deletes it in any case. Measured on a Pixel 10 Pro: about 3 seconds for 18 MB.

Android 8 and 9 would need the permission for the whole storage. Kanso does not ask for it, so saving fails there with
a message.

## 021: The image viewer handles gestures itself

- **No library and no React state while a finger moves.** Less than 300 lines with Pointer Events are enough, and the
  element is changed directly.
- **`will-change` only during a gesture.** Chromium keeps the resolution an element had before as long as it is
  set, so an enlarged image would stay blurry.
- **Taps come from `pointerup`, not from `click`.** Chromium leaves out the click of the first tap after a flick, even
  when that was long ago. A double tap would then count as a single one. `click` is only used without a pointer, that
  is by keyboards and screen readers.
- **A single tap waits 300 ms**, because it may become a double tap.

## 022: libarchive.js is used without its own `Archive` class

The class cannot tell an error from the end of the archive, never rejects if a file cannot be opened, and opens the
archive again for every page without closing the previous one. It also starts a worker of its own, inside ours. So
`libarchive-reader.ts` calls the WASM module of the package directly. That path is not documented, so check it when
updating the package. `wasm-modules.d.ts` describes what is used.

Every archive gets its own instance, because WASM memory can grow but never shrink. The module is compiled once.

## 023: UnRAR helps where libarchive gives up

libarchive cannot read solid RAR4 archives, not even in its newest source code. Calibre opens them, so Kanso should
too. `node-unrar-js` is the official UnRAR as WASM (208 KB). It is loaded only for solid or old RAR4 files and for
RAR files that libarchive fails on. libarchive stays the first choice, because it can unpack single pages.

The license of UnRAR forbids using it to build a RAR _writer_. The RAR files for tests come from our own small
writer. It follows the public description of RAR5 and the unpacking code of libarchive, not UnRAR.

## 024: Archives are checked before they are unpacked

libarchive reads a RAR5 file that was cut off as a shorter one without any error, and does not mark every encrypted
file. A half downloaded volume would then lose its last chapters silently. `archive-headers.ts` walks through the
headers and looks for the end mark. The headers also say whether the archive is solid or encrypted.

Such an archive is refused as a whole, because missing pages would only be noticed in the middle of reading. The one
exception is a ZIP file with a healthy table of contents: a page in it that cannot be unpacked is left out.

Kanso does not compare the checksums of pages. libarchive returned a damaged page that was stored without compression as
if nothing were wrong, and fflate does not look at checksums. So a damaged picture can go unnoticed until it is shown.

## 025: Picked files are read one after another

`pickBookFiles()` returned the bytes of all chosen files at once. Ten volumes of 300 MB would have needed 3 GB. Now
it returns `{ name, read() }`, and the import reads a file when it is its turn.

## 026: `ComicInfo.xml` is read by a small scanner

A worker has no `DOMParser`, and one flat file is no reason for an XML library. The first version used one regular
expression, which took seconds for a few thousand `<` characters. The scanner goes through the text once, so a
hostile file cannot block the import. It never throws: without usable data, the file name becomes the title.

## 027: Images above 4096 px are shown as a smaller copy

Larger images can stay blank in a WebView, because the graphics chip cannot hold them. `decodeForDisplay()`
therefore shrinks them, and only them. The original bytes stay as they are and are what gets exported.

This would be wrong for webtoons, where one strip can be 800 x 20000 px: it would become 164 px wide. Decision 030 is
the answer to that.

## 028: The browser scrolls the pages of a comic, in every mode

All pages lie in one scroll container with their exact sizes, and only the few in memory have an image. CSS scroll
snapping turns the pages. No script follows a finger as smoothly, and all four reading modes share one way to move,
measure and resume.

Snapping has a flaw with pages that are longer than the screen, such as a wide page at full height: a fast swipe
stopped somewhere inside of it (in Chromium and on the Pixel, at 2.2 screens instead of 2). So such a page offers only
its start and its end to snap to, until it has been reached. `ComicScroller` then marks it with `data-settled`, and it
can be panned freely. With that, both stop exactly on every edge.

## 029: The size of every page is read from its first bytes

Pairs of pages, the length of a webtoon and the exact place to resume at depend on the shape of all pages, also of
those that are not loaded. Decoding them all first would make every comic slow to open. `core/image-size.ts` finds the size in the first
64 KB while the worker lists the archive. An unreadable size counts as 2:3. When a page is decoded, its real size
replaces the first one, for example for a photo that is stored rotated, and the reader stays at the same place.

## 030: Long strips are shown in columns from one copy

A strip above 4096 px is cut into pieces, which stand next to each other on **one** copy, like the columns of a
newspaper. The page puts them below each other again. 800 x 20000 px stays 800 px wide that way. One image per piece
would have been simpler, but then the number of images in memory would no longer be the number of pages.

Every piece has a margin of 8 px that repeats what is next to it. Otherwise scaling would blend the edges with the
empty space and show lines. Only `ComicPreloader` asks for columns. The image viewer still shows the original.

## 031: A tap in a comic waits 200 ms

A double tap anywhere opens the original page and must not turn the page before. So a single tap can only count once a
second one is ruled out. Swipes and keys do not wait. The other choice was to turn the page at once and turn it
back later, which would flicker and could save a wrong position.

## 032: The reading mode of one comic is a setting

`books.writing_mode` is for ebooks, and its CHECK allows neither vertical pages nor webtoons. The schema is locked, and one
small choice is no reason for a migration. So the setting `comicReadingModes` maps the id of a book to a mode. Removing
the book removes the entry.

## 033: Android's toolbar for selected text is emptied, not refused

Its "Copy", "Share" and "Web search" would lie on top of Kanso's own menu. If the WebView is denied the toolbar
altogether, Chromium may drop the selection with it. So `KansoWebView` lets it start and removes every entry. An empty
toolbar is invisible, and the handles keep working. The text classifier has to be off as well, or a "Define" button stays.
Tried on a Pixel 10 Pro with Android 17.

The cost is a copy of a layout file of Capacitor. It is the only way to use another WebView class.

## 034: Highlights blend with the page on the `<svg>` itself

Highlights lie above the text, so an opaque colour would hide it and a translucent one would make it paler. `multiply` on
light themes and `screen` on dark ones change the background and leave the text nearly as it is. An outermost `<svg>`
is a layer of its own, so a blend mode on a group inside has no effect on the page. It has to be on the `<svg>`.

## 035: The boxes of a highlight come from text nodes

`Range.getClientRects()` also returns the whole box of every paragraph inside the range, and the readings above kanji.
A highlight over two paragraphs would fill the margins. `textRects()` therefore asks for the boxes of each text node and
skips `<rt>`. The same walk collects the text, so quotes and copied text contain no readings.

## 036: One drawer for contents, bookmarks and notebook

Three more buttons would leave about 90 px for the title on a phone. The tabs replace each other in the browser history
(`replacePanel()`), so Back closes the drawer at once instead of going through the tabs.

`history.back()` takes effect later. A panel that was opened in the meantime would be the one that it closes. So
`ui-store` waits with opening until the last panel has left the history.

## 037: Exports get the date and time in their name

A notebook may be exported many times. Writing the same file again would silently replace notes that the reader has added
to it. The file goes to `Documents/Kanso`, not through Android's share menu: that needs another plugin, and sharing is
possible from any file manager.

## 038: Notes are saved when their field closes

There is no "Cancel". Tapping the page, Back, Escape, turning the page and leaving the app all save what was typed,
because losing a note is worse than keeping an unwanted change. Deleting can be undone from the message that follows.

## 039: The search index is written without a transaction

All code shares one database connection. Whatever is saved while a transaction is open becomes a part of it, and is lost
if the app is closed before the end. Indexing a long book takes seconds, in which the reader turns pages. That would put
decision 010 at risk.

So each batch is two statements that are complete on their own. The price is that a batch can become a part of
somebody else's transaction, and disappear with it. That is why `fts_indexed` is only set if the number of indexed
paragraphs is right. Otherwise the book starts again. Deleting does use a transaction, since it is short.

Measured in Chromium: 12,400 paragraphs took 5.2 seconds, and no frame took longer than 17 ms.

## 040: One piece of code counts characters, in the index and on the page

The guard against spoilers compares a place on the page with places in the index. Two implementations would sooner or
later differ by a few characters, and give away a sentence. `ChapterTextBuilder` only sees tags and text, so the worker
can feed it from the file, and the reader from the DOM. A worker has no DOM parser, and a CFI cannot be compared
in SQL.

## 041: A look into another volume is not reading

Whoever looks up a name in volume 1 while reading volume 2 must not lose their place in volume 1, or find it at the top of
"Continue reading". So nothing is saved there until "Stay here". The other volume replaces this one in the
history. Otherwise Back would lead through both books.

## 042: Contents pages are left out of the search index

They are usually at the start of a book, before every cursor, and list the titles of all later chapters. "The Death of …"
would be the first mention. Only paragraphs that mostly consist of links are dropped, so text on the same page stays.

## 043: Names match whole words, and pinning may create a series

A trigram index finds `Al` neither at all nor sensibly: it is a part of `also` and `half`. For first mentions, a match has
to start where a word starts, and short terms have to be complete. Japanese has no such borders, so there every match counts.

The glossary belongs to a series, but the app cannot group books yet. The first entry therefore creates a series, named after
the book unless the reader changes that. The book gets no volume number, because guessing one could reveal later
volumes.

## 044: Books in the explorer are read in place, and never deleted

On Android, a file from the explorer or a watched folder is not copied. A collection of manga can easily have 100 GB,
which nobody wants to have twice. Removing the book deletes the row, the cover and the text in the search index, but not the file.
This does not depend on a check somewhere: `FileSystemAdapter` has no method that deletes or changes a file of the reader.

The price: files can be moved or deleted at any time. The reader then says so, and position, notes and series stay.
Importing the same content from its new place connects both again, by its hash.

In a browser, all books are copied. Access to a folder of the computer can end with every restart, and a library that asks for
permission before every book would be of little use.

## 045: Files from other apps are copied, unless they have a real path

The right to read a `content://` address from "Open with" ends when the activity does. Without a copy, "Continue Reading" would
fail after the next restart. Kotlin copies from stream to stream, so the size does not matter. The same applies to files
from "Import book". A `file://` address that can be read stays readable, so that one is not copied.

## 046: Novel and manga of the same name are two series

They share the name but not the volumes, so in one list there would be two volumes 1, and the first mention of a name could come from
the wrong one. A series takes the kind of book that it consists of. If the reader merges both, it takes both from then on.

Names with a plain number at the end (`Dune 2`, `Fahrenheit 451`) are only grouped once there is a second one with another number. A
missing series is easier to correct than a wrong one, and a series of one volume is of no use to anybody.

## 047: Decisions of the reader are remembered next to the schema

`auto_detected = 0` protects the name of a series, but does not say what it was called before, or that a book was taken out on
purpose. New tables would need a change of the locked schema. So there are records in `app_settings`, like the reading modes of
comics (decision 032). They are read and written by `library-records.ts` only, and entries of deleted books and
series are removed with them.

## 048: Series of EPUB 3 are read past foliate-js

`epub.js` contains `a ?? b ? x : y`, which JavaScript reads as `(a ?? b) ? x : y`. So as soon as a book has an EPUB 3
collection, it returns the name from Calibre, which is usually empty. `readSeriesMetadata()` reads the package itself, like
`readDeclaredWritingMode()` does. A patch would have to be checked with every update.

## 049: Sections do not pile up in the history

Whoever changes between Library, Explorer and Settings ten times does not want to press Back ten times. From a section, Back
always leads to the library. The history state holds the number of steps to the first page, since browsers do not tell. Folders,
series and books are real steps.

## 050: `@patdx/kuromoji` instead of `kuromoji-es`

The planned package `kuromoji-es` does not exist on npm. The original `kuromoji` is CommonJS and loads its files through
`XMLHttpRequest`. `@patdx/kuromoji` 1.0.4 is the same code as an ES module, without dependencies, with types and with a loader that
can be replaced. All 12 files of its dictionary are identical to those of the original, by SHA-256. Its main module contains
neither `eval` nor network access.

The version is exact, not a range: updates have to be read first. `patches/@patdx__kuromoji@1.0.4.patch` adds one line to
`exports`, because otherwise nobody may import the dictionary files. The code is unchanged.

The price is 17.8 MB in the app. A smaller dictionary would know fewer words, and a download on first use would
break the promise that everything works offline. The notice of the dictionary has to accompany every copy, but the package
does not contain it. It is in `public/licenses/japanese.txt`, from the original package.

## 051: Files of the dictionary end with `.bin`

Android's build tools unpack every asset that ends with `.gz` and drop the ending (`MergedAssetWriter`). The app would ask for
`base.dat.gz`, and there would be none, but only on Android. So `assetFileNames` in `vite.config.ts` renames these files, for the app and
for workers. They stay packed. The worker looks at their first bytes instead of trusting a name or a header.

## 052: A tap asks the analyzer whether it was about kanji

While Kanji Hint Tap is on, く in `行く` should explain the word, and へ in `学校へ` should turn the page. The characters alone do
not tell them apart. The engine therefore reports what may be meant, together with a function that does what the tap would have done
otherwise. The alternative was to ignore kana. But then a tap that misses the kanji by a millimetre would turn the page.

Words that have a reading from the publisher do nothing at all, even if furigana is hidden. Whoever hides it wants to be tested,
and can show it again in the settings.

## 053: The dictionary is unloaded with the book

In memory it takes about 100 MB, on a phone that Android may need for something else. Loading it again is fast enough to do
that for every book. While a book is open it stays, because whoever asks once asks again.

## 054: Dictionary packs are plain files that are only read

A pack is an ordinary SQLite file, so everybody can build one. It needs no full-text index, and therefore no SQLCipher.

- **Android** opens it with the SQLite of the system, next to `kanso.db`. fast-sql only finds databases directly in `files/`, so
  packs are `files/dict_<id>.db` there, and not `dicts/<id>.db` like on the web. Checked on a Pixel 10 Pro: both are open at the
  same time, the indexes are used, and writing is refused.
- **Web** keeps them as app files and opens them from memory with `sqlite3_deserialize()`. The storage of `kanso.db` is managed by
  SQLite and belongs to that database alone. Files that were last used with a write-ahead log cannot be opened from memory, so
  `toReadOnlyDatabase()` resets the two marks for that in the copy of Kanso.

A new pack is stored under a name of its own, checked, and only then takes the place of an older one. The file of the reader is
never opened, because SQLite may create other files next to it.

## 055: A patch makes the database on Android about seven times faster

Every query on the Pixel took 50 to 60 ms, although SQLite needed less than one. fast-sql answers over HTTP, and its server sends the
headers and the content separately. The second part then waited until the WebView had confirmed the first one, about 40 ms later.
`patches/@capgo__capacitor-fast-sql@9.0.2.patch` turns that off with `setTcpNoDelay(true)`. Now a query takes 7 to 11 ms.

Without it, no lookup could stay below 20 ms. All other queries profit as well. When fast-sql is updated, check whether the patch is
still needed: `NanoHTTPD` would have to set the option by itself.

## 056: Dictionaries have a worker of their own on the web

It is the same `sqlite.worker.ts`, started a second time. A pack of 53 MB lies in memory while it is in use, and ending the
worker is the only sure way to get that back (like decision 053). Looking up a word also never waits for the search index, which
may be writing thousands of rows at that moment.

## 057: Requests to services go through an adapter, and DeepL through a relay

DeepL refuses requests from web pages, and says so in its documentation. That is not a mistake that can be worked around in the page.

- **Android** sends them natively with `CapacitorHttp`, where the rules for web pages do not apply. Downloads: decision 061.
- **Web**: the server that `./kanso web` starts passes `/relay/deepl/v2/translate` on to DeepL, and nothing else. It keeps `Origin`,
  `Referer` and cookies to itself. If Kanso comes from another server, it says that DeepL needs Kanso's own server. The
  alternatives were a public proxy, which would see every key, or no DeepL on the desktop.
- **LibreTranslate** allows requests from every page, so the browser asks it directly.

`HttpError` only has a reason. The original errors contain addresses, and must not be shown or logged.

## 058: Capacitor writes nothing into the log of the phone

Debug builds log every call of a plugin with all its arguments. For a translation, that includes the key of the reader and the passage.
`loggingBehavior: 'none'` turns it off, for all builds. `console` still works in `chrome://inspect`.

## 059: Plain HTTP is allowed on Android

Servers at home rarely have a certificate. Android can allow plain HTTP for names that are known in advance, but not for "the local
network", so it is allowed for everything. What keeps that safe:

- Kanso only contacts addresses that the reader has typed, and the sources of its dictionaries, which all use HTTPS. Both only when
  asked.
- The settings say if an address is not encrypted and leaves the device.
- Books still cannot load anything over HTTP. Their pages belong to `https://localhost`, and `allowMixedContent` is off.

Since Android 17, addresses in the local network also need `ACCESS_LOCAL_NETWORK`. `requestLocalNetworkAccess()` asks for it when the
first request goes there, and never for servers on the internet.

## 060: Dictionaries are built on the device, from the original files

Ready-made packs would need a server of our own, and somebody who updates them. So Kanso downloads what the projects publish and builds
the pack itself, with the same code as `pnpm dict:build`.

- **FreeDict as TEI, not dictd.** Every dictionary there has a TEI release. It says what is a translation, a gender or an example, and
  contains its own licence. dictd files are plain text, laid out differently by every author.
- **In pieces.** German – English is 18 MB packed and 450 MB of XML. The readers take text in pieces of any size and never keep more
  than one entry.
- **One worker per build.** Ending it is the only sure way to free the memory of SQLite and libarchive, and also how "Cancel" works.
- **A finished file.** The worker builds the pack in memory and hands it over as a whole. An interrupted build leaves nothing.

Measured on a Pixel 10 Pro, without the download: English 4 s, Japanese 12 s, German – English 20 s. The largest process of the app
grows from about 270 MB to at most 650 MB meanwhile, and the page never stood still for more than 70 ms.

## 061: Dictionaries are downloaded through the relay, and natively on Android

`en-word.net`, `www.edrdg.org` and `download.freedict.org` refuse requests from web pages. The relay of decision 057 passes them on as
well, but only the exact paths in `core/dictionary-sources.ts`. If Kanso comes from a server without a relay, that server answers with
the page of the app. `web-http.ts` recognizes that and reports `blocked`, so the page is never taken for a dictionary.

- `ftp.edrdg.org`, which most instructions name, has no valid certificate. `www.edrdg.org` has the same files with one.
- `en-word.net/static/…` redirects to `/downloads/…` without naming the host, which leads nowhere behind a relay. So the catalog has the
  final address.
- **Android** uses `Downloads.kt` instead of `Filesystem.downloadFile()`, which cannot be cancelled: after "Cancel" it would go on
  using mobile data. It is deprecated, too.

## 062: Irregular English forms are in `dict_meta`

WordNet lists about 4,400 of them (went → go, children → child). A table for them would change the schema that every pack shares, so
they are rows of the key-value table that is already there: `form:went` → `["go"]`. Packs without them work as before.

Regular endings are tried by rule. The word itself always comes first, because "left" and "saw" are also words of their own.

## 063: Requests with a token do not follow redirects

Android's HTTP client would send the header `Authorization` on to wherever a redirect leads, even to another host. Browsers drop it,
but then the answer is a confusing 401. So such requests end with `moved`, and the reader signs in with the new address. That mostly
concerns servers that redirect from `http` to `https`, where the token should not go through the network in the clear anyway.

`HttpAdapter` therefore reports the status of an answer instead of rejecting it, and takes headers for every kind of request.

## 064: `codevardhan/jellyfin-plugin-bookreader` for exact positions

Jellyfin itself only knows whether a book is finished. Several plugins add a position. This one has a plain REST interface, and
stores a CFI for ebooks and a page for comics.

- Its interface is `GET` and `PUT /api/BookReader/books/{id}/progress`, not `/books/{id}/progress` as first planned.
- Bookmarks are one block of data that only its own reader understands. Kanso does not touch them.
- It is optional. Without it, finished books are still synced.

## 065: A sync remembers what both sides last agreed on

The plugin stores when it received a position. After a weekend offline, a page that was read on Saturday would look newer than one
that was read elsewhere on Sunday. So Kanso notes the last position that both sides had. If only one side differs from it, that one is
newer, whatever the clocks say. Times only decide if both have changed.

The notes are values in `app_settings`, one per server, since the schema is locked and they are worthless without the server.

## 066: A book only becomes unread if the reader says so

Kanso calls a book "reading" again when somebody pages back in it. If that went to the server, looking something up in a finished book
would delete the mark there. So only "Mark as unread" does that. The other way round, "played" from the server never changes a book
that was opened on this device.

## 067: The series of Jellyfin is only a fallback

If a file name contains no series, Jellyfin takes the name of the folder, such as "Books" or the author. Imported as it is, half of a
library would become one series. So it only counts together with a volume number, and only if the file itself names no series.

## 068: The brightness gesture has no element of its own

A strip over the page would swallow taps, links and selections below it. So `engines/edge-drag.ts` listens to the page itself and takes a
touch over only once it is clearly a vertical drag: 8 px far, and 1.5 times as far down as sideways. Otherwise it gives up for good.

- **Next to the edge, not at it.** Android's Back starts in the outermost 24 to 32 px. The strip begins at 32 px plus the camera cutout,
  and ends at 15 % of the width, but between 64 and 96 px.
- **The price**: while scrolling, a vertical drag in the strip changes the brightness instead. The gesture can be switched off.
- **The mouse** selects text by dragging, so in ebooks it only counts in the empty margin.
- **On the web**, a dark layer over the pages takes the place of the backlight. It is a part of the reader, so the image viewer is
  above it and never darker.

## 069: Volume keys are off by default

While a book is open, they could no longer change the volume of music that is playing. Nobody should have to find out why.

The brightness, on the other hand, only changes when somebody drags. It belongs to the window, so other apps never see it, and Kanso gives
it back whenever the reader is left or hidden.

## 070: Tap zones

- Five regions, 30 % wide at the sides. A side that turns pages covers the full height. If it does not, the top and bottom
  span the full width. With "Classic", that is exactly what Kanso did before.
- Left and right change places where pages run from right to left, through `stepTowards()` like everything else. Center, top and bottom never do.
- "Classic" follows the mode of a comic, such as top and bottom for vertical pages. Every other choice is taken literally.
- One zone always opens the controls. If the reader leaves none, the center does, and the editor says so. Otherwise nobody could get back
  to the settings of the book.

## 071: Images are dimmed with a filter

Light images are glaring on a dark page. `filter: brightness()` moves no text, needs no second copy of the image and is gone with
the next theme. It applies in dark themes only, also in a dark theme of the reader's own.

The image viewer never dims, because that is where people look at details.

## 072: Reading time without a running clock

A session has a start and the last sign of life. Its end is computed when it is over, so there is no timer that Android could stop, and
a phone that was put down with an open book does not count as a night of reading.

If Android kills the app without hiding it first, that one session is lost. A row that is updated while reading would avoid that, but
write to the database all the time.

## 073: Backups are matched by content, and only contain what is listed

The same file has another id and another path on every device, but the same SHA-256. So `file_hash` is the only thing that connects a
backup with a book. A book that is not on the device is never created, because it could not be opened.

- **A list of what is allowed.** The schema is strict, and settings are picked by name. A setting that is added later stays out until
  somebody decides otherwise. That matters most for keys and tokens, because people keep backups in cloud folders.
- `translation` is left out as a whole, also the part that is not secret. Half of a setting would overwrite the keys on the device.
- **Merging, never replacing.** Restoring twice changes nothing the second time. The later change wins where there is a time, and this
  device where there is none.
- `seriesAliases` and `standaloneBooks` travel with series and books, although they are stored as settings. They are about the library, so
  they are restored without the box for settings.

## 074: A second name for exported backups

A name with only the date is easy to find, but two backups on one day must not replace each other (decision 037). `stat()` sees most files
that are in the way. After Kanso was installed again, Android hides those of the earlier installation and refuses to write. In both
cases, the name with the time is used.

## Open points for later work

- **Remote images in books** are loaded when a page shows them, which tells their server that the
  book is being read. Blocking them needs a content security policy for the chapter documents.
