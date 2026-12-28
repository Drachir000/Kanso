# Kanso — Technical Specification & Contracts

## 1. Locked Technology Stack & Versions

| Layer | Technology / Package | Version / Target | Notes |
| --- | --- | --- | --- |
| **Runtime / Package Mgr** | Node.js LTS + `pnpm` | Node `>= 24.0.0`, pnpm `>= 10.0.0` | Node 24 required by Capacitor 9 |
| **Language** | TypeScript | `^5.8.0` (`strict: true`, `noUncheckedIndexedAccess: true`) | Zero `any` in `src/core/` and `src/adapters/` |
| **UI Framework** | React + Vite | React `^19.1.0`, Vite `^6.3.0` | Functional components + hooks only |
| **Styling & Icons** | Tailwind CSS + `lucide-react` | Tailwind CSS `^4.1.0` | CSS custom properties for themes & safe areas |
| **Bundled Fonts** | `@fontsource-variable/literata`, `source-serif-4`, `atkinson-hyperlegible-next` | `^6.0.0` | SIL OFL 1.1, served from the app itself. Japanese uses the fonts of the system (`docs/DECISIONS.md` 017) |
| **State & Validation** | Zustand + Zod | Zustand `^5.0.0`, Zod `^3.24.0` | Zod validates all external JSON (Jellyfin, backups, settings) |
| **Mobile Shell** | Capacitor 9 | `@capacitor/core`, `@capacitor/cli`, `@capacitor/android` `^9.2.0` | `compileSdk 37` (Android 17), `minSdk 26`, `targetSdk 37`, native `SystemBars` |
| **Native Android Build** | Java JDK + Gradle | OpenJDK 21 | Android SDK Build-Tools 37.x, Platform 37 |
| **EPUB3 Engine** | `foliate-js` | Upstream git commit `78914ae` (MIT) + `patches/` | Handles EPUB2/3, MOBI, AZW3, FB2, CFI, `<ruby>`, `vertical-rl`, SVG overlays. The npm package of that name is not from the author (`docs/DECISIONS.md` 008) |
| **Comic Archives** | `fflate` + `libarchive.js` + `node-unrar-js` | `fflate@^0.8.4`, `libarchive.js@^2.0.2`, `node-unrar-js@^2.0.2` | `fflate` for ZIP; `libarchive.js` WASM for RAR4/RAR5/7z; UnRAR WASM for RAR files that libarchive cannot read, such as solid RAR4 (`docs/DECISIONS.md` 022, 023). All inside `archive.worker.ts` |
| **SQLite (Android)** | `@capgo/capacitor-fast-sql` + `net.zetetic:sqlcipher-android` | `^9.0.0`, `4.20.0` | Via localhost HTTP. SQLCipher is required because Android's own SQLite has no FTS5 (`docs/DECISIONS.md` 001) |
| **SQLite (Web)** | `@sqlite.org/sqlite-wasm` | `3.55.0-build1` | Official SQLite WASM in `sqlite.worker.ts`, OPFS SAH pool, no COOP/COEP headers needed |
| **Japanese NLP** | `@patdx/kuromoji` | `1.0.4` (exact) + `patches/` | ES module port of kuromoji.js with IPAdic (12 `.dat.gz` files, 17.8 MB, bundled as `.bin`). Runs strictly inside `kuromoji.worker.ts`. `kuromoji-es` does not exist on npm (`docs/DECISIONS.md` 050, 051) |
| **Unit & Integration Tests** | Vitest + Testing Library + `jsdom` | Vitest `^3.1.0` | Built-in JUnit XML reporter (`vitest-junit.xml`) |
| **Web E2E Tests** | Playwright | `@playwright/test@^1.52.0` | Built-in JUnit XML reporter (`playwright-junit.xml`) |
| **Lint & Format** | ESLint (flat config) + Prettier | ESLint `^9.x` | Strict unused-vars & import-boundary rules |

---

## 2. Capacitor 9 & Android 17 Configuration Contract
- **`capacitor.config.ts`**:
  - `appId`: `'app.kanso.reader'`
  - `appName`: `'Kanso'`
  - `webDir`: `'dist'`
  - `plugins.SystemBars.insetsHandling`: `'native'` (use standard CSS `env(safe-area-inset-top|bottom|left|right)`), with `initialViewportFitValueHint`: `'cover'` to avoid a layout jump on start.
  - `android.allowMixedContent`: `false` (except explicit loopback cleartext via `network_security_config.xml` for `@capgo/capacitor-fast-sql` localhost server and user-configured LAN Jellyfin servers).
- **Android 17 Cleartext & LAN Config (`android/app/src/main/res/xml/network_security_config.xml`)**:
  - Explicitly permits `cleartextTrafficPermitted="true"` for `127.0.0.1` / `localhost` (required by `@capgo/capacitor-fast-sql`) and optionally local LAN Jellyfin HTTP servers when user enables local HTTP.
