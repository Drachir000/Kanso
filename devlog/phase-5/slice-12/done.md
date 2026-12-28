# Slice 12: Offline dictionary, saved words with Anki export, translation

## What was built

- **Dictionary**: select a word, tap _Dictionary_, or tap the same button next to a kanji hint. The sheet shows the dictionary form
  (`食べられなかった → 食べる`), reading, part of speech, numbered meanings, and every kanji with its readings, strokes, grade and
  JLPT level. Another word can be typed right there.
- **Dictionary packs** in the settings: import a `.db` file or download one from an address, switch it off, delete it. Kanso never
  downloads one by itself, and contains none.
- **`pnpm dict:build`** builds packs from JMdict and KANJIDIC2, or from word lists (`.tsv`, `.jsonl`, also from Wiktionary).
- **Saved words**: keeps the word, its meaning, the sentence and the book. In the library, the settings and the dictionary. With search,
  delete and undo, and export for Anki (`.tsv`) or spreadsheets (`.csv`).
- **Translate**: on Android, the chooser of the system with Google Translate and others. If there is none, in a browser, or if the reader
  prefers it: DeepL API Free or LibreTranslate, inside of Kanso. _Test connection_ checks the settings.

## Files

- New core: `anki-export`, `dictionary`, `sentence`, `translation`, `vocab`
- New adapters: `android-dictionaries`, `web-dictionaries`, `sqlite-worker-client`, `app-file-location`, `http/`. Extended: the worker for
  SQLite, file pickers, native hooks
- Android: `invokeProcessText` and `requestLocalNetworkAccess` in `KansoNativePlugin.kt`, `<queries>` and `ACCESS_LOCAL_NETWORK` in the
  manifest, `network_security_config.xml`
- New services: `dictionary-service`, `vocab-service`, `translation-service`
- New stores: `dictionary-store`, `pack-store`, `vocab-store`, `translation-store`
- New UI: `DictSheet`, `TranslateSheet`, `VocabPanel`, `WordSheet`, `SearchField`, `settings/DictionarySettings`,
  `settings/TranslationSettings`. Extended: `SelectionMenu`, `KanjiHint`, `SettingsPage`, `LibraryPage`
- Build: `scripts/build-dict-db.ts`, `patches/@capgo__capacitor-fast-sql@9.0.2.patch`, relay in `vite.config.ts`, `capacitor.config.ts`
- Tests: `dictionary-and-translate.spec.ts`, ten new unit test files, `synthetic-dictionary.ts`
- Docs: `SPEC.md` §3, §4, §5, §7B; `ARCHITECTURE.md`, `README.md`, `CODEBASE_MAP.md`, `japanese-nlp.md`, `database.md`,
  `android-native.md`, decisions 054 to 059

No change to the schema of `kanso.db`.

## Differences from the plan and the prompt

- **fast-sql is patched**, which was not in the plan. Every query on the Pixel took 50 to 60 ms because of how its server sends answers.
  Now it is 7 to 11 ms. Without that, no lookup could stay below 20 ms (decision 055).
- **The complete pack has 53 MB**, not 20 to 25: 336,973 rows, one for each pair of spelling and reading, and two indexes. Built in 4 s.
- **On Android, packs lie in `files/dict_<id>.db`**, because fast-sql opens nothing in sub-folders (decision 054).
- The popover with a kanji hint is now taller, because the button for the dictionary is above the reading.

## Changes to existing browser tests

- `annotations.spec.ts` and `search.spec.ts` count the buttons for selected text. There are one and two more now.
- `lightbox.spec.ts` tapped where the larger menu now is. It taps one paragraph further down.

## Checks

- 1773 unit tests in 89 files; 328 browser tests on the dev server and the production bundle. None skipped.
- `./kanso test` and `./kanso apk` pass. The latter starts with `pnpm build`. In the release build with R8, all 16 plugin methods and 3 callbacks are still there.
- **On the Pixel 10 Pro**, with the real pack: downloaded and added in 1.6 s; `食べられなかった` → `食べる` with 食. The first word of a book
  takes 0.6 s, every further one about 50 ms after the 200 ms pause for typing. The chooser opens with Google Translate. Saving
  and exporting for Anki works. A translation over plain HTTP works (through USB). Neither the key nor the text is in the log of the phone. A
  book with an image at an `http://` address did not load it.
- The relay passes a request on to DeepL: an invalid key comes back as DeepL's own refusal. Other addresses are not passed on.
- All test data was removed from the phone, and the permission was reset.

## Not checked

- **A successful translation with DeepL**, because that needs a key.
- **A LibreTranslate server over Wi-Fi.** Android asked for the permission and it was granted, but the firewall of the computer (`ufw`)
  blocked the connection to the test server. After 30 s, Kanso said that the server took too long.

## Seen during the tests

In one complete run, 3 browser tests on the dev server failed because the page reloaded in the middle. The cause was not found.
Vite reloads the page when a file changes that it watches, and a release build was running at the same time, but repeating
that build did not bring the reload back. The two complete runs after that had none, the first of them with an empty cache.

## How to run

- `pnpm dict:build --jmdict JMdict_e.gz --kanjidic kanjidic2.xml.gz`: build the dictionary. The README has the links
- `./kanso web`: the app in the browser, with the relay for DeepL
- `./kanso apk --install`: build and install `dist-apk/kanso-debug.apk`
- `./kanso test`: all checks
