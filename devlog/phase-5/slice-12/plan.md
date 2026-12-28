# Phase 5, Slice 12: offline dictionary, saved vocabulary with Anki export, two-tier translation

## Context

Slice 11 shows how a kanji word is read. What is missing for reading Japanese (and for Phase 5) is what a word *means*, a way to keep it, and translation of whole passages. This slice adds installable offline dictionary packs, a vocabulary list with Anki export, and translation through Android's installed apps with an in-app fallback.

**Your two decisions:** LibreTranslate over plain HTTP in the home network works on Android from this slice on. On the desktop, DeepL goes through a small local relay in Kanso's own server.

**Limits:** no DDL change in `kanso.db`, no pack in repo or APK, nothing from the Jellyfin or controls slices.

## What I checked, and where it changes the design

| Finding | Consequence |
| --- | --- |
| fast-sql's `getDatabasePath()` only opens `files/<name>.db`, with no sub-folder | **Differs from your prompt:** on Android a pack is `files/dict_<id>.db`, not `dicts/<id>.db`. Web keeps `dicts/<id>.db`. |
| fast-sql holds encrypted and plain connections side by side (source read, not run yet) | `{ encrypted: false, readOnly: true }` next to SQLCipher `kanso.db`. **First step after approval: prove it on the Pixel.** |
| SQLite WASM opens a 20 MB file from memory in about 1 ms and refuses writes. Files marked as WAL fail with `CANTOPEN` | Web opens packs from memory. The importer resets the two WAL marks in its copy of the header |
| DeepL documents that browser calls are not allowed. LibreTranslate sends `Access-Control-Allow-Origin: *` | Native request on Android, relay on the desktop, LibreTranslate directly |
| In debug builds, Capacitor logs every plugin call with its arguments, so also the `Authorization` header | `loggingBehavior: 'none'` in `capacitor.config.ts`. Console output stays visible in Chrome's inspector, but no longer in logcat |
| The Pixel lists 7 apps for `PROCESS_TEXT`, including Google Translate and DeepL | Tier 1 can be tested for real |

## Design

### Layer 1: `src/core/` (pure)
- **`anki-export.ts`**: `exportVocabToAnkiTsv()` with Anki's own header lines (`#separator:tab`, `#html:false`, `#columns:…`), so the header never becomes a card. Tabs and line breaks become spaces, quotes are doubled. `exportVocabToCsv()` follows RFC 4180.
- **`dictionary.ts`**
  - `buildLookupCandidates()`: surface, base form, reading, Latin variants, single kanji.
  - `rankEntries()`: best candidate first, contextual reading before others, equal entries merged. Homophones only appear if the word was written in kana or nothing else matched.
  - `dictPacks` schema, safe pack ids, SQLite header check.
- **`translation.ts`**: `translation` schema, target languages, request builders and Zod validators for both providers, error kinds (key rejected, quota used up, too many requests, too long, unreachable), `isLocalAddress()`.
- **Sentences**: `extractEnclosingSentence()` does not end at `.`, so for books that are not Japanese the sentence comes from `Intl.Segmenter`. Otherwise English vocabulary would be saved with half a paragraph.

### Layer 2: adapters, registered in `src/adapters/index.ts`, `SPEC.md` §4 updated first
- **`DictionaryDbAdapter`** (`src/adapters/database/`)
  - `stage(bytes)` returns `{ query, commit(id), discard }`. `query(id, sql, params)` opens on first use. `remove(id)` closes first. `release()` closes all.
  - A pack is checked before it replaces an older one. The reader's own file is never opened.
  - **Web:** a *second instance* of `sqlite.worker.ts` with new messages, using `sqlite3_deserialize` read-only. Lookups don't block `kanso.db`, and ending the worker frees the memory.
  - **Android:** `writeInChunks()` to a temporary file, open it, then rename. Stale native connections are closed first, as `android-db.ts` already does.
  - Both go through `assertSingleStatement()`.
- **`HttpAdapter`** (`src/adapters/http/`): `request()` and `download(url, onProgress)`.
  - **Android:** `CapacitorHttp.request`. Downloads use `Filesystem.downloadFile`, which is deprecated but still in version 9 and avoids a new dependency.
  - **Web:** `fetch`, and DeepL through the relay.
  - Errors never contain headers or the request body.
- **Relay:** one proxy rule in `vite.config.ts` for `server` and `preview`. It forwards only `/v2/translate` to DeepL, without `Origin` and `Referer`. Without that server, Kanso says why DeepL doesn't work and suggests LibreTranslate.

### Android
- `KansoNativePlugin.kt`: `invokeProcessText({ text })` returns `{ available }` (the TypeScript side still says `launched`). It checks `queryIntentActivities`, then starts the chooser.
- `KansoNativePlugin.kt`: `requestLocalNetworkAccess()`, asked only when a translation goes to a local address.
- `AndroidManifest.xml`: `<queries>` for `PROCESS_TEXT`, permission `ACCESS_LOCAL_NETWORK`.
- `network_security_config.xml`: plain HTTP allowed. Android can't limit this to private addresses. The WebView keeps blocking it (`allowMixedContent: false`), and Settings shows a note for `http://` addresses.

