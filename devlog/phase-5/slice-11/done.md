# Slice 11: On-demand contextual kanji hints

## What was built

- **Hint for selected text**: select a word with kanji in an ebook, tap the light bulb, and its reading appears next to it, taken from
  the sentence. 行 is い in `学校へ行く`, and おこな in `式を行う`. Endings are muted: **い**く.
- **Kanji Hint Tap**: a switch in the controls of Japanese books. While it is on, a tap on a kanji shows its reading, also at the sides
  of the page. Words with a reading from the publisher are left alone, and all other taps work as usual. A chip at the bottom shows
  that the mode is on, and switches it off. It is off whenever a book is opened.
- **The reading** floats above the word, or beside it in vertical text. It goes away with the next tap, Escape, Back, a page turn, or
  as soon as the word moves. The text of the book is never changed.
- **Offline**: the dictionary (IPAdic) is a part of the app. It is loaded only on request, and unloaded with the book.
- **`JapaneseService.analyzeSelection()`** also returns dictionary forms (`食べられなかった` → `食べる`), for the dictionary to come.

## Files

- New core: `japanese-text`. Extended: `menu-placement` (left and right)
- New worker: `kuromoji.worker`, `kuromoji-messages`, `kuromoji/kuromoji-host`, `kuromoji/dictionary-file`
- New services: `kuromoji-client`, `japanese-service`
- Engine: new `text-context`; `foliate-wrapper`, `text-range`
- Stores: new `hint-store`; `reader-store`, `ui-store`
- UI: new `KanjiHint`, `KanjiHintToggle`; `SelectionMenu`, `EbookReader`, `FloatingBox`, `PeekReturnPill`
- Build: `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `patches/@patdx__kuromoji@1.0.4.patch`, `vite.config.ts`,
  `eslint.config.js`, `playwright.config.ts`
- New tests: `kanji-hints.spec.ts` and four unit test files, with a helper that runs the real analyzer in Node.js
- Docs: new `japanese-nlp.md` and `public/licenses/japanese.txt`; `SPEC.md` §1, `ARCHITECTURE.md`, `README.md`, `CODEBASE_MAP.md`,
  decisions 050 to 053, `epub-engine.md`. In `AGENTS.md` and `VISION.md`, only the name of the package.

No change to the SQLite schema or to `android/`.

## Differences from the plan

- `kuromoji-es` does not exist on npm. Kanso uses `@patdx/kuromoji` 1.0.4, as planned.
- `trackPassage()` is called `followPassage()`, and there is an `unfollowPassage()`.
- A tap on kana behind a kanji asks the analyzer whether it is an ending. If not, the tap does what it does without the mode.
- While the controls are open, a tap on a kanji only puts them away.
- `hint-store` has no test file of its own. It is tested in `reader-store.test.ts`, together with the engine and the panels.

## Known limits

- The APK grows from 15.3 to 31.0 MB because of the dictionary.
- The dictionary is not always right: 日本 alone is にっぽん, 三百 is さん + ひゃく, and names are often guessed.
- Tapping 食 in `食べられなかった` shows たべ. Selecting the whole word shows たべられなかった.
- If Linux only has the font WenQuanYi Zen Hei for vertical Japanese or Chinese text, kanji lie on top of each other, and can be neither
  read nor tapped. That is a fault of the font, and was already so before this slice. With Noto CJK everything is fine.

## Checks

- 1610 unit tests in 79 files; 314 browser tests on the dev server and the production bundle. None skipped.
- All four parts of `./kanso test` pass: type check, lint, unit tests, browser tests. `./kanso apk` passes, and starts with `pnpm build`.
- All 12 dictionary files in `dist/` and in the APK are identical to those of the package, by SHA-256.
- Nothing is requested from outside. The browser tests fail if a page tries.
- Times on the desktop, with the production bundle: about 210 ms from switching the mode on to the first reading, about 32 ms from a
  tap to every further one.
- Not checked: the app on a phone. The APK was built but not installed, so there are no times for the Pixel.

## CI fix after the push

Two tests with vertical text failed in CI, on the dev server and on the production bundle: `explains selected words in vertical books`
and `explains words with a tap, with vertical pages`. Kanso was not the cause.

- **Cause**: the machines of CI use WenQuanYi Zen Hei for Japanese. In vertical lines, its kanji have a height of 0, so there is nothing to
  select or tap. With only the fonts of CI, the same tests failed on the desktop, too.
- **Fix**: `VERTICAL_KANJI_BOOK` brings its own small font, made by `synthetic-font.ts`. No check was changed.
- **Test**: with the fonts of CI and two cores, all of `kanji-hints.spec.ts` four times: 88 of 88 passed.

## How to run

- `./kanso web`: the app in the browser
- `./kanso phone`: on the phone with live reload
- `./kanso apk --install`: build and install `dist-apk/kanso-debug.apk`
- `./kanso test`: all checks
