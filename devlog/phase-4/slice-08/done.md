# Slice 08: Bookmarks, highlights, notes and Peek & Return

## What was built

- **Bookmarks** for ebooks and comics: one tap saves, a small field offers a label. List with jump, rename and delete.
- **Highlights** in five colours, on pages, in continuous scrolling and in vertical text. They fit every theme.
- **Notes**: "Highlight and add note" in the selection menu, or tap a highlight. Saved when the field closes.
- **Selection menu**: five colours, note, copy. Android's own toolbar is hidden inside books and stays in text fields.
- **Notebook** per ebook: all highlights and notes, colour filter, jump, edit, delete, "Export Markdown".
- **Return button** after every jump from contents, bookmarks or notebook. Up to 20 steps back.
- Deleting can be undone from the message that follows. Back and Escape close whatever is open first.

## Files

- New core: `highlight-colors`, `cfi`, `annotation-export`, `navigation-history`, `menu-placement`, `file-name`, `date-format`
- New engine: `annotations`, `text-selection`, `text-range`, `visible-area`
- New elsewhere: `services/annotation-service`, `store/annotation-store`, `adapters/native/clipboard`
- New UI: `SelectionMenu`, `HighlightEditor`, `HighlightFields`, `ColorSwatches`, `BookmarkLabel`, `PeekReturnPill`, `BookPanel`,
  `BookmarksPanel`, `NotebookPanel`, `FloatingBox`, `use-draft`
- New Android: `KansoWebView.kt`, `res/layout/capacitor_bridge_layout_main.xml`
- Changed: `foliate-wrapper`, `seamless-scroll`, `section-gestures`, `visible-text`, `ui-store`, `reader-store`, `comic-store`,
  `EbookReader`, `ComicReader`, `ComicViewport`, `ReaderPage`, `ReaderHud`, `TocPanel`, `Toast`, `Tabs`, `IconButton`, `App`,
  `theme-variables`, `use-reader-page`, `system-service`, native adapters, `KansoNativePlugin.kt`
- Docs: decisions 033 to 038, `epub-engine.md`, `android-native.md`, `database.md`, `CODEBASE_MAP.md`, `ARCHITECTURE.md`,
  `SPEC.md` sections 4 and 5, `README.md`

No change to the SQLite schema.

## Differences from the plan

- foliate-js does not remove a selection when a page is turned. The engine gives it up once it is out of sight.
- Emptying Android's toolbar was not enough: a "Define" button stayed. The text classifier is switched off as well.
- The blend mode had to go on the `<svg>` itself. On the groups inside it has no effect on the page.
- The reader keeps its height while the keyboard is open. Otherwise writing a note would lay out the book again.
- A long press on a reading selected only the furigana, and no menu appeared. Now it selects the word below. Found on the phone.
- Typed text is saved before deleting, so Undo brings it back.
- Android 8 to 10: exporting shows a message that Android 11 is needed.

## Known limits

- Books with a fixed layout offer Copy and bookmarks, but no highlights.
- After a long press on a reading, Android shows no handles. Press the word itself to extend the selection.
- Links inside the text and the slider do not create a way back.

## Checks

- 1035 unit tests in 61 files; 260 browser tests (169 dev server, 91 production bundle). None skipped.
- `./kanso test`, `pnpm build` and `./kanso apk` pass. After one more fix (a long press on a reading), type check, lint, unit tests,
  browser tests, build and APK ran again.

On the Pixel 10 Pro (Android 17), with synthetic books that were removed afterwards:

| Check                                 | Result                                                         |
| ------------------------------------- | -------------------------------------------------------------- |
| Long press on a word, dragging handles | only Kanso's menu, below the handles                           |
| Note field                            | keyboard opens, page does not move, Android's menu has "Paste" |
| Tap on a highlight                    | opens the editor, no page turn, no controls                    |
| Jump by contents and back             | same position as before                                        |
| Pages, scrolling, vertical text       | highlights lie exactly on their text                           |
| Four themes                           | highlighted text is easy to read                               |
| Export                                | `Documents/Kanso/<title> <date time>.md`, no permission needed |

Not checked on the phone: comic bookmarks, and the Copy button of the finished menu. Browser tests cover both, and copying was
tried on the phone with a test page before.

## Run

```sh
./kanso web              # http://127.0.0.1:5173
./kanso apk --install    # build and install on the phone
./kanso test
```
