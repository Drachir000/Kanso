# Slice 03: Reading Modes & Japanese Vertical Typography

## Context

Kanso can so far only show books as horizontal pages. foliate-js has a `scrolled` mode, but it shows one chapter at a time and stops dead at its end. Vertical Japanese books do render, but taps and arrow keys go the wrong way, and horizontal swipes do nothing. This slice adds continuous scrolling across chapters, vertical and right-to-left reading with inverted navigation, a furigana setting, and a small options popover. The saved position must survive every mode switch.

## Choices to check

1. **Continuous scroll always shows horizontal lines.** A vertical book is laid out horizontally while scrolling and returns to vertical in Paginated. The popover says so. In that state left/right work as in a normal LTR book.
2. **Reading flow is remembered separately for vertical books** (`readingFlow`, `verticalReadingFlow`, both default to paginated). With one global setting, choosing Continuous Scroll for an English novel would silently remove vertical text from every Japanese book.
3. **"Hide" furigana keeps its space** (`visibility: hidden`). Text does not move when toggling, so you can peek and hide again. The cost is small gaps where a reading is wider than its kanji.
4. **Vertical pages turn without the slide animation.** foliate-js stacks vertical pages top to bottom, so its slide would move up while you swipe sideways.
5. **"RTL" means** horizontal lines with pages running right to left. Each paragraph keeps the direction of its own script, so Latin or Japanese text stays readable.

## Checked in headless Chromium (nothing written to disk)

| Question | Result |
| --- | --- |
| Can a chapter load hidden and then enter the page? | Yes, without reloading its iframe |
| Prepend 8016 px above and add the same to `scrollTop` | The same paragraph stays at the same pixel |
| Does a touch fling survive that correction? | Yes: 982–1005 px travelled, 980–1009 px without it |
| `rt` with `opacity` or `visibility: hidden` | Text position identical. `display: none` moves text |
| Forced vertical, horizontal and RTL in foliate-js | All paginate correctly |
| Vertical pages on a phone by default | Two short tiers per page, so Kanso must set one |

Not checked yet: momentum on the real phone, and Firefox.

## Design

### Continuous scroll: `src/engines/epub/seamless-scroll.ts`

`SeamlessScrollController` is a custom element that offers the same interface as foliate's paginator (`open`, `goTo`, `next`, `prev`, `setStyles`, `getContents`, `destroy`, events `load` and `relocate`). `foliate-view` therefore keeps handling links, CFIs and the table of contents. This needs one line in the patch: `View.open(book, renderer?)`.

- **Stitching.** One scroll container holds one sandboxed iframe per loaded chapter (`allow-same-origin` only). A chapter loads hidden at its final place in the DOM, waits for fonts, is measured, and then enters the flow.
- **Window.** The visible chapters, one neighbour on each side, and at least two screens of text both ways. Everything further away is removed and unloaded. A pure function in `src/core/scroll-window.ts` decides this, with a gap between the load and drop limits so it cannot oscillate.
- **No jumps.** Every change (chapter added or removed above, resize, late font, new styles) goes through one function: remember the text at the top edge, change, put that text back. Reading forward only appends. Changes above wait until scrolling pauses, unless the reader is about to reach the top.
- **Position.** Reported every 200 ms while scrolling and at once on `scrollend`. The CFI points to the first full line at the top edge, and never into `<rt>`. Percent counts up to the bottom edge, including a second visible chapter, so the end of the book is 100 % and marks it finished. If no text is found, nothing is reported.
- **Kanso's own corrections are not progress.** Scroll events without real movement are ignored, so merely opening a book never saves.

Chapters are unpacked strictly one after another, because foliate's loader leaks shared images and styles when two load at once.

### Switching modes live: `foliate-wrapper.ts`

`setPreferences({ flow, verticalFlow, writingMode })` resolves the layout and, if it changed, rebuilds the view inside the existing navigation queue:

1. Report any unreported scrolling, and note the reader's CFI.
2. Close the view, open a new one, go to that CFI. This is the same code path as opening a book.
3. Emit the result with the new reason `layout`. Only `navigation` is ever saved.

The noted CFI changes only through real navigation, so Paginated → Scroll → Paginated returns to the identical page. Quick repeated switches collapse into one. A guard in the patch stops an unfinished swipe from loading a chapter into a closed view.

### Writing mode

- **Detection** (`src/engines/epub/writing-mode.ts`, rules in `src/core/reading-mode.ts`): the OPF `primary-writing-mode` and `page-progression-direction`, plus the CSS of the largest chapter, following `@import` and accepting `-epub-` and `-webkit-` prefixes. A vertical rule counts only if its selector matches that chapter's `<html>` or `<body>`, because common Japanese templates ship both variants in every book. If a displayed chapter still turns out vertical or RTL, detection is corrected.
- **Auto** leaves chapters as authored, so a horizontal colophon stays horizontal. Navigation direction applies to the whole book.
- **Override** is enforced with CSS and the `dir` attribute, and stored through a new `setWritingMode()` in `library-service.ts` (one `UPDATE`). `auto` stays the default.
- **Inversion.** One pure function, `stepTowards('left' | 'right', direction)`, drives taps, arrow keys and swipes.
- **Swipes.** foliate's finger-following drag stays where the page layout matches the reading direction. Elsewhere (vertical, or mixed books) Kanso intercepts the touch and turns one page per horizontal swipe.
- **Vertical layout.** One tier per page.