- **Release R8/ProGuard**: Capacitor 9 enables R8 in release builds by default; keep rules must preserve `app.kanso.reader.KansoNativePlugin` and Capacitor plugin reflection classes.
- **Android Intent Filters (`AndroidManifest.xml`)**:
  - Register `ACTION_VIEW` for MIME types `application/epub+zip`, `application/vnd.comicbook+zip`, `application/vnd.comicbook-rar`, `application/x-cbz`, `application/x-cbr`, `application/x-cb7`, and path patterns `*.epub`, `*.cbz`, `*.cbr`, `*.cb7`.
  - Declare `MANAGE_EXTERNAL_STORAGE` (requested at runtime only when user opens Device File Explorer) with graceful SAF fallback.

---

## 3. Locked SQLite Schema (`kanso.db`)

**Mandatory Database Pragmas & Rules:**
- Enable `PRAGMA journal_mode = WAL;` and `PRAGMA foreign_keys = ON;` on every connection open. On the web, `PRAGMA locking_mode = EXCLUSIVE;` must come first, which limits Kanso to one open tab.
- **Single-Statement Rule**: Every `db.execute(sql, params)` call MUST contain strictly ONE SQL statement (required by `@capgo/capacitor-fast-sql`).
- Every schema change increments `schema_migrations.version` and runs inside a transaction.
- `app_settings` holds one row per key of `AppSettings` (`src/core/types.ts`), validated with Zod on every read: `theme`, `customTheme`, `customFonts` (metadata of imported fonts; the files are in `fonts/`), one preset per profile (`preset:epub:horizontal`, `preset:epub:vertical-rl`, `preset:comic`), `comicReadingModes` (book id → reading mode, only for comics where the user chose one), `libraryView`, `readingFlow`, `verticalReadingFlow`, `furigana`, `libraryFilters` (format, status, language and order of the list of books), `tapZones` (`{ preset, custom }`, an action for each of five regions), `imageDimming` (`{ dimImagesInDarkMode, strength }`, 0.70 to 0.95), `brightnessGesture`, `volumeKeys` (`{ enabled, inverted }`), `showFooterClock`. Three more keys are records of the library rather than settings, and are read by `src/services/library-records.ts` only: `seriesAliases` (former names of renamed and merged series → series id), `standaloneBooks` (ids of books that the user took out of a series), and one `seenFiles:<watched folder id>` per watched folder (path → size and date of every file that a scan has already looked at).

```sql
-- Migration tracking
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at INTEGER NOT NULL
);

-- Series grouping
CREATE TABLE IF NOT EXISTS series (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort_name TEXT NOT NULL,
  auto_detected INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Books & Comics library
CREATE TABLE IF NOT EXISTS books (
  id TEXT PRIMARY KEY,
  file_hash TEXT NOT NULL UNIQUE,
  file_path TEXT NOT NULL,
  storage_kind TEXT NOT NULL CHECK (storage_kind IN ('internal', 'external', 'saf_uri', 'opfs')),
  format TEXT NOT NULL CHECK (format IN ('epub', 'cbz', 'cbr', 'cb7', 'mobi', 'azw3', 'fb2')),
  title TEXT NOT NULL,
  sort_title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT 'unknown',
  writing_mode TEXT NOT NULL DEFAULT 'auto' CHECK (writing_mode IN ('auto', 'ltr', 'rtl', 'vertical-rl')),
  cover_path TEXT,
  page_count INTEGER,
  file_size INTEGER NOT NULL DEFAULT 0,
  series_id TEXT REFERENCES series(id) ON DELETE SET NULL,
  series_index REAL,
  jellyfin_server_id TEXT,
  jellyfin_item_id TEXT,
  read_status TEXT NOT NULL DEFAULT 'unread' CHECK (read_status IN ('unread', 'reading', 'finished')),
  fts_indexed INTEGER NOT NULL DEFAULT 0,
  added_at INTEGER NOT NULL,
  last_opened_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_books_series ON books(series_id, series_index);
CREATE INDEX IF NOT EXISTS idx_books_last_opened ON books(last_opened_at DESC);
CREATE INDEX IF NOT EXISTS idx_books_jellyfin ON books(jellyfin_server_id, jellyfin_item_id);

-- Custom shelves / folders
CREATE TABLE IF NOT EXISTS shelves (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS book_shelves (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  shelf_id TEXT NOT NULL REFERENCES shelves(id) ON DELETE CASCADE,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (book_id, shelf_id)
);

-- Exact reading progress
CREATE TABLE IF NOT EXISTS progress (
  book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  location_cfi TEXT,              -- EPUB CFI string
  chapter_index INTEGER NOT NULL DEFAULT 0,
  char_offset INTEGER NOT NULL DEFAULT 0,
  page_index INTEGER NOT NULL DEFAULT 0, -- Comic 0-based page index
  scroll_fraction REAL NOT NULL DEFAULT 0.0,
  percent REAL NOT NULL DEFAULT 0.0,
  updated_at INTEGER NOT NULL
);

-- Labeled bookmarks
CREATE TABLE IF NOT EXISTS bookmarks (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  location_cfi TEXT,
  page_index INTEGER,
  chapter_title TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  excerpt TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bookmarks_book ON bookmarks(book_id, created_at DESC);

-- Highlights & notes
CREATE TABLE IF NOT EXISTS highlights (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  cfi_range TEXT NOT NULL,
  chapter_index INTEGER NOT NULL DEFAULT 0,
  chapter_title TEXT NOT NULL DEFAULT '',
  selected_text TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT 'amber' CHECK (color IN ('amber', 'green', 'blue', 'pink', 'purple')),
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_highlights_book ON highlights(book_id, chapter_index);

-- Full-text search & Spoiler-Free Series First-Mention (FTS5 trigram)
-- Note: Standalone metadata table paired with FTS5 for exact numeric range filtering
CREATE TABLE IF NOT EXISTS book_chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  chapter_index INTEGER NOT NULL,
  chapter_title TEXT NOT NULL DEFAULT '',
  paragraph_index INTEGER NOT NULL,
  char_offset INTEGER NOT NULL,
  location_cfi TEXT,
  text_content TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_book_chunks_order ON book_chunks(book_id, chapter_index, char_offset);

CREATE VIRTUAL TABLE IF NOT EXISTS book_text_fts USING fts5(
  text_content,
  content='book_chunks',
  content_rowid='id',
  tokenize='trigram'
);

-- Pinned Series Glossary (created from First-Mention results or manual entry)
CREATE TABLE IF NOT EXISTS series_glossary (
  id TEXT PRIMARY KEY,
  series_id TEXT NOT NULL REFERENCES series(id) ON DELETE CASCADE,
  term TEXT NOT NULL,
  definition TEXT NOT NULL,
  source_book_id TEXT REFERENCES books(id) ON DELETE SET NULL,
  source_chapter_index INTEGER,
  source_cfi TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_glossary_series ON series_glossary(series_id, term);

-- Saved Vocabulary (Japanese & general, Anki-exportable)
CREATE TABLE IF NOT EXISTS saved_vocab (
  id TEXT PRIMARY KEY,
  word TEXT NOT NULL,
  reading TEXT NOT NULL DEFAULT '',
  base_form TEXT NOT NULL DEFAULT '',
  meaning TEXT NOT NULL,
  context_sentence TEXT NOT NULL DEFAULT '',
  book_id TEXT REFERENCES books(id) ON DELETE SET NULL,
  book_title TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

-- Jellyfin server connections
CREATE TABLE IF NOT EXISTS jellyfin_servers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL,
  access_token TEXT NOT NULL,
  device_id TEXT NOT NULL,
  bookreader_plugin_enabled INTEGER NOT NULL DEFAULT 0,
  last_synced_at INTEGER,
  created_at INTEGER NOT NULL
);

-- Lightweight reading stats
CREATE TABLE IF NOT EXISTS reading_sessions (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL
);

-- Key-value app settings & per-format typography presets (JSON values)
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Watched local folders (Android device explorer)
CREATE TABLE IF NOT EXISTS watched_folders (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  last_scanned_at INTEGER
);
```

