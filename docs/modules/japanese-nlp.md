# Words: readings, dictionary, translation

What Kanso can tell about a text, and always only on request. The first half is about readings, the second one about
[meanings](#the-dictionary), [saved words](#saved-words) and [translation](#translation).

A reading is never shown without a request, only one at a time, and never becomes a part of the page (invariant 6 in
`AGENTS.md`).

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

`analyzeSelection()` returns the same with all tokens, and also for words without kanji or reading. The dictionary uses it.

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

## The dictionary

```text
SelectionMenu, KanjiHint -> dictionary-store.ask() -> DictionaryService.lookupWord()
  -> japaneseService.analyzeSelection()     only if the text has kana or kanji
  -> buildLookupCandidates()                食べられなかった, 食べる, たべる; kanji: 食; walked, walk
  -> DictionaryDbAdapter.query()            one query per pack for all candidates, one for the kanji
  -> rankEntries()                          best candidate, reading in this sentence, how common
  -> panel `dictionary` -> DictSheet
```

| File                              | Purpose                                                         |
| --------------------------------- | --------------------------------------------------------------- |
| `core/dictionary.ts`              | Candidates, order of results, what a pack looks like, safe ids  |
| `adapters/database/*dictionaries` | Opens packs ([decision 054](../DECISIONS.md)). Always read-only |
| `core/english-forms.ts`           | Base forms by rule: harbours → harbour, taller → tall           |
| `services/dictionary-service.ts`  | Installs, lists, switches off and deletes packs; looks words up |
| `store/pack-store.ts`             | Packs, the running installation, progress and messages          |
| `store/dictionary-store.ts`       | What the sheet shows. Belongs to the open book                  |
| `scripts/build-dict-db.ts`        | Builds packs                                                    |

- **Packs** are listed in the setting `dictPacks`. The file is written first and the list last, so a listed pack always has its
  file. Kanso never downloads one without a tap.
- **A pack with the same id** replaces the older one in its place, and is switched on.
- **Order**: packs in the language of the text come first, then in the order in which they were added.
- **Homophones** only appear if the word was written in kana, or if nothing else was found. For 行く, nobody wants to see 逝く.
- **Without the analyzer**, for example after a crash, the text is looked up as it is.
- **Never** search with `LIKE '%…%'`. Lookups use the two indexes on `headword` and `reading`.
- Everything is closed together with the book: `release()`.

Measured with JMdict and KANJIDIC2 of 2026-12-28 (336,973 rows): at most 0.2 ms for the queries in Node.js. On a Pixel 10 Pro, a word
is there about 50 ms after the 200 ms that the search field waits for more letters. The first one in a book takes 0.6 s, because
the analyzer has to be loaded.

### English

Only if the text can be English and the pack is, `findEnglishCandidates()` adds base forms behind the word itself: first the irregular
ones from the pack (`form:went`, [decision 062](../DECISIONS.md)), then those by rule. The sheet says "went → go" only if the word itself
was not found. For "left", both are shown.

There is nothing like that for French or Spanish. Verbs have to be looked up in their base form there.

### Installing a pack from the catalog

```text
DictSheet, DictionarySettings -> PackInstall -> pack-store.install() -> DictionaryService.installCatalogPack()
  downloading   HttpAdapter.download() -> incoming/dictionary-source-<n>
  unpacking     dict-builder-client -> dict-builder.worker.ts: gzip, ZIP or .tar.xz, piece by piece
  compiling       JmdictReader, WordnetReader or FreedictReader -> PackWriter
  saving        stage(), check, commit() -> dictPacks -> pack-store.packs -> DictSheet looks the word up again
```

| File                                          | Purpose                                                               |
| --------------------------------------------- | --------------------------------------------------------------------- |
| `core/dictionary-catalog.ts`                  | The catalog, `findRecommendedPacksForLanguage()`, the FreeDict list   |
| `core/dictionary-sources.ts`                  | Allowed addresses, for the page and for the relay in `vite.config.ts` |
| `core/jmdict.ts`, `wordnet.ts`, `freedict.ts` | One reader per format. They take text in pieces of any size           |
| `core/dict-pack.ts`                           | Tables, indexes and rows of a pack                                    |
| `workers/dict-builder/build-pack.ts`          | Unpacks the files and feeds the readers                               |
| `workers/dict-builder/pack-writer.ts`         | Rows in one transaction, then the indexes, then the finished file     |
| `services/dict-builder-client.ts`             | One worker per build, ended when it is done or cancelled              |
| `components/common/PackInstall.tsx`           | Button with the size, progress, "Cancel", what went wrong             |
| `android/…/Downloads.kt`                      | Downloads that can be cancelled                                       |

- **What is offered**: `findGap()` compares the language of the word with the installed packs. Text with kana or kanji counts as Japanese,
  except in a Chinese book. A pack that is only switched off is not offered again.
- **Only one at a time.** The other buttons are disabled meanwhile.
- **Closing the sheet or the book** does not stop an installation. `release()` waits for a pack that is being checked.
- **A new version of a source** needs a change of the catalog: address, size, words and version. FreeDict's list also brings newer versions
  of its dictionaries.
- **Another source** needs a reader in `core/`, a branch in `build-pack.ts`, and its address in `dictionary-sources.ts`.

Measured with the real files, including the download at that moment:

| Pack             | Chromium on the desktop    | Pixel 10 Pro               |
| ---------------- | -------------------------- | -------------------------- |
| English          | 4 s, of which 2 s download | 5 s, of which 1 s download |
| Japanese         | 23 s, 18 s                 | 16 s, 4 s                  |
| German – English | 36 s, 26 s                 | 22 s, 2 s                  |

### Building a pack by hand

```sh
pnpm dict:build --jmdict JMdict_e.gz --kanjidic kanjidic2.xml.gz
pnpm dict:build --words words.tsv --id en-de --name "English – German" --language en
```

The [README](../../README.md#dictionaries) says where to get the files. The schema is in `SPEC.md` §3. Decisions of the compiler:

- **One row for every valid pair** of spelling and reading. `re_restr` and `re_nokanji` are respected.
- **Words usually written in kana** also get a row with the kana as the headword. Otherwise する would lead to rare words
  with the same sound before it leads to 為る.
- **`frequency_rank`** comes from the priority marks of JMdict (`news1`, `nf01` and so on).
- **JLPT levels** in KANJIDIC2 are those from before 2010, with 4 levels. The sheet says so.
- **53 MB** for the complete JMdict, built in 4 s. About a third of that are the two indexes.
- Node runs the script without compiling it. So it may only import files that import nothing else.

## Saved words

`vocab-service.ts` is the only code that uses `saved_vocab`.

- Every entry in the sheet has its own button, so for 生 the reader picks the meaning that fits.
- The sentence comes from the book. Japanese is cut by `extractEnclosingSentence()`, everything else by `sentenceAround()` with
  `Intl.Segmenter`, because `.` does not always end a sentence.
- The same word in the same sentence of the same book is stored once. Saving it again updates its meaning.
- Deleting a book keeps its words. `book_id` becomes `NULL`, and `book_title` stays.
- **Anki**: `core/anki-export.ts` starts the file with `#separator:tab`, `#html:false` and `#columns:…`. Anki reads these lines
  as instructions, so the header never becomes a card. Tabs and line breaks inside of a field become spaces.

## Translation

```text
SelectionMenu -> translation-store.translate() -> translatePassage()
  1. "Apps on this device" on Android: invokeNativeTranslate() -> Android's chooser. Done if an app is there
  2. otherwise the service in the settings: DeepL API Free or LibreTranslate, shown in TranslateSheet
```

- Requests and answers are built and checked in `core/translation.ts`, and sent by the `HttpAdapter`.
- **DeepL in the browser** only works through Kanso's own server ([decision 057](../DECISIONS.md)). LibreTranslate works from everywhere.
- **Keys** are stored on the device, and only sent to their service. They are in no message, no error and no log
  ([decision 058](../DECISIONS.md)). A test in `translation-service.test.ts` searches for them.
- "No service set up" is a normal result with a way to the settings, not an error.

## Testing

- `synthetic-dictionary.ts` builds small packs with the real compiler. There is no pack in the repository.
- `dictionary-install.test.ts` goes from downloaded files to an answer, with the real worker code, SQLite and libarchive. Its files come
  from `dictionary-sources.ts` in `tests/fixtures`. It also cancels in every phase and damages every format.
- `tests/e2e/fixtures.ts` refuses every `/relay/` request that a test has not mocked. Otherwise the dev server would pass it on.
- `in-thread-dictionary-client.ts` replaces the worker for dictionaries, with the real SQLite.
- `dictionary-and-translate.spec.ts` covers the whole way in the browser. All services are mocked.

- `tests/helpers/in-thread-kuromoji-worker.ts` runs the real analyzer with the real dictionary in Node.js, or made-up answers.
- `kuromoji-worker.test.ts` checks readings, `japanese-service.test.ts` the lifecycle, `reader-store.test.ts` how hints
  appear and go away, `text-context.test.ts` what a tap means.
- `kanji-hints.spec.ts` compares the hint with the box of the word, in all three layouts, on the dev server and on the
  production build. It also proves that nothing is loaded and no markup changes.
- `VERTICAL_KANJI_BOOK` brings its own font, because the machines of CI only have WenQuanYi Zen Hei for vertical text.
- Timers do not run inside of a chapter, not even in `evaluate()`: its scripts are blocked. Wait outside.

## Known limits

- The dictionary only knows what stands in the selection. It does not look for longer words around it.
- IPAdic is good but not perfect. 日本 alone is にっぽん, 三百 is さん + ひゃく, and names are often guessed.
- Vertical text needs a font that is made for it. If Linux only has WenQuanYi Zen Hei, kanji have no height: they lie on
  top of each other, and can be neither read nor tapped. Noto CJK, which Android uses as well, is fine.
- Comics have no text, so there are no hints.
- FreeDict has several rows for a word if its authors list the translations one by one. They are shown in the order of the source.
- Android may stop a download if Kanso stays in the background for long. It then has to be started again.
