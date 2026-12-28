# Bookmarks, highlights, notes and "Peek & Return"

## Context

Kanso can open and read ebooks and comics, but the reader cannot yet mark anything or jump around without losing their place. This slice adds the parts of VISION.md Pillars 4 and 5 that need no search or dictionary:

- labelled bookmarks (ebooks and comics)
- five-colour highlights with notes
- a notebook per book with Markdown export
- a pill that leads back to the spot before a jump

The tables `bookmarks` and `highlights` already exist, so there is **no DDL change and no migration**.

**Your decision:** Android's own selection toolbar is hidden inside book pages. This needs a small native change, so `./kanso apk` is part of this slice.

**Defaults I chose (tell me if you want any of them different):**

| Topic | Behaviour |
|---|---|
| Reader controls, ebook | Bookmark button, settings, and one contents button. It opens a drawer with the tabs **Contents, Bookmarks, Notebook**. Separate buttons would leave about 90 px for the title on the phone. |
| Reader controls, comic | Bookmark button, bookmarks list, settings |
| Bookmark button | First tap saves at once and shows a small label field that does not block reading. On a page that is already bookmarked, it opens the same field with **Remove**, so a label is never lost by accident. |
| Highlight + Note | Saves the highlight at once in the last used colour (first time: amber), then opens the note field. |
| Same passage highlighted twice | Changes the colour of the existing highlight. Partly overlapping highlights are allowed. |
| `×` on the pill | Forgets all return spots, not only the newest. |
| Pre-paginated EPUBs | foliate-js has no highlight layer for them. They get Copy and bookmarks, but no highlights. Documented as a known limit. |

## 1. How highlights work in both modes

`src/engines/epub/annotations.ts` holds the highlights of the open book by id and chapter, and draws them with foliate's `Overlayer`. It is owned by `FoliateWrapper`, not by a view, because `showBook()` creates a new view on every flow or writing-mode change.

- **Paginated, including `vertical-rl`:** foliate's paginator sends `create-overlayer` after each chapter load. `view.js` attaches the overlay first, then our listener (registered in `connect()`) draws the chapter's highlights. The paginator already positions and redraws the overlay for both directions.
- **Continuous scroll:** `SeamlessScrollController.add()` sends the same event. It puts the SVG into `chapter.box`, returns `overlayer` from `getContents()`, and calls `redraw()` in `fit()`. The SVG disappears with its chapter in `removeChapter()`. Vertical books scroll horizontally set here (decision 014), and the same CFIs apply.
- **Sandbox:** all of this runs in the parent document. The iframes keep `allow-same-origin` only.
- **Rectangles** come from the text nodes inside the range, without `rt`/`rp`. `Range.getClientRects()` would also return the full boxes of enclosed paragraphs. The same walker produces the selected text and excerpts without furigana readings, and reuses the ignore list in `visible-text.ts`.
- **Overlay keys** are highlight ids, not CFIs.
- **Colours** come from `src/core/highlight-colors.ts`: fill and accent for each colour and theme. `themeVariables()` puts them on `<html>`, so they reach the overlay by inheritance and a theme change needs no redraw. Light themes blend with `multiply`, dark ones with `screen`. If blending does not work through the SVG, plain translucent fills replace it. A test requires at least 4.5:1 text contrast for all colours on all built-in themes.

API on `FoliateWrapper`: `setHighlights`, `addHighlight`, `updateHighlight`, `removeHighlight`, `clearHighlights`, `onSelectionChange`, `onHighlightActivate`, `clearSelection`, `isLocationVisible(cfi)`, `getExcerpt()`.

## 2. Selection and the action bar