### Offline Dictionary SQLite Schema (`dict_<pack_id>.db`)
Stored as separate attachable/standalone SQLite databases so the core APK stays small and packs can be downloaded or sideloaded independently:
```sql
CREATE TABLE IF NOT EXISTS dict_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY,
  headword TEXT NOT NULL,      -- Kanji or word form (e.g. '食べる')
  reading TEXT NOT NULL,       -- Kana or IPA (e.g. 'たべる')
  pos TEXT NOT NULL DEFAULT '',
  glosses_json TEXT NOT NULL,  -- JSON string[] of definitions
  frequency_rank INTEGER NOT NULL DEFAULT 999999
);

CREATE INDEX IF NOT EXISTS idx_entries_headword ON entries(headword);
CREATE INDEX IF NOT EXISTS idx_entries_reading ON entries(reading);

CREATE TABLE IF NOT EXISTS kanji_entries (
  literal TEXT PRIMARY KEY,    -- Single kanji character (e.g. '食')
  onyomi_json TEXT NOT NULL,
  kunyomi_json TEXT NOT NULL,
  meanings_json TEXT NOT NULL,
  stroke_count INTEGER,
  jlpt_level INTEGER,
  grade INTEGER
);
```
- **`dict_meta` keys**: `id` (`a-z`, `0-9` and `-`), `name`, `language` (language of the headwords, such as `ja`), `version`, `attribution` (shown in the settings, required by most licences), `entry_count`, `kanji_count`, `source` (addresses of the original files, separated by spaces; only in packs that Kanso has built from its catalog). All are optional: Kanso derives what is missing from the file. `kanji_entries` is optional as well. The two indexes are not, because lookups would be slow without them.
- **Kana headwords**: JMdict words that are usually written in kana (`uk`) also have a row with the reading as the headword, so that する finds `為る` before rare words with the same sound.
- **Irregular forms**: a pack may have rows in `dict_meta` with the key `form:<lower-case form>` and a JSON array of headwords as the value, such as `form:went` → `["go"]`. Lookups in English use them together with the regular endings.
- **Files**: packs are plain, unencrypted SQLite files. Web: `dicts/<pack_id>.db` in the app files. Android: `files/dict_<pack_id>.db`, because fast-sql opens files in no other folder. Kanso only ever opens its own copy, and read-only.
- **Registration**: `app_settings.dictPacks` lists the installed packs: `{ id, name, language, version, attribution, entryCount, kanjiCount, fileSize, enabled, importedAt }[]`. The file comes first and the list last.
- **Backups**: `KansoBackupV1Schema` in `src/core/backup-schema.ts` is a strict list of what a backup may contain. Never in there: `jellyfin_servers`, `jellyfin_item_id`, the keys `translation`, `dictPacks`, `customFonts` and `seenFiles:*`, `watched_folders`, and every `file_path`. Books are matched by `file_hash` only.
- **Translation settings**: `app_settings.translation`: `{ preferredTier: 'native-first' | 'in-app', provider: 'none' | 'deepl-free' | 'libretranslate', targetLanguage, deeplApiKey, libreTranslateUrl, libreTranslateApiKey }`.

