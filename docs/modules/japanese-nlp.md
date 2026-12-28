# Japanese: readings on demand

How Kanso tells the reader how a kanji is read, and nothing more. There is no reading without a request, only one at a
time, and it never becomes a part of the page (invariant 6 in `AGENTS.md`).

| File                                    | Purpose                                                                     |
| --------------------------------------- | --------------------------------------------------------------------------- |
| `core/japanese-text.ts`                 | Kana, kanji, the sentence around a word, which tokens are meant, base forms |
| `workers/kuromoji.worker.ts`            | Knows where the files of the dictionary are                                 |
| `workers/kuromoji/kuromoji-host.ts`     | Everything else the worker does; also runs in Node.js for tests             |
| `workers/kuromoji/dictionary-file.ts`   | Unpacks a file, unless the browser has already done so                      |
| `workers/kuromoji-messages.ts`          | Commands `warmUp` and `tokenize`                                            |
| `services/kuromoji-client.ts`           | Lifecycle of the worker: start, time limits, failure, end                   |
| `services/japanese-service.ts`          | `getKanjiHint()`, `analyzeSelection()`, `warmUp()`, `dispose()`             |
| `engines/epub/text-context.ts`          | From a point or a selection to a sentence, without readings                 |
| `store/hint-store.ts`                   | The mode, the hint on the screen, and which answer still counts             |
| `components/reader/KanjiHint.tsx`       | The reading next to the word                                                |
| `components/reader/KanjiHintToggle.tsx` | The switch in the controls, and the chip while the mode is on               |

## From a tap to a reading

```text
SelectionMenu "Hint"                 tap on the page while the mode is on
  TextSelection.context                FoliateWrapper.onKanjiTap { words, passOn }
            \                         /
             hint-store -> JapaneseService -> KuromojiClient -> kuromoji.worker.ts
                 |            resolveHintFromTokens(): which tokens, reading, base form
                 v
             FoliateWrapper.followPassage()   where the whole word is, and when it moves
             panel `kanji-hint` -> KanjiHint
```

The engine does not know the analyzer, and the analyzer does not know the page. They only share positions in a sentence.

## The analyzer

`@patdx/kuromoji` 1.0.4, an ES module port of kuromoji.js, with the IPAdic dictionary ([decision 050](../DECISIONS.md)).
Only `src/workers` may import it.

- **Lazy.** The worker starts when the mode is switched on or with the first "Hint". Reading alone never starts it.
- **Reused.** The dictionary is loaded once. After that, a sentence takes about a millisecond.
- **Ended with the book.** The dictionary needs about 100 MB, and ending the worker is the only sure way to get them back.
- **Limits**: 30 s for loading, 5 s for a sentence. After that, or after a crash, the next request starts a new worker.
- **Offline.** All 12 files are in the app, 17.8 MB packed. In a build they are called `*.dat-<hash>.bin`, because
  Android's build tools would unpack and rename `.gz` files ([decision 051](../DECISIONS.md)).

Traps of the library, which `kuromoji-host.ts` hides:

- `word_position` starts at 1 and counts `𠮟` as one character. The host adds up the lengths of the tokens instead.
- Unknown words have no `reading` at all, or `*`. Both become `null`.
- A web server may say that `.gz` files are compressed, and then the browser unpacks them. So the first two bytes decide.

## The sentence

The analyzer needs the whole sentence: 行 alone is くだり, in `学校へ行く。` it is い, in `式を行う。` おこな.

`text-context.ts` takes the paragraph from `readChapterText()`, so readings of the publisher are left out by the same
`ChapterTextBuilder` as in the search index. `extractEnclosingSentence()` then cuts it:

- A sentence ends at `。！？!?` or a line break.
- Inside of `「」` and `『』` it stays inside. A quote within the sentence does not end it.
- At most 200 characters, around the word. A longer selection stays complete.

A selection across paragraphs has no context, and no hint.

## The word