### Taps while scrolling

The centre toggles the controls. The sides scroll smoothly by 90 % of a screen (`scroll-back`, `scroll-forward`), or jump if reduced motion is set. No page-turn action exists in this mode.

### Furigana

`buildBookStyles({ colors, furigana })` adds ruby rules: `ruby-position: over`, which means above in horizontal and right in vertical text. Japanese text defaults to line height 1.75, which has room for readings, so line spacing stays even. The strength of "Dim" is a new colour token per theme in `reader-themes.css`. No ruby is ever inserted.

### Reading options

A new button in `ReaderHud` opens a popover (`ReadingOptionsPanel`) with three radio groups. It reuses `Modal` with a new `popover` placement and a clear backdrop, so changes are visible behind it. As a panel in `ui-store` it closes on Back and Escape before the reader does, and it lies on top without resizing the page. Fixed-layout books have the flow choice disabled.

## Files

| Layer | New | Changed |
| --- | --- | --- |
| Core | `reading-mode.ts`, `scroll-window.ts` | `tap-zones.ts`, `types.ts` |
| Engine | `seamless-scroll.ts`, `visible-text.ts`, `writing-mode.ts` | `foliate-wrapper.ts`, `section-gestures.ts`, `style-injector.ts`, `book-metadata.ts`, `foliate-js.d.ts` |
| Services | | `settings-service.ts`, `library-service.ts` |
| Stores | | `settings-store.ts`, `reader-store.ts`, `ui-store.ts` |
| UI | `reader/ReadingOptionsPanel.tsx`, `common/ChoiceGroup.tsx` | `ReaderHud.tsx`, `EpubViewport.tsx`, `ReaderPage.tsx`, `Modal.tsx`, `reader-themes.css` |
| Other | | `patches/foliate-js@0.0.0.patch`, `pnpm-lock.yaml` (patch hash) |

No change to the SQL schema, `android/` or the Capacitor config.

## Invariants

- **1 and 2**: new core files are pure, the UI reaches the database only through services, one statement per call.
- **6**: only publisher ruby is styled. **8**: no internal terms in the UI. **9**: works without native hooks.
- **Decision 009**: a test asserts that every chapter iframe lacks `allow-scripts`, in both flows.
- **Existing position rules** in `epub-engine.md`: kept, and extended by the `layout` reason.

## Tests

**Fixtures.** `synthetic-epub.ts` gains vertical text (prefixed CSS behind an `@import`), Japanese filler with publisher ruby, and extra chapter styles.

**Vitest**
- Tap zones for LTR, RTL, vertical and scrolling. Layout resolution, detection rules and CSS selectors. Scroll window: neighbours, limits, no oscillation, 60 chapters.
- `style-injector.test.ts` (new): forced modes, ruby position, show/dim/hide.
- Library, settings and reader store: persistence, invalid values, rollback after a failed save, inverted keys, `layout` never saved.

**Playwright**
- Scroll: from chapter 1 into 2 and back without a stop. Reload resumes at the same CFI, chapter and percent. Prepending does not move the visible paragraph. 60 chapters stay within a fixed number of iframes and object URLs. The last page is 100 %.
- Switching: Paginated ↔ Scroll keeps the exact page, and switching alone never changes stored progress.
- Vertical: detected, left tap / `ArrowLeft` / right swipe go forward and the opposites back, override to horizontal and back persists per book.
- Ruby: position above and beside, show → dim → hide changes computed styles without moving text.
- Popover: opening and closing keeps the position, Escape and Back close it first.
- Races: rotate, restyle, switch flow and close while chapters load, extending `holdChaptersWhileLoading()`.

The page helpers in `book-helpers.ts` must handle several chapter iframes. Existing assertions stay as strict as they are.

## Order of work

1. `devlog/phase-2/slice-03/prompt.md` and `plan.md`.
2. Core and unit tests, then patch, styles and detection.
3. Scroll controller, wrapper and gestures with engine tests.
4. Settings, stores and popover with reader tests.
5. Docs: `CODEBASE_MAP.md`, `epub-engine.md` (stitching, detection, inversion, the scroll rule for vertical books, ruby), `DECISIONS.md` (own scroll renderer; horizontal text while scrolling), `ARCHITECTURE.md` file tree, `README.md`.
6. Verification, `done.md`, one signed commit `feat(slice-03): …` without trailers, push to `origin main`.

## Verification

- During work: type check, lint and Vitest run at the same time; Playwright runs only the affected files.
- Before the commit: `./kanso test` in full and `pnpm build`, which write to different folders and can run side by side.
- Flakiness: the scroll, switching and race tests repeated 10 times on two cores (`taskset -c 0,1 … --repeat-each 10 --workers 4`), like CI. This runs alone, because Playwright's ports are fixed and other load would distort it.
- By eye: screenshots of horizontal and vertical ruby in a light and a dark theme.
- `./kanso apk` is not required, since nothing native changes. How scrolling feels on the Pixel is the one thing to try by hand, and the handoff will include steps for it.