---

## 4. PlatformAdapter TypeScript Interfaces (`src/adapters/`)

```ts
export type SQLValue = string | number | null | Uint8Array;

export interface DatabaseAdapter {
  init(): Promise<void>;
  execute(statement: string, params?: SQLValue[]): Promise<{ changes: number; lastInsertRowId?: number }>;
  query<T = Record<string, unknown>>(statement: string, params?: SQLValue[]): Promise<T[]>;
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

type DictionaryQuery = <T = Record<string, unknown>>(statement: string, params?: SQLValue[]) => Promise<T[]>;

// Dictionary packs: separate SQLite files, read-only. One statement per call, as everywhere.
export interface DictionaryDbAdapter {
  stage(appFile: string): Promise<{ // takes over a file from the app files, without touching the installed packs
    query: DictionaryQuery;
    commit(packId: string): Promise<void>; // replaces an older version
    discard(): Promise<void>;
  }>;
  query<T>(packId: string, statement: string, params?: SQLValue[]): Promise<T[]>; // opens the pack on first use
  remove(packId: string): Promise<void>; // closes it before deleting the file
  release(): Promise<void>; // closes all packs and frees their memory
}

// `reason` is 'unreachable', 'blocked' (the browser does not allow it), 'timeout', 'no-local-access', 'unauthorized' (401),
// 'forbidden' (403), 'moved' (a redirect that was not followed) or 'not-found' (every other answer without a file).
export class HttpError extends Error { readonly reason: HttpProblem }

export interface HttpRequest {
  url: string; // never contains a key or token
  headers?: Record<string, string>;
  body?: string; // only for `post` and `put`
  followRedirects?: boolean; // default true. Must be false with a token, or the next server would get it, too
}
export interface HttpAnswer { status: number; body: string }

// The only way to the network. Errors never contain the address, headers or the body, because those hold keys.
// On Android, every method first asks for access to the local network if the server is in there.
export interface HttpAdapter {
  // These four also resolve if the server reports a problem.
  get(request: HttpRequest): Promise<HttpAnswer>;
  post(request: HttpRequest): Promise<HttpAnswer>;
  put(request: HttpRequest): Promise<HttpAnswer>;
  delete(request: HttpRequest): Promise<HttpAnswer>;
  // Small files, such as a cover. Rejects unless the server sends one.
  getBytes(request: HttpRequest): Promise<Uint8Array>;
  // Into the app files, on Android without passing through JavaScript. Rejects with the reason of `signal` if it is
  // aborted, and leaves no file behind.
  download(request: HttpRequest, appFile: string, onProgress: (received: number, total: number | null) => void, signal?: AbortSignal): Promise<void>;
}

export interface DirectoryEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  modifiedAt: number;
  extension?: string;
}

export interface StorageRoot { label: string; path: string }

// Rejection of everything below that touches files of the user. `reason` is 'missing' or 'no-access'.
export class FileUnavailableError extends Error { readonly reason: 'missing' | 'no-access' }

// There is deliberately no method that changes or deletes a file of the user.
export interface FileSystemAdapter {
  readFileBytes(path: string, storageKind: 'internal' | 'external' | 'saf_uri' | 'opfs'): Promise<Uint8Array>;
  statFile(path: string, storageKind: StorageKind): Promise<{ size: number; modifiedAt: number } | null>; // null: the file is gone
  writeAppFile(relativePath: string, data: Uint8Array): Promise<string>;
  copyIntoAppFiles(path: string, relativePath: string): Promise<string>; // Android: stream to stream in Kotlin
  moveAppFile(from: string, to: string): Promise<string>; // both in the app files
  deleteAppFile(relativePath: string): Promise<void>;
  listDirectory(path: string): Promise<DirectoryEntry[]>; // folders and supported files, folders first
  pickBookFiles(): Promise<Array<{ name: string; read(): Promise<Uint8Array>; externalPath?: string }>>; // read one at a time
  pickFontFile(): Promise<{ name: string; bytes: Uint8Array } | null>;
  pickBackupFile(): Promise<{ name: string; bytes: Uint8Array } | null>;
  pickDictionaryFile(): Promise<{ name: string; read(): Promise<Uint8Array>; externalPath?: string } | null>;
  canPickDirectory(): boolean; // false in browsers without showDirectoryPicker()
  pickDirectory(): Promise<StorageRoot | null>; // Android: SAF tree with a persisted grant; web: showDirectoryPicker()
  releaseDirectory(path: string): Promise<void>;
  hasAllFilesAccess(): Promise<boolean>;
  requestAllFilesAccess(): Promise<boolean>; // resolves when the user returns from the system settings
  getDefaultStorageRoots(): Promise<Array<StorageRoot & { isPicked?: boolean }>>;
}

export interface NativeHooksAdapter {
  isNativeAndroid(): boolean;
  setImmersiveMode(enabled: boolean): Promise<void>;
  setSystemBarsTheme(theme: { background: string; isDark: boolean }): Promise<void>; // Android: icon contrast; web: theme-color
  exportImageLossless(params: { bytes: Uint8Array; filename: string; mimeType: string }): Promise<{ savedPath: string }>;
  exportTextFile(params: { text: string; filename: string; alternativeFilename?: string; mimeType: string }): Promise<{ savedPath: string }>; // web: download; Android 11+: Documents/Kanso/, never overwrites: takes the second name if the first is taken
  copyText(text: string): Promise<void>; // rejects if the clipboard is not available
  setSelectionToolbar(enabled: boolean): Promise<void>; // Android: the system's toolbar above selected text; web: no-op
  setVolumeKeyNavigation(enabled: boolean, onKey: (direction: 'up' | 'down') => void): Promise<() => void>; // the last listener that leaves gives the keys back; web: no-op
  getScreenBrightness(): Promise<number>; // 0.0..1.0, or -1 if nobody knows
  setScreenBrightness(value: number): Promise<void>; // -1 gives it back to the system. Web: `--screen-dim` for a dark layer over the pages
  invokeNativeTranslate(text: string): Promise<boolean>; // false if unavailable -> fallback to in-app sheet
  getLaunchIntentFile(): Promise<{ path: string; name: string; storageKind: 'external' | 'saf_uri' } | null>; // answers once
  onLaunchIntentFile(listener: (file: LaunchFile) => void): Promise<() => void>; // files that arrive while the app is running
  onAppHidden(listener: () => void): Promise<() => void>; // last chance to save: visibilitychange/pagehide + Android appStateChange
  onAppShown(listener: () => void): Promise<() => void>;
}
```