`resolveHintFromTokens()` takes every token that the selection or tap touches, always as a whole: 行 becomes 行く.

- **Base form**: endings are dropped from the back (auxiliary verbs, て, dependent verbs, する after a noun), then the last
  token gives its dictionary form. `食べられなかった` leads to `食べる`, `転生して` to `転生`.
- **People**: the dictionary reads 一人 and 二人 as いちにん and ににん. `joinPeople()` corrects these two, but not 十一人.
- `splitReading()` assigns the reading to the kanji, so that the popover can show okurigana in a muted colour.

`analyzeSelection()` returns the same with all tokens, and also for words without kanji or reading. It is meant for looking
words up in a dictionary.

## Tapping kanji

`setKanjiTapMode(true)` changes what a tap in a chapter does. It is off in every book that is opened.

| Tap on                                                 | Effect                                              |
| ------------------------------------------------------ | --------------------------------------------------- |
| Kanji, also at the sides of the page or in a highlight | Its hint                                            |
| Okurigana                                              | The hint of its word                                |
| Word with a reading from the publisher                 | Nothing, also if furigana is hidden                 |
| Anything up to 8 px away from a kanji                  | The hint of that one                                |
| Everything else                                        | The same as without the mode                        |
| Anywhere, while a hint is open                         | Closes it. Another kanji opens its own hint at once |
| Anywhere on such a word, while the controls are open   | Only puts the controls away                         |

- `caretPositionFromPoint()` returns the closest character, even far away. So `characterAtPoint()` checks that the point
  is really inside of one.
- Nobody can tell from the page whether く is an ending. So the engine reports kana behind a kanji as `isKanji: false`, and
  the store asks the analyzer. If there is no kanji in that token, `passOn()` does what the tap would have done.
- Dots that stress a word are `<ruby>` too. Only an `<rt>` with letters counts as a reading.

## The hint on the screen

- It is the floating panel `kanji-hint` in `ui-store`, so Back, Escape, taps, jumps and page turns close it like any other.
  The panel is only a marker. What it shows is in `hint-store.shown`.
- `followPassage()` reports as soon as the word is more than 2 px from where it was. That covers scrolling, a page that
  follows the finger, and new layouts.
- Every request gets a number. An answer counts only if nothing has happened since: `forget()` is all it takes to cancel.
- Above the word, or on its right in vertical text, where the reading runs vertically as well. It changes sides if there is
  no room. A word on two lines gets it next to its beginning.
- The message about loading appears after 150 ms, by a delay in CSS. Usually nobody sees it.
- It uses `MINCHO`. Other fonts may lack vertical metrics, and then the text slides out of its box.

**Who gets it**: "Hint" is offered for up to 40 selected characters with kanji in them, unless the book is Chinese. The mode is
offered in books that are Japanese, of unknown language, or vertical (`isLikelyJapanese()`).

## Testing

- `tests/helpers/in-thread-kuromoji-worker.ts` runs the real analyzer with the real dictionary in Node.js, or made-up answers.
- `kuromoji-worker.test.ts` checks readings, `japanese-service.test.ts` the lifecycle, `reader-store.test.ts` how hints
  appear and go away, `text-context.test.ts` what a tap means.
- `kanji-hints.spec.ts` compares the hint with the box of the word, in all three layouts, on the dev server and on the
  production build. It also proves that nothing is loaded and no markup changes.
- `VERTICAL_KANJI_BOOK` brings its own font, because the machines of CI only have WenQuanYi Zen Hei for vertical text.
- Timers do not run inside of a chapter, not even in `evaluate()`: its scripts are blocked. Wait outside.

## Known limits

- IPAdic is good but not perfect. 日本 alone is にっぽん, 三百 is さん + ひゃく, and names are often guessed.
- Vertical text needs a font that is made for it. If Linux only has WenQuanYi Zen Hei, kanji have no height: they lie on
  top of each other, and can be neither read nor tapped. Noto CJK, which Android uses as well, is fine.
- Comics have no text, so there are no hints.
