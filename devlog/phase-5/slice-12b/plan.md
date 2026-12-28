# Slice 12b: one-tap dictionaries

## Context

Slice 12 can look words up, but getting a dictionary means Node.js, a build script and `adb push`. This follow-up makes it one tap: Kanso downloads the original open-licensed files, compiles them on the device into the existing `dict_<id>.db` format, and answers the word that was just looked up. No server of our own, nothing bundled, nothing fetched without a tap.

## What I verified (2026-12-28)

| Pack | Source (all HTTPS) | Download | Result | Browser CORS |
| --- | --- | --- | --- | --- |
| English | `en-word.net/downloads/english-wordnet-2026-json.zip` | 9.4 MB | 128,063 words, 136,018 rows, 20.7 MB | blocked |
| Japanese → English | `www.edrdg.org/pub/Nihongo/JMdict_e.gz` + `/kanjidic/kanjidic2.xml.gz` | 10.7 + 1.5 MB | 336,973 rows + 13,108 kanji, about 53 MB | blocked |
| German → English | `download.freedict.org/…/deu-eng…src.tar.xz` | 18.2 MB | 517,488 rows, 47 MB | blocked |
| English → German | same, `eng-deu` | 16.7 MB | 460,286 rows, 42 MB | blocked |
| French → English | same, `fra-eng` | 0.2 MB | 8,504 rows, 0.8 MB | blocked |
| Spanish → English | same, `spa-eng` | 0.1 MB | 4,502 rows, 0.4 MB | blocked |
| "More languages" list | `freedict.org/freedict-database.json` | 0.65 MB | 349 dictionaries | allowed |

CORS was checked in real Chromium. A prototype of the relay below passed all three blocked hosts and refused other paths, other hosts and `POST`.

**Differences from the prompt**
- WordNet 2026 has **128,063** words, not about 162,000. The app will show the real number.
- The `/static/` address redirects to `/downloads/`. I use the final one, because a relative redirect breaks behind the relay.
- `ftp.edrdg.org` has no valid certificate, but `www.edrdg.org` does. So no plain HTTP is needed, and `network_security_config.xml` only gets a corrected comment.
- EDRDG is slow: 90 s for JMdict here. Progress and a real Cancel matter most there.
- FreeDict itself rates `spa-eng` "too small". I include it as asked, with its word count visible.

**Format: TEI, not dictd.** All 349 dictionaries have a TEI release. It is structured and contains its own licence text; dictd is loosely formatted plain text. 15 dictionaries of different ages shared one structure. The catch: German unpacks to **450 MB** of XML, so it must be streamed.

**Compile time and memory** (Node 24 on this PC, real SQLite and libarchive WASM):

| | Time | SQLite memory | libarchive memory |
| --- | --- | --- | --- |
| English | 1.5 s | 47 MB | – |
| Japanese | 5.5 s | 118 MB | – |
| German → English | 14.7 s | 113 MB | 33 MB |

About half of the German time is generic tag and attribute parsing, which a token-based reader avoids. The Pixel will be slower; I will measure it rather than guess.

## Design

### Layer 1: `src/core/`
- `dict-pack.ts`: row types, DDL and insert statements, moved out of `scripts/build-dict-db.ts`. One definition for script and app.
- `jmdict.ts`: the existing JMdict and KANJIDIC2 parser, moved, plus a form that accepts the text in pieces. The script re-exports it, so `build-dict-db.test.ts` stays as it is.
- `wordnet.ts`: joins words with definitions, one JSON file at a time. Parts of speech with more meanings rank first.
- `freedict.ts`: TEI reader on `readMarkup()` tokens, fed in pieces. `<def>` is used when there is no translation. Takes edition, copyright and licence from the header.
- `dictionary-catalog.ts`: Zod-validated catalog (six packs above), `findRecommendedPacksForLanguage()`, FreeDict list schema. `Intl.Locale` turns `deu` into `de`.
- `dictionary-sources.ts`: the allowlist, imported by both `web-http.ts` and `vite.config.ts`.
- `dictionary.ts`: English base forms (`books → book`, `walked → walk`, `running → run`). Exact matches come first, base forms after them, because "left" and "saw" are also words of their own.

**Irregular forms**: WordNet lists 4,411 (`went → go`, `children → child`). They go into the existing key-value table `dict_meta` as `form:went` → `["go"]`. No table, column or index changes; `SPEC.md` §3 documents the key, and `inspectPack()` reads only the keys it knows.