---

## 5. Custom Kotlin Plugin Contract (`KansoNativePlugin.kt`)

Plugin name: `KansoNative` (`package app.kanso.reader`). Wherever a method takes a `path` of the device, that is a real path or a `content://` address. Such methods reject with the code `NOT_FOUND` or `NO_ACCESS` if the file is out of reach:
1. `hasAllFilesAccess()` / `requestAllFilesAccess()` → `{ granted }` — checks `Environment.isExternalStorageManager()` and opens `Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION`. Answers when the user returns.
2. `listDirectory({ path })` → `{ entries }` — enumerates directories & supported ebook/comic files (`.epub`, `.cbz`, `.cbr`, `.cb7`, `.mobi`, `.azw3`, `.fb2`), also in a picked SAF folder. `getDefaultStorageRoots()` → `{ roots }`: internal storage, SD cards, usual folders and picked folders.
3. `readFileChunk({ path, offset, length })` → base64, at most 4 MB — reads large archives (500MB+ colored manga) without triggering Android Binder `TransactionTooLargeException`. Only used when the WebView's local server cannot stream the file.
4. `exportImageToGallery({ cachePath, filename, mimeType })` → `{ savedPath }` — copies a file from the app's cache folder unmodified via `MediaStore.Images.Media` into `Pictures/Kanso/` (`RELATIVE_PATH`, `IS_PENDING`), zero re-encoding. The caller writes the cache file first and deletes it afterwards. Requires Android 10; older versions reject with `UNAVAILABLE`.
5. `setVolumeKeyInterception({ enabled })` + `volumeKeyPressed` Capacitor event (`{ direction: 'up' | 'down' }`) — wired via `MainActivity.dispatchKeyEvent()`. Consumes key down and key up, so the volume slider stays away. A key that is held reports at most every 300 ms. Without a listener, nothing is intercepted.
6. `getBrightness()` / `setBrightness({ value })` — modifies `window.attributes.screenBrightness` cleanly on UI thread: 0.01 to 1, or `BRIGHTNESS_OVERRIDE_NONE` below 0. `getBrightness()` returns `{ value }`: the override of the window, otherwise the brightness of the system as 0..1, otherwise -1.
7. `invokeProcessText({ text })` → `{ available }` — fires `Intent.ACTION_PROCESS_TEXT` (`text/plain`, `EXTRA_PROCESS_TEXT_READONLY = true`) with system chooser so Pixel's installed Google Translate / DeepL sheet opens seamlessly. `available` is false if no app handles it, and nothing opens. Requires the `<queries>` element in the manifest.
8. `getInitialIntentFile()` + `launchIntentFile` Capacitor event — the file of an Android `"Open With"`. Every file is handed over exactly once: as the event if somebody listens, otherwise through the method. Relaunches from the recent apps are ignored.
9. `setSelectionToolbar({ enabled })` — hides or shows Android's own floating toolbar for selected text. Hidden while a book is open, where Kanso has its own actions, and shown for text fields. Implemented in `KansoWebView`, because only the web view can change that toolbar.
10. `statFile({ path })` → `{ file: { size, modifiedAt } | null }`; `copyToAppFiles({ path, destination })` — copies a file into the app's private storage, stream to stream.
11. `pickFiles()` — the system's file picker for any number of books. `pickDirectory()` — `ACTION_OPEN_DOCUMENT_TREE` with a persisted read permission. `releaseDirectory({ path })` gives that up.
12. `requestLocalNetworkAccess({ host })` → `{ granted }` — asks for `ACCESS_LOCAL_NETWORK` if `host` is in the local network and Android 17 or newer requires it. Everything else is granted without a question.
13. `downloadFile({ url, destination, headers?, followRedirects? })` — downloads into the app's private storage, on a thread of its own. The file gets its name only when it is complete. Rejects with `UNAUTHORIZED`, `FORBIDDEN`, `MOVED` (a redirect, if `followRedirects` is false), `NOT_FOUND`, `TIMEOUT` or `CANCELLED`. No message contains the address or a header. `cancelDownload({ destination })` ends it at once. Event `downloadProgress`: `{ destination, received, total }`, `total` is -1 if unknown.