- **Detection** (`src/engines/epub/text-selection.ts`): `selectionchange` and `pointerup` on each chapter document, debounced. This covers mouse dragging and Android's selection handles. It emits `{ text, cfiRange, chapterIndex, chapterTitle, rect }`, or `null` when the selection is gone. Selecting in one chapter clears a selection in another.
- **Coordinates:** the existing `toAppCoordinates()` in `section-gestures.ts` is exported and reused.
- **Placement:** pure function `placeMenu()` in `src/core/menu-placement.ts`. Below the selection on touch (away from the finger) and above it with a mouse. It flips if there is no room and is clamped to the safe areas. The bar follows while scrolling and hides while the selection is off-screen.
- **Actions use the stored payload**, so they still work if the browser drops the live selection.
- **Later actions:** `SelectionMenu` renders a list of action objects, so later features add an entry. No placeholders.
- **Gestures:** the order in `detectTaps` becomes link, image, highlight, then page tap. A tap that ends a selection does only that, including taps in the page margin. The bar, the editor and the pill are siblings of the page host, so their taps never reach it.
- **Page turns** already collapse the selection in foliate, which closes the bar. When a selection is dragged past the page edge, foliate turns the page and the selection stays.

**Android toolbar:** `KansoWebView.kt` extends `CapacitorWebView` and wraps `startActionMode()`, emptying the menu while books are being read. Returning no action mode at all is not an option, because I expect Chromium to clear the selection then. It is used through the app's own copy of `capacitor_bridge_layout_main.xml`. The app switches the normal toolbar back on for focused text fields and when the reader closes.

## 3. Peek & Return

`src/core/navigation-history.ts` (pure): `pushReturnSpot`, `popReturnSpot`; at most 20 spots; near-identical consecutive spots are merged. A spot is `{ bookId, format, locationCfi?, pageIndex?, scrollFraction, label }`.

1. A jump from Contents, Bookmarks or Notebook goes through one store action. It records the current spot, jumps, and drops the spot again if the reader did not move.
2. The pill shows `← Return to <label>`: "Ch. 3" if the chapter title contains a number, otherwise the shortened title, otherwise the percentage. Comics show "Page 12".
3. Tapping it returns to the exact CFI, or to the comic page plus its scroll position, and removes the spot.
4. Closing or switching the book clears the stack. The book id in each spot keeps it ready for jumps between volumes.

The pill sits above the bottom safe area, moves above the control bar when that is visible, and leaves room for toasts.

**Back and Escape:** bookmarks, notebook, selection bar and highlight editor become `Panel` kinds in `ui-store.ts` and use the existing history mechanism. Two additions:
- `replacePanel()` for tab changes and for bar → editor, without a new history entry
- opening waits for a close that is still running, because `history.back()` is asynchronous and could otherwise close the new panel

## 4. Storage and export

`src/services/annotation-service.ts` has the CRUD functions from your prompt, following `library-service.ts` and `progress-service.ts`, one statement per `execute()`.

- Invalid colours are rejected before the database is reached. A bookmark needs either a CFI or a page index.
- Highlights are ordered by `chapter_index`, then by position. `src/core/cfi.ts` (`compareCfi`) provides the position order, because foliate's version may only be used in the engine. A test compares both.
- `src/core/annotation-export.ts` builds the Markdown. Dates are passed in as a formatter to keep it deterministic. Only characters that Markdown would interpret are escaped.
- Two new `NativeHooksAdapter` methods, plus one for the toolbar (SPEC §4 and §5 are updated first):

| Method | Web | Android |
|---|---|---|
| `exportTextFile` | `.md` download | `Documents/Kanso/<title> <date time>.md` through the installed Filesystem plugin. The date avoids overwriting an export you edited. |
| `copyText` | Clipboard API with a fallback | same |
| `setSelectionToolbar` | no-op | plugin method on `KansoNative` |

Android 8–10 would need a storage permission for the export. There, a clear message appears instead (same policy as the image export).

## 5. Files

**New**
- Core: `highlight-colors.ts`, `annotation-export.ts`, `navigation-history.ts`, `cfi.ts`, `menu-placement.ts`, `file-name.ts` (the private rule from `image-file.ts`, now shared)
- Engine: `annotations.ts`, `text-selection.ts`
- Service and store: `annotation-service.ts`, `src/store/annotation-store.ts`
- UI: `reader/SelectionMenu.tsx`, `reader/HighlightEditor.tsx`, `reader/BookmarkLabel.tsx`, `reader/PeekReturnPill.tsx`, `panels/BookPanel.tsx` (drawer with tabs), `panels/BookmarksPanel.tsx`, `panels/NotebookPanel.tsx`
- Android: `KansoWebView.kt`, `res/layout/capacitor_bridge_layout_main.xml`