### Layer 3: `src/services/`
- **`dictionary-service.ts`**: list, import from file or URL, enable, delete, `lookupWord()`. Order as in `font-service.ts`: file first, registration last. Japanese goes through `japaneseService.analyzeSelection()`, other text never loads the analyzer. One indexed query per pack, plus one for kanji.
- **`vocab-service.ts`**: list, save, delete, restore, export through `exportTextFile()`. The same word in the same sentence of the same book is updated instead of added twice.
- **`translation-service.ts`**: tier 1, then tier 2, "not set up" as a normal result, `testConnection()`.

### Pack compiler: `scripts/build-dict-db.ts`, `pnpm dict:build`
- Uses `node:sqlite` and reads `.xml`, `.xml.gz`, `.tsv` and `.jsonl`. Reuses `readMarkupTree()` from `src/core/markup-tokens.ts`, one entry at a time. JMdict's own entities (such as `&int;`) are replaced before that, because some share a name with HTML ones.
- One row per valid pair of spelling and reading. `frequency_rank` comes from the priority tags.
- `dict_meta` holds id, name, language, version, counts and attribution. Settings shows the attribution, which the JMdict licence requires.
- KANJIDIC2 uses the JLPT levels from before 2010, so the sheet labels them that way.

### Layer 4: UI
- **`SelectionMenu.tsx`**: adds Dictionary and Translate. **`KanjiHint.tsx`**: adds a Dictionary button. `hint-store.ts` keeps the context of the word for it.
- **New stores:** `dictionary-store.ts` (freed with the book), `vocab-store.ts` (delete with undo as in `glossary-store.ts`), `translation-store.ts`.
- **New panels:** `DictSheet`, `TranslateSheet`, `VocabPanel` in `src/components/panels/`, registered in `ui-store.ts` and in `showsOwnToast` in `App.tsx`.
- **Saving:** every entry in the sheet has its own Save button, so for 生 you pick the meaning that fits.
- **Vocabulary** opens from the library header, Settings and the dictionary sheet.
- **`SettingsPage.tsx`**: sections Dictionaries and Translation in their own components. Keys are masked. The Android method only shows on Android.

## Order of work
1. `devlog/phase-5/slice-12/prompt.md` and `plan.md`.
2. Try a plain read-only `.db` next to `kanso.db` on the Pixel. If that fails, I stop and come back to you.
3. `SPEC.md`, core, compiler, fixtures.
4. Adapters and Kotlin, services, stores and UI.
5. E2E tests, docs, full verification, `done.md`, commit, push, CI.

## Tests
- **Fixtures:** `tests/fixtures/synthetic-dictionary.ts` with small JMdict and KANJIDIC2 XML and builders for `dict_jmdict-test.db` and `dict_en-test.db`, created at run time.
- **Unit:** the six files from your prompt, plus the web and Android dictionary adapters, the HTTP adapters, candidates and ranking, and the settings components. One test searches errors, toasts and console output for the API key.
- **Speed:** `< 20 ms` is measured after analyzer and pack are loaded. The first lookup in a book takes longer and shows that it is loading.
- **E2E:** `tests/e2e/dictionary-and-translate.spec.ts` on the dev server and the built bundle: all three flows from your prompt, the way through the kanji hint, "not set up", and the DeepL relay (mocked).

## Docs
`SPEC.md` (§3 keys in `dict_meta` and settings, §4, §5, §7B), `ARCHITECTURE.md` tree, `CODEBASE_MAP.md` (now 282 of 300 lines, so I will shorten elsewhere), `japanese-nlp.md`, `database.md`, `android-native.md`, `README.md`, and decisions from 054: pack location, second worker, HTTP and relay, logging, plain HTTP and local network.

## Verification
1. `./kanso test`, `pnpm build`, `./kanso apk`.
2. Release build with R8: `./gradlew :app:assembleRelease`, then `dexdump` for `invokeProcessText` and all other plugin methods.
3. **Real pack:** download JMdict and KANJIDIC2 once into the scratchpad, build the pack, measure its size and lookup times on desktop and Pixel. It may come out larger than 25 MB, and I will report the real number. Nothing of it is committed.
4. **Pixel** (install over the existing app, your data stays): import a pack, look up `食べられなかった`, open the system chooser, reach a mock LibreTranslate server on this computer over Wi-Fi, check that logcat contains no key and that books still can't load anything over HTTP. Test data is removed afterwards.
5. **Relay:** one request with an invalid key has to come back as DeepL's own "key rejected". I can't test a successful DeepL translation without a key, so that check stays with you.
6. One signed commit `feat(slice-12): …` without trailers, push, watch CI with `gh` until green.
