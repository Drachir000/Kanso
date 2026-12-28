# Slice 12b: One-tap dictionaries

## What was built

- **In the dictionary sheet**: if there is no dictionary for the language of the word, the sheet offers it: "No English dictionary
  installed", _Download English Dictionary (9.4 MB)_, progress, _Cancel_. As soon as it is ready, the definition appears by itself.
- **In the settings**: _Installed_, _Available_, _Browse more languages_ (more than 300 dictionaries from FreeDict, loaded only on that
  tap) and _Import custom pack_ with the two ways that existed before.
- **Catalog**: Open English WordNet, JMdict + KANJIDIC2, and FreeDict for German – English, French – English, Spanish – English and
  English – German. Kanso downloads the original files and builds the pack on the device. No pack is in the repository or the APK.
- **English word forms**: harbours → harbour, walked → walk, went → go, children → child, taller → tall.
- Progress bars have the colour of the theme everywhere. Chromium painted them green before.

### Core and engine

- `src/core/`: `dictionary-catalog.ts`, `dictionary-sources.ts`, `wordnet.ts`, `freedict.ts`, `english-forms.ts`, `element-cutter.ts`;
  `jmdict.ts` and `dict-pack.ts` moved out of `scripts/build-dict-db.ts`, which now shares them; `dictionary.ts`
- `src/workers/`: `dict-builder.worker.ts`, `dict-builder-messages.ts`, `dict-builder/build-pack.ts`, `dict-builder/pack-writer.ts`,
  `archive/libarchive.ts` (moved out of `libarchive-reader.ts`)
- `src/services/`: `dictionary-service.ts` (`installCatalogPack()`, `fetchMoreCatalogPacks()`, `findGap()`), `dict-builder-client.ts`
- `src/adapters/http/`: `get()`, downloads that can be cancelled, the relay for dictionaries; `vite.config.ts`

### UI

- `components/common/PackInstall.tsx`, `components/panels/DictSheet.tsx`, `components/settings/DictionarySettings.tsx`,
  `components/panels/search-parts.tsx`, `store/pack-store.ts`, `store/dictionary-store.ts`, `styles/index.css`

### Android

- `Downloads.kt`; `downloadFile()`, `cancelDownload()` and the event `downloadProgress` in `KansoNativePlugin.kt`

### Docs

- `README.md`, `SPEC.md` §3, §4, §5 and §7, `ARCHITECTURE.md`, `docs/CODEBASE_MAP.md`, `docs/modules/japanese-nlp.md`,
  `docs/modules/android-native.md`, `docs/DECISIONS.md` 057 and 059 to 062

## Differences from the prompt

- WordNet 2026 has 128,063 words (136,018 entries), not about 162,000. The app shows the real number.
- `ftp.edrdg.org` has no valid certificate, so JMdict comes from `www.edrdg.org`. No plain HTTP is needed.
- FreeDict comes as TEI instead of dictd (decision 060).
- Irregular forms are rows `form:<word>` in `dict_meta`. No table, column or index has changed.

## Verification

- `tsc --noEmit`, ESLint and Prettier: clean
- Vitest: 1905 passed in 93 files
- Playwright: 338 passed on the dev server and the production bundle
- `pnpm build` and `./kanso apk`: ok, `dist-apk/kanso-debug.apk` (30 MB)
- **Real files**, once by hand, never in tests. Time from the tap to the finished dictionary, download included:

  | Pack             | Chromium on the desktop | Pixel 10 Pro |
  | ---------------- | ----------------------- | ------------ |
  | English          | 4 s                     | 5 s          |
  | Japanese         | 23 s                    | 16 s         |
  | German – English | 36 s                    | 22 s         |

- **Pixel 10 Pro**, in a temporary copy of the app with another id, which is uninstalled again: the longest pause of the page was
  67 ms, and the largest process grew to at most 645 MB. "Cancel" during the download and during the build left no file behind. Lookups
  of `went`, `children`, `walked`, `Haus` and `食べられなかった` took 5 to 7 ms and sent nothing to the web.

### Existing tests that were changed

- `http.test.ts`: Android downloads are checked against the new native method.
- `dictionary-and-translate.spec.ts`: "No dictionary installed" is now "No Japanese dictionary installed".
- `tests/e2e/fixtures.ts` is stricter: an unmocked `/relay/` request fails the test.

## Known limits

- French, Spanish and German words have to be looked up in their base form.
- FreeDict's Spanish – English has only 4,500 words. FreeDict itself calls it too small.
- The server of JMdict is slow at times. A download took between 4 and 90 seconds.
- In a browser, installing needs `./kanso web`, because the sources refuse requests from web pages.
- Android may stop a download if Kanso stays in the background for long.

## How to run

```sh
./kanso web              # http://127.0.0.1:5173
./kanso apk --install    # build and install on the phone
./kanso test
```

1. Open an English book, select a word and tap _Dictionary_.
2. Tap _Download English Dictionary (9.4 MB)_. The definition appears by itself.
3. Type `went` into the search field: "went → go".
4. Open Settings → Dictionaries, tap _Install_ next to German – English and then _Cancel_. Nothing is left, and _Install_ is back.
5. Turn on airplane mode, start Kanso again, and look a word up.