`AndroidManifest.xml` declares `MANAGE_EXTERNAL_STORAGE` and three `ACTION_VIEW` filters: the MIME types of §2, `application/octet-stream` for `content://`, and file name suffixes. It also declares `ACCESS_LOCAL_NETWORK`, and `<queries>` for `ACTION_PROCESS_TEXT` with `text/plain`.

---

## 6. Archive, Image & Magic-Byte Spec

| Format | Magic Bytes (Hex) | Handler |
| --- | --- | --- |
| ZIP / EPUB / CBZ | `50 4B 03 04` (or `50 4B 05 06`) | `fflate` (Worker) |
| RAR4 | `52 61 72 21 1A 07 00` | `libarchive.js` WASM, UnRAR WASM if solid or as fallback (Worker) |
| RAR5 | `52 61 72 21 1A 07 01 00` | `libarchive.js` WASM, UnRAR WASM as fallback (Worker) |
| 7-Zip (CB7) | `37 7A BC AF 27 1C` | `libarchive.js` WASM (Worker) |
| JPEG | `FF D8 FF` | Native `createImageBitmap` / `<img>` |
| PNG | `89 50 4E 47 0D 0A 1A 0A` | Native `createImageBitmap` / `<img>` |
| WebP | `52 49 46 46 .... 57 45 42 50` | Native `createImageBitmap` / `<img>` |
| AVIF | `.... 66 74 79 70 61 76 69 66` | Native `createImageBitmap` / `<img>` |
| GIF | `47 49 46 38` | Native `createImageBitmap` / `<img>` |

- **Excluded Archive Entries**: Ignore `__MACOSX/`, dotfiles (`/.`), `Thumbs.db`, `desktop.ini`, `ComicInfo.xml` (parsed separately for metadata), and any entry failing image magic-byte check.
- **Damaged Archives**: Cut-off, encrypted or multi-part archives are refused with a reason. Only a single entry that is empty, no image or cannot be unpacked is left out (`docs/DECISIONS.md` 024).
- **Oversized Texture Guard**: If `bitmap.width > 4096 || bitmap.height > 4096` (common in tall Webtoon strips or high-res colored scans), downscale display copy cleanly to `<= 4096px` max dimension while retaining original archive entry index so Lightbox Lossless Export always writes the 100% original file bytes. Long strips that would become too narrow are laid out in columns on one copy of at most 4096 x 4096 px and put together again on the page (`docs/DECISIONS.md` 030).
- **Page Sizes**: The worker reads width and height from at most the first 64 KB of each page while listing the archive. Unknown sizes are laid out as 2:3 and corrected after decoding.
- **Live Page Limit**: `[i-1, i, i+1, i+2]`, at most 4 Blob URLs. In 2-up the previous, current and next spread, at most 6. If 4 or more flat strips are visible at once, exactly the visible ones.

---

## 7. External API Contracts

### A. Jellyfin REST API
- **Authorization Header**:
  `Authorization: MediaBrowser Client="Kanso", Device="<deviceName>", DeviceId="<uuid>", Version="<appVersion>", Token="<accessToken>"`
  - Values are percent-encoded. Jellyfin decodes them. Before the login, there is no `Token`.
  - Every request sends the header, also for covers and downloads. The token never becomes a part of an address (`?api_key=`), and requests never follow redirects.
