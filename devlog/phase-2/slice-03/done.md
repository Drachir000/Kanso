# Slice 03: Reading Modes & Japanese Vertical Typography — done

## What was built

**Core / engine**

- Continuous scrolling through the whole book: `src/engines/epub/seamless-scroll.ts` (`SeamlessScrollController`),
  with `visible-text.ts` (exact position), `chapter-loading.ts` (one chapter at a time, freed when unused) and
  `src/core/scroll-window.ts` (which chapters stay on the page).
- Vertical and right-to-left books: detection in `writing-mode.ts`, rules in `src/core/reading-mode.ts`, override per
  book. Taps, arrow keys and swipes go through one function, `stepTowards()`.
- Live switching in `foliate-wrapper.ts`. Always returns to the reader's place; only real navigation is saved.
- Furigana from the publisher: show, dim, hide, without moving the text (`style-injector.ts`).
- `patches/foliate-js@0.0.0.patch`: `View.open()` accepts a renderer; an unfinished swipe no longer loads a chapter
  into a closed view.

**UI**

- "Reading options" button and popover: `ReadingOptionsPanel.tsx`, `ChoiceGroup.tsx`, `Modal` placement `popover`.
- Settings `readingFlow`, `verticalReadingFlow`, `furigana`; `books.writing_mode` through `saveWritingMode()`.

**Android native**: no changes.

**Docs / CI**: `epub-engine.md`, `CODEBASE_MAP.md`, decisions 008 (extended), 013 and 014, `ARCHITECTURE.md` file tree,
`README.md`. `reading-modes.spec.ts` also runs on the production bundle.

## Decisions to know

- Continuous scrolling always shows horizontal lines. Vertical books return to vertical with "Paginated".
- The flow is remembered separately for vertical books.
- Vertical pages turn without the slide animation.
- Japanese books that name no font get Noto CJK first, because some Linux systems pick a font without vertical metrics.

## Bugs found and fixed on the way

- After a jump near the end of the book, chapters arriving above moved the text. Covered by "stays in place while
  earlier chapters arrive, even at the very end", which was checked to fail without the fix.
- A style sheet that imports itself made its book unreadable in foliate-js.
- The space bar did not scroll while a chapter had the focus.

## Verification

- `./kanso test`: type check, lint and formatting, 266 unit tests in 23 files, 93 browser tests. None skipped.
- `pnpm build`: ok. `./kanso apk`: not run, nothing native changed.
- Repeated on two cores with four workers per slot, like CI: 530 runs with one failure, caused by a test helper that
  read a chapter while it was loading. After fixing the helper, 380 of 380 runs of the three new specs passed.
- Firefox (installed version, by script): 60 scroll steps without a jump, mode switches and vertical pages work.
- Not checked: how scrolling feels on the Pixel, and touch in Firefox.

## Run and try it

```sh
./kanso web              # http://127.0.0.1:5173, or: env KANSO_PORT=5180 ./kanso web
./kanso phone            # on the connected phone, with live reload
./kanso apk --install    # standalone app
./kanso test
```

1. Open a book, tap the middle, then the open book icon at the top right. Choose "Continuous Scroll".
2. Scroll from chapter 1 into chapter 2 and back up. Reload: the same line is at the top.
3. On the phone, fling hard across several chapters in both directions. The text must neither stop nor jump.
4. Open a vertical Japanese book: "Auto · Vertical" is selected and a tap on the left goes forward. Switch to
   "Horizontal (LTR)" and back: the same page returns.
5. Switch Native Furigana from Show to Dim to Hide. The text stays where it is. Back closes the options first.
