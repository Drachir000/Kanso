# EPUB engine

How Kanso shows ebooks: `src/engines/epub/` around [foliate-js](https://github.com/johnfactotum/foliate-js).
Nothing outside this folder may import foliate-js; ESLint enforces that.

| File                  | Purpose                                                             |
| --------------------- | ------------------------------------------------------------------- |
| `foliate-wrapper.ts`  | `FoliateWrapper`: one instance renders one book into a host element |
| `seamless-scroll.ts`  | `SeamlessScrollController`: the book as one long column             |
| `visible-text.ts`     | Finds the first full line on the screen                             |
| `writing-mode.ts`     | Detects vertical and right-to-left books                            |
| `chapter-loading.ts`  | Unpacks chapters one after another, adapts their styles             |
| `section-gestures.ts` | Tells taps from links, drags and text selection; swipes, pinches    |
| `image-extractor.ts`  | Finds the original file behind an image on the page                 |
| `book-metadata.ts`    | Title, author, language and cover, without rendering                |
| `style-injector.ts`   | Places styles and margins; `@font-face` rules for every chapter     |
| `annotations.ts`      | `AnnotationLayer`: draws highlights and finds the one at a point    |
| `chapter-offsets.ts`  | Positions in characters, the same as in the search index            |
| `text-selection.ts`   | Reports selected text once the reader pauses                        |
| `text-range.ts`       | Text and boxes of a range, without readings                         |
| `text-context.ts`     | The sentence around a selection or a tapped word                    |
| `visible-area.ts`     | Boxes in a chapter as coordinates of the app; what is visible       |
| `foliate-js.d.ts`     | Types for the part of foliate-js that is used                       |

The rules without any browser code are in `src/core/`: `reading-mode.ts` (what is shown and which side
is forward), `scroll-window.ts` (which chapters stay on the page), `tap-zones.ts`, `reader-css.ts` (all style
sheets) and `publisher-css.ts` (changes to the book's own styles).

foliate-js is a pinned git commit plus `patches/foliate-js@0.0.0.patch`. [Decision 008](../DECISIONS.md)
says why and what the patch changes. It loads on demand, with the first import or opened book.

## Reading flow

```text
ReaderPage -> EpubViewport (host element, safe areas)
  -> reader-store.openBook()
     -> library-service   row and file
     -> progress-service  saved CFI
     -> font-service      FontLoader: `@font-face` rules, as long as the book is open
     -> FoliateWrapper.open(bytes, filename, cfi or passage)
           onRelocate -> store.position -> ProgressSaver (400 ms) -> `progress`, `books`
           onLayout   -> store.layout (flow, direction, detected writing mode) -> preset -> setStyles()
           onTap      -> core/tap-zones -> back | controls | forward
           onImageActivate -> ui-store.openLightbox()
           onSelectionChange -> annotation-store.selection -> SelectionMenu
           onHighlightActivate -> HighlightEditor
           onKanjiTap -> hint-store, only while Kanji Hint Tap is on
           onKeydown  -> arrow keys

SettingsSheet -> settings-store (theme, presets, fonts, flow, furigana), reader-store.setWritingMode()
  -> FoliateWrapper.setPreferences() / setStyles()   changes the open book in place
```

`openBook()` returns the function that closes the book. It must be safe to open and close at any
moment, because React mounts components twice in development.

## Position and resume

A CFI is a pointer into the text of the book. Kanso stores the one foliate-js reports, unchanged.
The danger is overwriting it with a wrong one. These rules prevent that:

1. **Positions before the saved one is reached are dropped.** On open, foliate-js first reports the
   start of the chapter and only then the requested position.
2. **Only `reason: 'navigation'` is saved.** Showing a book (`open`) or changing its look (`layout`) is
   not progress.
3. **Layout changes do not move the reader.** After a rotation, foliate-js reports the new page with
   the reason `anchor`. That is ignored, so turning the phone back leads to the same page.
   - Exception: right after a chapter appears, foliate-js may first count its pages wrong and correct
     itself through `anchor` events. The wrapper passes those on, with the original reason, as long as
     chapter and view size are unchanged. Without this, a percentage could stay wrong.
4. **An unusable CFI falls back** to its chapter, or to the start of the book. Because of rule 2, the
   stored value stays until the reader turns a page. If `open()` also gets a percentage, that comes first. It is
   where the page _ends_, so the wrapper goes to just before it.
5. **Switching modes and changing styles starts from the reader's place**, not from what is on the screen.
   `place` in the wrapper is the last CFI that came from navigation. So trying out every mode or dragging
   a slider to its end and back always leads to the same page, although the text breaks differently.

The saver writes 400 ms after the last page turn, and at once when the book closes or the app is
hidden (`NativeHooksAdapter.onAppHidden`). [Decision 010](../DECISIONS.md) explains why it does not
use a transaction.

`percent` counts the visible page as read, so the last page is 100. `scroll_fraction` is the position
within the chapter.

## Changing the mode of an open book

foliate-js decides about the direction of a chapter only while loading it. So a new flow or writing mode
builds a new `foliate-view` with the same code that opens a book. This runs in the navigation queue:

1. Report scrolling that has not been reported yet.
2. Close the view. `opening` is true from now on, so nothing it reports counts.
3. Open a new view at `place` and report it with the reason `layout`.

Switching several times quickly builds only what is wanted last. `needsNewPages()` skips the work if
nothing visible changes.

## Styles

`setStyles()` takes any of four parts. Each is applied in the cheapest way that works for it:

| Part        | Contains                                | How it is applied                                        |
| ----------- | --------------------------------------- | -------------------------------------------------------- |
| `paint`     | Colours, furigana, dimmed images        | Replaces the style sheet. Must never move text           |
| `layout`    | Font, size, spacing, alignment, hyphens | Replaces it, counts pages again, returns to `place`      |
| `margins`   | Top, bottom, side                       | Same as `layout`                                         |
| `fontFaces` | `@font-face` rules                      | An own `<style>` per chapter, only when the fonts change |

**Reflow.** `restyle()` waits in the navigation queue. If a slider sends changes faster than that, only the
latest is applied. Then: apply, `renderer.render()` (counts pages at once), wait for fonts that are used for
the first time (1 s at most), `renderer.goTo(place)`, report with the reason `layout`. foliate-js would keep
its own anchor, but after paging back into a chapter that is only "the last page", and a different size
would move the reader. While scrolling, the controller keeps the text in place through `realign()`.

**Fonts.** Each chapter is a document of its own and knows no fonts of the app. `FontFaceInjector` adds the
rules to every chapter on its `load` event. They are not part of the main sheet, because the browser creates all
fonts of a sheet again whenever its text changes, which would flicker. Addresses must be absolute, since a chapter
has a `blob:` address. `FontLoader` owns the Blob URLs of imported fonts. It frees them when a font is deleted
or the book is closed. The settings sheet uses the same rules for its previews.

**Margins.** foliate-js has one percentage for both sides and the space between columns. Kanso sets that to
almost zero (not zero: page counts are rounded up) and uses padding:

| Shown as                    | Top and bottom            | Side                                   |
| --------------------------- | ------------------------- | -------------------------------------- |
| Horizontal pages, scrolling | padding of `foliate-view` | padding of `<body>`, repeated per page |
| Vertical pages              | padding of `foliate-view` | padding of `foliate-view`              |

The padding of the host itself is only for the camera cutout and the line with the percentage.

**The book's own styles** are changed while a chapter is unpacked (`publisher-css.ts`,
[decision 015](../DECISIONS.md)): absolute text sizes become relative, and normal weight and plain alignment can be
replaced through `--kanso-font-weight` and `--kanso-text-align`.

**Vertical text**: paragraph spacing uses `margin-block`, which is beside the paragraphs there. Line height is
the distance between columns, and letter spacing runs downwards. Readings (`<rt>`) keep their own spacing.

**Dimmed images** are a `filter` in `paint`, which changes no layout. The image viewer shows the original from the book and never
gets one.

**Pages with a fixed design** get no styles and no margins. Only the dimming applies, as a `filter` on the whole view.

## Continuous scrolling

foliate-js can scroll, but only within one chapter. `SeamlessScrollController` replaces its paginator and
offers the same interface, so `foliate-view` still handles links, CFIs and the table of contents.

**Stitching.** One scroll container holds one iframe per chapter. A new chapter is put at its final place
right away, but hidden and without height, because moving an iframe loads it again. Once its fonts are
ready (1 s at most), it is measured and takes up space.

**Window.** A visible chapter always has both neighbours ready, plus two screens of text each way. A
chapter is removed only if three screens remain without it, so nothing is loaded and dropped in turns.

**Nothing jumps.** The browser's own scroll anchoring is off. The controller remembers a piece of text and
its distance from the top edge (`anchor`). Every change goes through `realign()`: apply it, then scroll so
that the text is back in place, plus whatever the reader has scrolled since. Rules:

- Never change the height or number of chapters outside `realign()` or `moveTo()`.
- Read `scrollTop` back after setting it. It is rounded and stops at both ends of the book.
- Chapters above are changed only while the text rests, unless less than a screen is left there.
- A jump is finished only when text fills the screen, at the end of the book from above as well.

**Position.** It is reported every 200 ms while scrolling and once at the end. The CFI points to the first
line that is not cut off. The numbers describe the screen as a jump to that line would show it, so they are
the same after a restart. Chapters without text report nothing, rather than something wrong.

**Taps on the sides and arrow keys** scroll by 90 % of a screen. The movement is animated in small relative
steps, because the browser's own smooth scrolling stops when a chapter is added above. All other keys are
left to the browser, except the space bar, which it does not pass on from inside a chapter.

**Highlights**: like the paginator, the controller sends `create-overlayer` for every chapter and keeps the SVG next
to its iframe. `fit()` draws it again, because every change of size goes through there.

## Vertical and right-to-left books

`books.writing_mode` is the reader's choice for one book. `auto`, the default, means what is detected each
time the book is opened:

1. `primary-writing-mode` or `page-progression-direction` in the package.
2. The styles of the longest chapter: `writing-mode` with or without prefix, through imports. A rule counts
   only if it applies to `<html>` or `<body>`, because common templates contain rules for both directions.
3. The same chapter once it is on the screen, which corrects the first two.

With `auto`, chapters stay as the publisher made them, so a horizontal imprint in a vertical book stays
horizontal. A choice is enforced on every chapter with `!important` and the `dir` attribute.

**Forward is where the next page comes from**: right in `ltr`, left in `rtl` and `vertical-rl`.
`stepTowards()` decides that for taps, arrow keys and swipes alike. It applies to the whole book.

**Scrolling always shows horizontal lines** ([decision 014](../DECISIONS.md)), so forward is on the right there.
Vertical books remember their flow separately (`verticalReadingFlow`).

**Pages**: foliate-js puts vertical pages below each other and splits them into two tiers on phones. The
wrapper asks for one tier and turns pages without sliding, which would go up instead of sideways.

**Pages with a fixed design** cannot be scrolled or restyled. A choice only changes which side is forward.

## Furigana

Only `<ruby>` that the publisher wrote is styled. The engine never adds any. Readings that the reader asks for float over the
page, see [japanese-nlp.md](japanese-nlp.md).

- `ruby-position: over` means above horizontal and to the right of vertical lines.
- Japanese text gets a line height of 1.75, unless the book sets one. Below that, lines with and without
  readings are spaced unevenly.
- "Dim" sets the opacity to the theme's `furiganaDim`. "Hide" uses `visibility`, not `display`:
  the text must not move, and no CFI may change its page.
- Books that name no font get one with vertical metrics. Without them, characters overlap. The default on
  some Linux systems is such a font.

## Images

Images are shown without anything on top of them. `onImageActivate` reports a tap or pinch on one, with a promise
for the file.

**Finding the file.** foliate-js replaces every address in a chapter with a `blob:` URL, so the page does not know
where an image came from. `extractImage()` parses the original chapter again, takes the image at the same position
and resolves its address with `section.resolveHref()`, the function that foliate-js uses for showing it. Then
`book.loadBlob()` unpacks the entry. MOBI and FB2 have no paths. There, and for `data:` images, the bytes come from
the address on the page, which are the original ones too, and the file is called `image.<ext>`.

**What counts as an illustration** (`illustrationAt()`): `<img>` and SVG `<image>` with a file from the book, at
least 48 px on both sides. Smaller ones are rare characters or ornaments, and belong to the text.

| Touched                      | Tap                   | Pinch    |
| ---------------------------- | --------------------- | -------- |
| Illustration                 | opens it              | opens it |
| Illustration inside a link   | follows the link      | opens it |
| Image in a fixed-layout book | turns pages, controls | opens it |
| Small image, text            | turns pages, controls | nothing  |

In fixed-layout books a page usually is one image, so nothing would turn pages otherwise
([decision 019](../DECISIONS.md)).

**Pinches** (`detectPinch()`) are reported once the fingers have spread by 16 px. After that no movement reaches
foliate-js, but the end of the touch does. It has to: the first finger may already have moved the page, and only
the end makes foliate-js put it back.

## Highlights

`AnnotationLayer` belongs to `FoliateWrapper`, not to a view, because every change of the reading mode builds a new
view. It knows all highlights of the book and draws those of each chapter when that chapter appears.

```text
chapter loads -> renderer sends `create-overlayer`
  -> foliate-view creates an Overlayer (an SVG next to the iframe, in the app's document)
  -> AnnotationLayer: CFI -> range -> boxes of the lines -> <rect> per line
```

The same code serves pages, continuous scrolling and vertical text. Only the boxes differ. The iframes stay
without `allow-scripts`, since nothing has to run inside of them.

- **Boxes come from the text nodes** ([decision 035](../DECISIONS.md)), so whole paragraphs and readings are left out.
- **Colours** are CSS variables on `<html>` (`highlightVariables()`), which reach the SVG by inheritance. A change of
  the theme draws nothing again. `core/highlight-colors.ts` keeps text readable on every theme, also on the custom one.
- **Blending** is set on the `<svg>` itself ([decision 034](../DECISIONS.md)).
- A CFI that is not in the book any more is skipped. The highlight stays in the notebook.
- **Pages with a fixed design** have no layer to draw on in foliate-js. Text there can only be copied.

## Selected text

`watchSelection()` is attached to every chapter, because each has a selection of its own. It reports 150 ms after the
last change: Android's handles send nothing when the finger is lifted. With a mouse it waits for the button.

- Selecting in one chapter clears the selection in all others.
- A long press often hits a reading instead of its word. `wordOfReading()` then selects the word.
  Android shows no handles for a selection made by a script.
- `TextSelection` holds everything that the menu needs, so it does not matter if the browser drops the selection
  when a button is touched.
- The box moves along while scrolling. A selection that is completely out of sight is given up. Page turns alone do not
  remove one in foliate-js.
- While a page turns, its frame moves under the finger. So `detectTaps` measures in screen coordinates how far the finger
  moved. In those of the frame, a finger that keeps still seems to be dragging, and the tap is lost.
- `selectionchange` arrives up to a frame later than the tap that caused it. So `detectTaps` asks the browser whether
  something is selected and never relies on the last report.

`context` is the sentence around the selection, in the characters of `ChapterTextBuilder`.

**A tap does one thing**, in this order: remove a selection, follow a link, open an image, explain a kanji (only if
`setKanjiTapMode()` is on), open a highlight, and only then turn the page or show the controls. If the selection menu or the highlight editor is open, the tap only closes it
(`reader-store.onTap`).

## Jumps

`reader-store.jumpTo()` is the only way to jump from the contents, bookmarks and notebook. It pushes the place before
the jump to `ui-store.returnStack`, unless the reader did not move. `returnFromJump()` leads back. The rules are in
`core/navigation-history.ts`. A spot contains the id of its book, because `jumpToBook()` may lead to another one. See
[search-and-series.md](search-and-series.md#jumps).

`goTo()` and `open()` also accept a `Passage` in characters. `showPassage()` passes a function to `renderer.goTo()`, which
finds the range once the chapter is there. `AnnotationLayer.setFound()` then draws a frame around it, on the same layer as
the highlights. It disappears as soon as the passage is no longer on the screen.

`resume()` goes to a position from another device, with the same fallback to the percentage
([jellyfin.md](jellyfin.md#sync)).

## Staying next to a word

`followPassage()` returns where a passage is on the screen, and calls back once as soon as it is somewhere else: after
scrolling, while a page moves, and after every change of the layout. Of a passage on two lines, it is the place of the first one. In books
with a fixed design, foliate-js does not say which chapters are shown, so the wrapper remembers their numbers itself.

## Taps, swipes and keys

Every chapter is a separate document in an iframe. Its events never reach the app's document.

- **Taps**: `detectTaps()` is attached to every chapter document and to the host. Coordinates are
  converted, because the iframe is as wide as all pages of the chapter together.
- **Ignored**: links, form and media elements, movement over 10 px, presses over 500 ms, and clicks
  that create or remove a text selection. Chromium does not remove one if an image is tapped, so
  `detectTaps()` does.
- **Swipes**: foliate-js moves the page along with the finger if the pages of the chapter lie side by side
  in reading order. Everywhere else, such as in vertical text, `detectSwipes()` takes the touch over and
  turns one page per swipe. Neither causes a click.
- **Brightness**: `setEdgeDrag()` attaches `engines/edge-drag.ts` to every chapter document, before the other gestures. Once a drag in
  the strip beside the left edge is clearly vertical, it takes the touch over. Everything else, such as taps, swipes, long presses and
  Android's Back, passes as if it was not there. A mouse only counts in the empty margin, because over text it selects
  ([decision 068](../DECISIONS.md)).
- **Keys** are forwarded from chapter documents through `onKeydown`.
- **Known limit**: taps act at once instead of waiting for a possible second one. A double-click in a
  side zone therefore turns the page instead of selecting a word. Dragging and long presses select.

## Layout rule

The size of the host must not depend on the controls or on Android's system bars. Every change of size
breaks the text into different pages. So the controls lie on top of the page, and the footer always has
the height of the taller of 3 rem and the navigation bar. The keyboard of a phone makes the window shorter, too:
`useSteadyHeight()` keeps the height of the reader while a note is written.

## foliate-js traps

- `goTo()` during a page turn is **silently ignored**. All navigation goes through one queue.
- A chapter is laid out by the direction of its own `<body>`, not of the book. Chapters may differ.
- The loader counts who uses a file, but **loses count** when two chapters load at once or one loads twice.
  `manageChapterLoading()` puts everything in one line. Never call `section.load()` around it.
- `goTo()` with a CFI for a missing chapter shows a **blank page** without an error.
- `View.close()` does not free the book. `destroy()` must also be called on the book, and again once
  a chapter that was still loading has finished. Otherwise its object URLs leak.
- After removing the view, a running `open()` may never resolve.
- For a moment, the iframe of a loading chapter holds a document **without `<html>`**. That is rarely
  visible on a fast machine, but on a slow one a resize in that moment broke the layout code. The patch
  hides the document until it has loaded; the chapter then gets its layout from the current size.
- A page turn that was still moving when the book was closed asks for the next chapter. The wrapper
  leaves such requests unanswered, because nobody would free that chapter.
- `View`'s own `relocate` event has no reason. The wrapper listens to the renderer instead.

## Testing

- `tests/fixtures/synthetic-epub.ts` builds EPUB 2 and 3 files in memory. Paragraphs are marked
  `[chapter.paragraph]`, so a test can check which page is visible.
- `tests/e2e/epub-*.spec.ts` drive the engine without the app, through `engine-helpers.ts`.
  `reader.spec.ts`, `reading-modes.spec.ts`, `reader-settings.spec.ts`, `lightbox.spec.ts` and `annotations.spec.ts`
  use the whole reader.
- `drawnHighlights()` and `linesOf()` in `book-helpers.ts` compare highlights with the text below them, to the pixel.
- `tests/fixtures/images.ts` has images with their SHA-256. `PLATE` contains metadata, which any program that
  encodes it again would drop. `touch-helpers.ts` sends real touches with several fingers.
- Do not build (`./kanso apk`, `pnpm build`) while browser tests run. The dev server notices the new files and
  reloads the pages under test.
- `tests/fixtures/synthetic-font.ts` builds a font whose characters are all 1.25 em wide. A test can tell by
  the width of the text whether a chapter really uses it.
- `holdChaptersWhileLoading()` in the engine tests keeps chapters half-loaded on purpose. To look for
  other timing problems, run on two cores like CI:
  `taskset -c 0,1 pnpm exec playwright test epub read --repeat-each 10 --workers 4`
- **Never use Playwright locators inside a book.** They add listeners to the page, which the sandbox
  blocks with a console error on every click. Use `chapterFrame(page).evaluate()` and `page.mouse`.
  While scrolling, several chapters are on the page: use `chapterFrames()` or `paragraphs()`.
  Trace snapshots do the same, hence `BOOK_TRACE`.
- In Vitest, parse books in the Node environment with `installDomParsing()`. The `Blob` of jsdom
  corrupts cover images.

## Not covered yet

- Fixed-layout books cannot be highlighted.
- MOBI, AZW3 and FB2 are accepted and use the same path, but no test covers them.
- Images that a book loads from the internet are not blocked.
- Vertical text set on an element inside `<body>` instead of the page itself is not detected.
- While scrolling, wide tables and code are cut off at the edge of the screen.