**Changed**
- Engine: `foliate-wrapper.ts`, `seamless-scroll.ts`, `section-gestures.ts`, `visible-text.ts`, `foliate-js.d.ts`
- Stores: `ui-store.ts`, `reader-store.ts`, `comic-store.ts`
- UI: `EbookReader.tsx`, `ComicReader.tsx`, `ReaderHud.tsx`, `TocPanel.tsx`, `App.tsx`, `theme-variables.ts`, `reader-themes.css`
- Adapters and Android: `native/types.ts`, `web-native.ts`, `android-native.ts`, `kanso-native.ts`, `KansoNativePlugin.kt`
- Tests: `playwright.config.ts`, `test-adapters.ts`, `FakeEngine` in `reader-store.test.ts`

Panels are modal dialogs that cover the app's toast, so they render `<Toast>` themselves, as `ImageLightbox` does. Deleting a bookmark or highlight shows a toast with **Undo**.

## 6. Order of work

1. `devlog/phase-4/slice-08/prompt.md` (verbatim) and `plan.md`
2. SPEC §4/§5, then core with unit tests
3. Service and adapters with tests
4. Engine: overlays in both modes, selection, highlight taps
5. Early check on the Pixel of the uncertain points: hidden toolbar, blending, writing to `Documents/Kanso`
6. Stores and UI
7. E2E tests, documentation, full verification, `done.md`, commit, push

## 7. Tests

**Vitest**
- `annotation-export`, `navigation-history`, `annotation-service` and `annotations`, with the cases from your prompt. `annotations` checks that no DOM nodes or listeners are left behind.
- Also `cfi`, `highlight-colors` (contrast), `menu-placement`, `ui-store` (close followed by open) and the adapter methods.

**Playwright, `tests/e2e/annotations.spec.ts`, on dev server and production bundle**
- Bookmark with label in chapter 2 → chapter 5 → jump by bookmark → pill → back in chapter 5 → reload keeps the bookmark. Same idea for a comic page.
- Select → highlight with note → visible when paginated, after a reload, and in continuous scroll, and also when created in scroll mode. The same for the vertical Japanese book.
- Tap a highlight → change note and colour, with no page turn and no controls appearing.
- Notebook: colour filter, jump with pill, downloaded `.md` contains the exact passage and note.
- Contents jump from chapter 1 to 4 and back through the pill.
- Escape and Back close each panel before leaving the reader.
- The existing fixture fails a test on any console problem or outside request.

## 8. Verification

1. `./kanso test`, then `pnpm build`, then `./kanso apk`, one after the other. Port 5173 is often used by your other projects, so I use `KANSO_PORT` and stop nothing.
2. On the connected Pixel, `./kanso apk --install` updates the installed debug app and keeps its data. I check with a synthetic test book:
   - long-press selection and handles, only Kanso's bar visible
   - Paste still available in the note field
   - highlights on all four themes, pill and bar clear of the safe areas
   - export in `Documents/Kanso`

   Afterwards I delete that test book and its export again.
3. If the toolbar cannot be hidden cleanly, I tell you, keep it, and leave Kanso's bar on the opposite side of the selection.

**Documentation:** CODEBASE_MAP, `epub-engine.md`, `android-native.md`, `database.md`, DECISIONS (from 033), ARCHITECTURE file tree (`anki-export.ts` keeps only the vocabulary export), README.

**Git:** one signed commit on `main`, `feat(slice-08): add bookmarks, highlights, notes and peek and return`, without trailers, then `git push origin main`.

**Not included:** search, first mention, dictionary, hints, translation, shelves, and return spots for links inside the book text or the progress slider.