### Layer 2: worker, network, Android
- `workers/dict-builder.worker.ts`, `dict-builder-messages.ts`, `dict-builder/`: one worker per build. Inserts in one transaction, then indexes, then `sqlite3_serialize`. Ending the worker is both the cancel and the way to free memory.
  - `.gz` through `DecompressionStream`, `.zip` through the existing `zip-directory.ts` + fflate, `.tar.xz` through libarchive in 1 MB pieces. The `Libarchive` class moves to its own file for that.
- `HttpAdapter`: `download()` gets an optional `signal`; new `get()` for the FreeDict list.
- **Relay** in `vite.config.ts` (dev and preview): `/relay/dictionary/<host>/<path>`, exact path patterns for the three blocked hosts, only `GET`/`HEAD`, without `Origin`, `Referer` and cookies. If Kanso runs on a server without it, the app says so instead of saving an HTML page.
- **Kotlin**: `downloadFile` and `cancelDownload` in `KansoNativePlugin.kt`, on a thread of their own. Capacitor's `Filesystem.downloadFile()` cannot be cancelled, so it would keep using mobile data for a minute after "Cancel". This also replaces that deprecated call for custom packs.

### Layer 3: `dictionary-service.ts`, `dict-builder-client.ts`
- `installCatalogPack(packId, { onProgress, signal })`: download → compile → end worker → existing `import()` with `stage()`/`commit()`. Writes `source`, `version` and `attribution` to `dict_meta`. Temporary files go in every case.
- `fetchMoreCatalogPacks()`: only on tap, kept in memory for the session.
- `lookupWord()` also returns which pack is missing for the language that was looked up.
- `release()` waits for a running `stage()`. Otherwise closing the book at that moment would break the installation.
- The Japanese pack keeps the id `jmdict-en`, so packs built with the script count as installed.

### Layer 4: `pack-store.ts`, `DictSheet.tsx`, `DictionarySettings.tsx`
- New shared `components/common/PackInstall.tsx`: button, progress (`Downloading…` → `Preparing dictionary…`), Cancel, error with "Try again".
- **Sheet**, if nothing was found and no pack for that language is installed:

| Situation | Shown |
| --- | --- |
| Curated pack exists | "No English dictionary installed" + **Download English Dictionary (9.4 MB)** + licence |
| Other language | "No Polish dictionary installed" + link to the list in the settings |
| Pack installed but off | that it is turned off |
| Language unknown | today's general text |

  The lookup repeats itself when the pack arrives, also if the sheet was closed and opened again meanwhile.
- **Settings**: Installed · Available (Install, size, words, licence) · Browse more languages (loads on tap, with a filter) · Import custom pack (the two existing ways, labels unchanged).

## Tests

- **Unit**: `dictionary-catalog`, `wordnet`, `freedict`, `english forms`, relay allowlist, HTTP (cancel, relay missing). Existing parser tests unchanged.
- **Integration** (`dict-builder.test.ts`): small packed WordNet, JMdict and FreeDict files → real worker code, SQLite and libarchive → real lookups. Also cancel in each phase, damaged download, and nothing left behind. Tables compared with `SPEC.md`.
- **E2E**, dev server and production bundle: one-tap install in the sheet with progress and automatic answer; cancel; install in the settings, reload, look up offline; more languages. Everything mocked with `page.route`.

**Existing tests I have to change**, none weakened:
- `dictionary-and-translate.spec.ts`: "No dictionary installed" becomes "No Japanese dictionary installed".
- `http.test.ts`: Android downloads are checked against the new native method.

## Steps

1. Save `prompt.md` and `plan.md` in `devlog/phase-5/slice-12b/`.
2. Layer 1 with tests → worker and network → service → UI → E2E.
3. Docs: `CODEBASE_MAP.md` (298 of 300 lines, so I condense rows), `japanese-nlp.md`, `DECISIONS.md` (TEI and streaming, relay, native download, irregular forms), `ARCHITECTURE.md`, `SPEC.md` §3/§4/§5/§7, `README.md` with the one-tap way first.
4. `done.md`, one signed commit `feat(slice-12): …` without trailers, push, watch CI with `gh` until green.

## Verification

- `./kanso test`, `pnpm build`, `./kanso apk`.
- Once with the real files in the web app through the relay: English, Japanese, German.
- **Pixel** (connected): it holds your library and your own `dict_jmdict-en.db`. I would not touch that app. Instead I install a temporary copy under another app id, measure English, Japanese and German (time, memory, cancel), and uninstall only that copy. The changed id is not committed.

## Please check

1. **Native download in Kotlin** for a real Cancel: the only new native code.
2. **`form:` keys** in `dict_meta`: the locked tables stay the same, but it is a new convention in `SPEC.md`.
3. **Temporary second app** on your phone for the measurement.