- **Endpoints Used** (checked with Jellyfin 10.11 and 12.4):
  - `POST /Users/AuthenticateByName` — login `{ Username, Pw }` → `{ AccessToken, ServerId, User: { Id, Name } }`
  - `GET /Users/{userId}/Views` — discover Book libraries (`CollectionType === 'books'`)
  - `GET /Users/{userId}/Items?ParentId={libId}&IncludeItemTypes=Book&Recursive=true&Fields=Overview,Path,ProviderIds,SeriesName,IndexNumber` — plus `SearchTerm`, `StartIndex`, `Limit`, `SortBy` and `SortOrder`. With `Ids` instead of `ParentId`: the played state of known books. If the name of a file says nothing about a series, `SeriesName` is only the name of its folder.
  - `GET /Items/{itemId}/Images/Primary?maxWidth=480&quality=85` — cover art
  - `GET /Items/{itemId}/Download` — raw unmodified `.epub`/`.cbz`/`.cbr` binary download. 403 if the user may not download.
  - `POST /Users/{userId}/PlayedItems/{itemId}` / `DELETE /Users/{userId}/PlayedItems/{itemId}` — Standard Mode read-status sync
  - `POST /Sessions/Logout` — makes the token worthless when a server is disconnected
- **Optional `jellyfin-plugin-bookreader` Sync Mode** ([codevardhan/jellyfin-plugin-bookreader](https://github.com/codevardhan/jellyfin-plugin-bookreader), opt-in toggle per server):
  - `GET /api/BookReader/books/{itemId}/progress` → `{ percentage, isFinished, lastReadAt, position, currentPage, totalPages, chapterIndex, … }`. `percentage` is 0..100, `position` any text (Kanso: the CFI), and `currentPage` counts from 1.
  - `PUT /api/BookReader/books/{itemId}/progress` with the same fields. `lastReadAt` is the one of the last `GET`. 409 `{ error, serverProgress }` if there is newer progress by now. The server stores the time of the request as the new `lastReadAt`.
  - 404 with `{ error }`: the plugin is there, but nothing is saved for this book. Any other 404: there is no plugin. Then Kanso falls back to Standard Mode, with a subtle status note in the server settings.
  - It has no endpoint for bookmarks.

### B. Optional Tier-2 In-App Translation APIs
- **DeepL API Free**: `POST https://api-free.deepl.com/v2/translate` (`Authorization: DeepL-Auth-Key <key>`), user-supplied key stored locally in `app_settings`. Body `{ text: [passage], target_lang }` → `{ translations: [{ detected_source_language, text }] }`. 403: key refused, 413: too long, 429: too many requests, 456: quota used up.
- **LibreTranslate**: `POST <userBaseUrl>/translate` (`{ q, source: 'auto', target, api_key? }`) → `{ translatedText, detectedLanguage: { language, confidence } }`. Errors are `{ error }` with 400, 403, 429 or 500.
- **Transport**: natively on Android, where neither CORS nor mixed content applies. In browsers, LibreTranslate allows direct requests. DeepL does not, so its requests go to `/relay/deepl/v2/translate` on Kanso's own server (`vite.config.ts`), which passes them on.

### C. Dictionary Sources (`src/core/dictionary-catalog.ts`)
Only contacted after a tap on a download, and without any data of the reader.

| Source | Address | Format |
| --- | --- | --- |
| Open English WordNet 2026 | `https://en-word.net/downloads/english-wordnet-2026-json.zip` | ZIP with JSON |
| JMdict, KANJIDIC2 | `https://www.edrdg.org/pub/Nihongo/JMdict_e.gz`, `https://www.edrdg.org/kanjidic/kanjidic2.xml.gz` | gzipped XML |
| FreeDict | `https://download.freedict.org/dictionaries/<pair>/<version>/freedict-<pair>-<version>.src.tar.xz` | TEI in `.tar.xz` |
| List of FreeDict | `https://freedict.org/freedict-database.json` | JSON, only on _Browse more languages_ |

- **Transport**: natively on Android. In browsers, only the list allows direct requests. Everything else goes to `/relay/dictionary/<host>/<path>` on Kanso's own server, which passes on exactly the paths in `src/core/dictionary-sources.ts`, only `GET` and `HEAD`, and without `Origin`, `Referer` and cookies.
- **Phases** of an installation: `downloading`, `unpacking`, `compiling`, `saving`. It can be cancelled in each of them.

---

## 8. Single Helper Script (`./kanso`) & CI / JUnit Spec

### `./kanso` Subcommands (POSIX Bash, compatible with `fish` shell)
- `./kanso doctor` — verifies Node 24+, pnpm, Java 21, `ANDROID_HOME`, `adb`, and connected Android device.
- `./kanso web` — starts Vite dev server on `http://127.0.0.1:5173` (`KANSO_PORT` overrides the port for `web` and `phone`).
- `./kanso phone` — checks `adb devices`, runs `adb reverse tcp:5173 tcp:5173`, syncs Capacitor live-reload config, launches app on Pixel 10 Pro, and serves Vite with hot reload.
- `./kanso apk [--install]` — runs `pnpm build`, `npx cap sync android`, `./gradlew assembleDebug`, copies APK to `dist-apk/kanso-debug.apk`, prints exact path; with `--install`, runs `adb install -r dist-apk/kanso-debug.apk`.
- `./kanso test` — runs `pnpm typecheck`, `pnpm lint`, `pnpm test:unit` (outputs `test-results/vitest-junit.xml`), and `pnpm test:e2e` (outputs `test-results/playwright-junit.xml`).

### GitHub Actions CI (`.github/workflows/ci.yml`)
- Triggers on `push` to `main` and `pull_request`.
- Permissions: `contents: read`, `checks: write`.
- All jobs run in parallel and start with: Checkout → Setup Node 24 + pnpm → `pnpm install --frozen-lockfile`.
- Job `checks`: `pnpm typecheck` → `pnpm lint` → `pnpm test:unit` (JUnit XML) → `pnpm build`.
- Job `browser`, once per Playwright project and shard: Install Playwright Chromium → `pnpm test:e2e --project=… --shard=…` (JUnit XML). `globalTimeout` in `playwright.config.ts` stays below the time limit of the job, so a hanging test still leaves a report.
- Every job publishes its report via `dorny/test-reporter@v3` (`use-actions-summary: 'false'` + check run summary so pass/fail test counts and failures appear directly on every commit in GitHub).

---

## 9. Slice-by-Slice Acceptance Criteria

- **Slice 01**: `./kanso doctor`, `./kanso test`, `pnpm build`, and `./kanso apk` all pass cleanly; SQLite migrations initialize `kanso.db` in WAL mode with foreign keys enabled on both Web (SQLite WASM) and Android (`@capgo/capacitor-fast-sql`); `.github/workflows/ci.yml` configured; `docs/` and `README.md` bootstrapped.
- **Slice 02**: Importing a synthetic EPUB adds it to SQLite with cover & metadata, opens in `foliate-js`, turns pages smoothly, shows/hides HUD on center tap, navigates via TOC, and restores exact CFI location after full page reload / app restart.
- **Slice 03**: Kindle-style continuous vertical scroll transitions seamlessly across chapter boundaries without dead stops; Japanese `vertical-rl` EPUB auto-detects vertical flow and flips tap/swipe zones; `<ruby>` renders cleanly above (horizontal) and beside (vertical) kanji with working Hide/Dim Native Furigana toggle.
- **Slice 04**: All 4 built-in themes (including `#000000` OLED Black) and Custom Theme editor apply live without losing CFI position; typography sliders and Custom Local Font Loader apply immediately; presets save independently per `(format, writing_mode)`.
- **Slice 05**: EPUB images show zero overlaid UI; tap/pinch opens zero-chrome Lightbox with smooth 1x–8x zoom and dismiss; single tap reveals Close + Lossless Export; exported file is byte-for-byte identical (`SHA-256` match) to the raw image inside the EPUB archive; APK compiles cleanly.
- **Slice 06**: Synthetic CBZ, misnamed ZIP-as-CBR, RAR4/RAR5 (or mocked libarchive worker fixtures), and 7z archives are identified strictly by magic bytes; non-image junk is filtered; pages sort naturally (`2` before `10`); `ComicInfo.xml` metadata extracts cleanly.
- **Slice 07**: Comic viewer supports RTL, LTR, Vertical Paginated, and Webtoon Continuous modes; preloader strictly bounds live Blob URLs to 4 pages and revokes evicted URLs; wide spread images handle fit-height panning; Lightbox + lossless export works identically on comic pages.
- **Slice 08**: Bookmarks save with optional labels and jump accurately; multi-color SVG highlights + notes persist and export clean Markdown; jumping via TOC/Bookmark/Search displays functional `← Return` breadcrumb pill.
- **Slice 09**: Background FTS5 trigram indexer indexes English & Japanese EPUB chapters without freezing UI; normal search finds exact matches; First-Mention query across a 3-volume synthetic series strictly blocks matches from Volume 3 or later chapters of Volume 2 (spoiler guard verified by unit + integration tests) and supports pinning to Series Glossary.
- **Slice 10**: 3-tier series grouper accurately merges books from EPUB3 metadata, `ComicInfo.xml`, and filename patterns with manual merge/reorder UI; custom shelves filter/sort correctly; Android Device Explorer lists folders & opens books via `KansoNativePlugin` with web fallback; `"Open With"` intents configured; APK compiles cleanly.
- **Slice 11**: Zero synthetic furigana rendered by default; selecting a kanji word or tapping in Kanji Hint Tap mode returns contextual Hiragana reading from `kuromoji.worker.ts` and clears immediately on dismiss or page turn.
- **Slice 12**: Offline SQLite dictionary returns de-conjugated JMdict & KANJIDIC2 results in `< 20ms`; Save Word logs sentence context and exports valid Anki `.tsv`; Android `ACTION_PROCESS_TEXT` triggers cleanly with Tier-2 DeepL/LibreTranslate bottom-sheet fallback; APK compiles cleanly.
- **Slice 13**: Jellyfin client authenticates (mocked in tests), lists Book libraries/covers, downloads raw EPUB/CBZ into local library, marks Played status, and handles optional `jellyfin-plugin-bookreader` endpoints with graceful fallback.
- **Slice 14**: Volume keys, left-edge brightness gesture, dark-mode image dimming (disabled in Lightbox), customizable tap zones, reading session stats, and full JSON Backup/Restore round-trip cleanly; all unit + E2E tests green; final `./kanso apk` succeeds.
