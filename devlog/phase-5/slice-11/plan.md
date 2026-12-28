# Phase 5, Slice 11: On-Demand Contextual Kanji Hints

## Context

Kanso renders Japanese books, but a reader who is stuck on a kanji has no help yet. This slice adds readings **only on request**, for one word, taken from its sentence (`学校へ行く` → いく, `式を行う` → おこなう). Nothing is shown by default and the book's DOM is never changed (Invariant #6). `JapaneseService` also returns the dictionary form, so Slice 12 can build on it without touching the worker.

## Findings that shape the plan

| Finding (checked) | Consequence |
| --- | --- |
| **`kuromoji-es` is not on npm** (404) | Use **`@patdx/kuromoji` 1.0.4**, pinned exactly: real ESM, no runtime dependencies, typed, pluggable loader, Apache-2.0. All 12 dictionary files are byte-identical (SHA-256) to the official `kuromoji` 0.1.2. No `eval` or network code in the main module. |
| Its `exports` hide `dict/` | One-line pnpm patch adding `"./dict/*"`, like the existing foliate-js patch |
| **Android's build tool unpacks `.gz` assets and drops the suffix** (`shouldBeUnGzipped` in AGP's `sdk-common`) | The dictionary would be missing in the APK only. Vite emits these files as `.bin` |
| Vite serves `.gz` with `Content-Encoding: gzip`, so the browser unpacks it already | The worker looks at the first bytes (`1f 8b`) and only then uses `DecompressionStream` |
| Kuromoji positions start at 1 and count `𠮟` as one character | The worker converts to 0-based string offsets |
| `caretPositionFromPoint` was right in all 4,158 probes with the app's font stack, horizontal and vertical, in columns | Used as you suggested, plus a check that the point really lies in that character |
| 一人 / 二人 come out as いち+にん / に+にん | Small exception in core: ひとり / ふたり (not in 十一人) |
| Dictionary: 17.8 MB packed, 100 MB in memory. Build ~0.2 s in Node, under 1 ms per sentence | **APK grows from 15 to about 33 MB.** The worker is stopped when the book closes, to free the memory |

## Behaviour

**Selection:** "Hint" appears in the menu if the selection contains kanji, lies in one paragraph and is at most 40 characters long. Not in Chinese books.

**Kanji Hint Tap:** a labelled toggle in the bottom bar of the controls, for Japanese books (`ja`, unknown language, or vertical text). Off whenever a book is opened. Switching it on hides the controls and starts loading. A small chip in the footer line shows that it is on, and one tap turns it off.

| Tap in this mode | Result |
| --- | --- |
| Kanji without reading, or its okurigana | Hint for that word. Also on side zones, highlights included |
| Word with the publisher's `<ruby>` | Nothing (also while furigana is hidden) |
| Kana, punctuation, margins | Within 8 px of a kanji: that word. Otherwise a normal tap (page or controls) |
| Anywhere while a hint is open | Closes it. If another kanji was tapped, its hint opens at once |

**Popover:** only the reading, with okurigana muted (**い**く). Above the word, or to the right of it in vertical text (itself vertical); switches sides if there is no room. A loading state appears only after 150 ms. "No reading found" if the dictionary does not know the word. It closes on outside tap, Escape, Back, page turn, or as soon as the word moves on the screen.

## Implementation

**1. Core**
- `src/core/japanese-text.ts` (new): `katakanaToHiragana`, `isKanjiChar`, `containsKanji`, `extractEnclosingSentence` (bracket depth for 「」『』, 200-character window that always contains the target), `resolveHintFromTokens`, `splitReading` (kanji part and okurigana), `JapaneseToken` and `SentenceContext` types.
  - Base form: drop trailing inflection (助動詞, 接尾, 非自立, する after サ変 nouns), then use the dictionary form of what is left.
- `src/core/menu-placement.ts`: add sides `left` and `right`.

**2. Worker**
- `src/workers/kuromoji.worker.ts`, `kuromoji-messages.ts`, `kuromoji/kuromoji-host.ts`: commands `warmUp` and `tokenize`, following `indexer.worker.ts` / `IndexerHost`. The dictionary loader is injected, so tests read the real files from disk. A failed load can be retried.
- `vite.config.ts`: `.gz` → `.bin` for main and worker output, never inlined; package in `optimizeDeps.exclude`.
- `eslint.config.js`: package allowed in `src/workers` only.

