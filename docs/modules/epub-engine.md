# EPUB engine

How Kanso shows ebooks: `src/engines/epub/` around [foliate-js](https://github.com/johnfactotum/foliate-js).
Nothing outside this folder may import foliate-js; ESLint enforces that.

| File                  | Purpose                                                             |
| --------------------- | ------------------------------------------------------------------- |
| `foliate-wrapper.ts`  | `FoliateWrapper`: one instance renders one book into a host element |
| `section-gestures.ts` | Tells taps from links, drags, long presses and text selection       |
| `book-metadata.ts`    | Title, author, language and cover, without rendering                |
| `style-injector.ts`   | Style sheet that gives book pages the colours of the theme          |
| `foliate-js.d.ts`     | Types for the part of foliate-js that is used                       |

foliate-js is a pinned git commit plus `patches/foliate-js@0.0.0.patch`. [Decision 008](../DECISIONS.md)
says why and what the patch changes. It loads on demand, with the first import or opened book.

## Reading flow

```text
ReaderPage -> EpubViewport (host element, page margins, theme colours)
  -> reader-store.openBook()
     -> library-service   row and file
     -> progress-service  saved CFI
     -> FoliateWrapper.open(bytes, filename, cfi)
           onRelocate -> store.position -> ProgressSaver (400 ms) -> `progress`, `books`
           onTap      -> core/tap-zones -> previous page | controls | next page
           onKeydown  -> arrow keys
```

`openBook()` returns the function that closes the book. It must be safe to open and close at any
moment, because React mounts components twice in development.

## Position and resume

A CFI is a pointer into the text of the book. Kanso stores the one foliate-js reports, unchanged.
The danger is overwriting it with a wrong one. These rules prevent that:

1. **Positions before the saved one is reached are dropped.** On open, foliate-js first reports the
   start of the chapter and only then the requested position.
2. **`reason: 'open'` is never saved.** Showing a book is not progress. Only `navigation` is saved.
3. **Layout changes do not move the reader.** After a rotation, foliate-js reports the new page with
   the reason `anchor`. That is ignored, so turning the phone back leads to the same page.
   - Exception: right after a chapter appears, foliate-js may first count its pages wrong and correct
     itself through `anchor` events. The wrapper passes those on, with the original reason, as long as
     chapter and view size are unchanged. Without this, a percentage could stay wrong.
4. **An unusable CFI falls back** to its chapter, or to the start of the book. Because of rule 2, the
   stored value stays until the reader turns a page.

The saver writes 400 ms after the last page turn, and at once when the book closes or the app is
hidden (`NativeHooksAdapter.onAppHidden`). [Decision 010](../DECISIONS.md) explains why it does not
use a transaction.

`percent` counts the visible page as read, so the last page is 100. `scroll_fraction` is the position
within the chapter.

## Taps, swipes and keys

Every chapter is a separate document in an iframe. Its events never reach the app's document.

- **Taps**: `detectTaps()` is attached to every chapter document and to the host. Coordinates are
  converted, because the iframe is as wide as all pages of the chapter together.
- **Ignored**: links, form and media elements, movement over 10 px, presses over 500 ms, and clicks
  that create or remove a text selection.
- **Swipes** are handled by foliate-js itself, across chapters too. They cause no click.
- **Keys** are forwarded from chapter documents through `onKeydown`.
- **Known limit**: taps act at once instead of waiting for a possible second one. A double-click in a
  side zone therefore turns the page instead of selecting a word. Dragging and long presses select.

## Layout rule

The size of the host must not depend on the controls or on Android's system bars. Every change of size
breaks the text into different pages. So the controls lie on top of the page, and the footer always has
the height of the taller of 3 rem and the navigation bar.

## foliate-js traps

- `goTo()` during a page turn is **silently ignored**. All navigation goes through one queue.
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
- `tests/e2e/epub-engine.spec.ts` drives the engine without the app, `reader.spec.ts` the whole reader.
- `holdChaptersWhileLoading()` in the engine tests keeps chapters half-loaded on purpose. To look for
  other timing problems, run on two cores like CI:
  `taskset -c 0,1 pnpm exec playwright test reader --repeat-each 10 --workers 4`
- **Never use Playwright locators inside a book.** They add listeners to the page, which the sandbox
  blocks with a console error on every click. Use `chapterFrame(page).evaluate()` and `page.mouse`.
  Trace snapshots do the same, hence `BOOK_TRACE`.
- In Vitest, parse books in the Node environment with `installDomParsing()`. The `Blob` of jsdom
  corrupts cover images.

## Not covered yet

- MOBI, AZW3 and FB2 are accepted and use the same path, but no test covers them.
- Images that a book loads from the internet are not blocked.
- `writing_mode` stays `auto`. `getMetadata()` returns the detected direction.