**3. Service and engine**
- `src/services/kuromoji-client.ts` (lifecycle like `ArchiveClient`; timeouts of 30 s for loading and 5 s per sentence, then a fresh worker) and `japanese-service.ts` (`warmUp`, `getKanjiHint`, `analyzeSelection`, `dispose`).
- `src/engines/epub/text-context.ts` (new): character at a point, publisher-ruby check, sentence of a range. Built on `readChapterText()`, `charOffsetOf()` and `findPassage()`, so `<rt>`/`<rp>` are stripped by the same `ChapterTextBuilder` as the search index.
- `foliate-wrapper.ts`: `TextSelection.context`; `setKanjiTapMode()`, `onKanjiTap`; `trackPassage()` returns the word's box in app coordinates (`findVisibleBox`) and reports when it moves. The engine does not know the tokenizer: it reports sentence and offset, the store asks the service, then the engine locates the word.

**4. UI**
- `src/store/hint-store.ts` (new): mode, shown hint, and dropping of outdated answers. `reader-store.ts` wires it to the engine; `ui-store.ts` gets the floating panel `kanji-hint`.
- `KanjiHint.tsx`, `KanjiHintToggle.tsx` (toggle and chip, new); `SelectionMenu.tsx`, `EbookReader.tsx`, `FloatingBox.tsx` (optional placement), `PeekReturnPill.tsx` (room for the chip).

**5. Docs and licenses**
- `docs/modules/japanese-nlp.md` (new), `CODEBASE_MAP.md`, `DECISIONS.md` (package, `.bin` names, tap rules, worker lifetime), `epub-engine.md`, `SPEC.md` §1, `ARCHITECTURE.md`, `README.md`.
- `public/licenses/japanese.txt`: Apache-2.0 and the IPAdic notice, which must accompany every copy.
- Replace the non-existent name `kuromoji-es` in `AGENTS.md` and `VISION.md`, too. No other change there.

No change to the SQLite schema or `android/`. No dictionary or translate placeholders.

## Tests

- **Fixture:** `KANJI_BOOK` and a vertical variant in `synthetic-epub.ts`, with your sentences and `<ruby>転生</ruby>して行く`.
- **Vitest:** `japanese-text`, `kuromoji-worker` (real IPAdic: い/いく vs. おこな/おこなう, にほんご, べんきょう, 食べられなかった → 食べる, reuse, retry), `japanese-service` (mocked worker: failure, timeout, dispose), `hint-store`, plus `menu-placement`, `reader-store`, `ui-store` and `eslint-boundaries`.
- **Playwright** `kanji-hints.spec.ts`, on dev server and production bundle:
  - Default: no hint, no added ruby, mode off, no Kuromoji worker or dictionary request, also in an English book.
  - Selection hint: both readings of 行; closes on tap and page turn.
  - Tap mode in horizontal, vertical and continuous scroll: popover position against the word's box, ruby word, Escape, page turn, mode off → normal page turns.
  - No `allow-scripts`; the existing fixture already fails on console output and outside requests.

## Verification

1. `./kanso test`, then `pnpm build`: all 12 dictionary files in `dist/` as `.bin`, no external URLs.
2. `./kanso apk`, although `android/` is unchanged: compare the dictionary files inside the APK with the package by hash. I will not install it on your phone.
3. Screenshots of all three modes at Pixel size, and measured first-hint and follow-up times.
4. `devlog/` prompt and plan right after approval, `done.md` at the end. One signed commit, push, watch CI until green.

## Risks

- **CI fonts:** without a Japanese font with vertical metrics, characters overlap and a tap can hit the wrong one. If the runners are affected, the fixture gets its own small test font. No assertion is weakened.
- **CI time:** the slowest browser job took 5:54 (test limit 12:00). I add a shard if it gets close.
- **Accuracy:** IPAdic is not always right, e.g. 日本 alone is にっぽん, and 三百 is split into さん + ひゃく. This goes into the docs as a known limit.
