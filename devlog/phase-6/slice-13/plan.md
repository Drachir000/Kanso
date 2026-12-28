# Slice 13: Jellyfin client and sync

## Context

Jellyfin's own reader is the first pain point in `VISION.md` §1: clunky, and manga pages stay blank. Kanso should connect to the server directly, show its Book libraries with covers, download the original files, and read them offline in its own readers. What was read goes back to the server.

Much of this is prepared: the table `jellyfin_servers`, the `books.jellyfin_*` columns, plain HTTP and the local network permission (decision 059), and cancellable downloads in Kotlin. Missing are request headers, binary answers, the client itself, sync, and the UI.

Result: sign in once, browse, tap **Download**, tap **Open**. Finished books are marked as played. With the optional plugin, the exact position follows, too.

## What differs from SPEC.md and the prompt

I checked the sources of Jellyfin 10.11 and 12.4 and of the plugin. `SPEC.md` gets corrected first.

| Topic | Written so far | In reality, and what I will do |
| --- | --- | --- |
| Plugin address | `GET`/`POST /books/{id}/progress` | `codevardhan/jellyfin-plugin-bookreader` (your choice) has `GET`/**`PUT`** `/api/BookReader/books/{id}/progress`. `HttpAdapter` therefore also gets `put()`. |
| Plugin 404 | Plugin not installed | Also means "nothing saved yet", but then with the JSON `{ "error": "…" }`. Only a 404 **without** it counts as "not installed". |
| Plugin timestamps | Compare with `updated_at` | The server stamps the time of the upload, not of the reading. Comparing times alone would let old progress win, so Kanso also remembers what was last exchanged. |
| Bookmarks | Sync if supported | There is no bookmark endpoint, only an opaque blob per book. Not in this slice. |
| `SeriesName` | Clean fallback | If the file name says nothing, Jellyfin fills in the **name of the folder**, such as "Books". Only used together with `IndexNumber`, and never if it equals the library or the author. |
| `downloadToAppFile` | New name in the prompt | The method exists as `download()` and keeps its name. |
| `http-adapter.test.ts` | Named in the prompt | The file exists as `tests/unit/http.test.ts` and gets extended. |

The locked tables stay as they are.

## 1. Requests (Layer 2)

`src/adapters/http/{types,web-http,android-http}.ts`

- `get`, `post`, `put`, `delete` take `{ url, headers?, body?, followRedirects? }` and resolve to `{ status, body }`. `getBytes(request)` and `download(request, appFile, onProgress, signal?)` reject unless the answer is 2xx.
- New reasons in `HttpProblem`: `unauthorized` (401), `forbidden` (403), `moved` (3xx). `HttpError` still carries nothing but the reason.
- **Requests with a token never follow redirects.** Otherwise Android would send the `Authorization` header on to another host. The UI then says that the server has another address.
- Android: every method goes through the existing `requireAccess()`. `getBytes` uses `responseType: 'blob'` and `base64ToBytes` from `src/adapters/base64.ts`.
- `Downloads.kt`, `KansoNativePlugin.kt`: optional `headers`, no redirects if there are any, and the codes `UNAUTHORIZED`, `FORBIDDEN` and `MOVED`. Messages contain neither address nor headers.
- `FileSystemAdapter.moveAppFile(from, to)`: a 400 MB comic is moved instead of copied. Android uses `Filesystem.rename`, so no Kotlin is needed. Browsers read and write.
- Adapted callers: `dictionary-service.ts`, `translation-service.ts`, `pack-store.ts`, `tests/helpers/test-adapters.ts`.

## 2. Protocol (Layer 1)

- `src/core/server-url.ts` (new): `normalizeServerUrl()` and `isUnencrypted()`, taken from `src/core/translation.ts`, which then uses them as well. Adds a missing `http://`, removes trailing slashes and a copied `/web/…`, keeps base paths. Rejects other schemes and embedded passwords.
- `src/core/jellyfin.ts` (new):
  - `buildJellyfinAuthHeader()`. Values are percent-encoded, because Jellyfin decodes them. That makes quotes, commas and umlauts safe.
  - A builder for every address. None of them accepts a token.
  - Zod schemas for sign-in, views, items and plugin progress. One broken item is skipped and does not hide the others.
  - `filenameOf(item)` from a Windows or Unix `Path`, otherwise from `Name` and `Container`.
  - `resolveProgress({ local, remote, lastExchanged })` → `push`, `pull` or `none`.
  - `JellyfinError` with only a reason, and `redactSecrets(text, secrets)` for what gets logged.

## 3. Services (Layer 3)

Four files, because one would get too large. `jellyfin-service.ts` stays the entry point.

**`jellyfin-client.ts`**: the only place that reads tokens. Builds the header, sends, checks the status, and parses.

**`jellyfin-service.ts`**: accounts, browsing, downloads.
- `connectServer` saves the token and a new `device_id`, never the password. The row's `id` is made from Jellyfin's own server and user IDs. So signing in again renews the token instead of adding a second entry, and books are linked again after a reconnect.
- `disconnectServer` deletes the row, covers and sync notes. Books and their links stay. It also asks Jellyfin to end the session (`POST /Sessions/Logout`), without waiting for it.
- `listLibraryItems` adds `localBookId`, using `idx_books_jellyfin`.
- `downloadBook`:
  1. Stream to one fixed temporary file in `incoming/`. Downloads run one after another.
  2. Import through `importBookFiles()`. `BookFile` gets `appFile` (move it) and `seriesFallback`.
  3. One `UPDATE books SET jellyfin_server_id = ?, jellyfin_item_id = ? WHERE id = ?`, also for `duplicate` and `reconnected`.
  4. Delete the temporary file in `finally`.

**`jellyfin-covers.ts`**: `jellyfin-covers/<serverId>/<itemId>.jpg`, at most 300 per server, the longest unused go first. The index with Jellyfin's image tag is in `app_settings`, so a new cover replaces an old one. At most four requests at once. The component that asked for a Blob URL revokes it, like `BookCover`.

**`jellyfin-sync.ts`**: notes per server in `app_settings` (`jellyfinSync:<serverId>`), with three facts per book: last known played state, a change still to be sent, and the last exchanged position.

| | Standard | With plugin |
| --- | --- | --- |
| Sends | Played when a book is finished. Unplayed **only** after "Mark as unread", never by paging back. | The same, plus percent, CFI, or page number |
| Receives | Played. Turns a book into finished only if it was never opened here. | The position, if it changed there and not here. If both changed, the newer one wins. |
| When | Finishing, closing, app start, app shown again, **Sync Now** | The same, plus opening a book |

- Offline: the change stays noted, reading goes on, no message. The next sync sends it.
- `PUT` sends back the `lastReadAt` from the `GET` before it. A 409 is resolved once more, then left for the next sync.
- Plugin not found: standard sync, and a note in the server settings. Kanso only asks again on Sync Now, Test Connection, or when the switch is turned on.
- A received position is saved with chapter 0 and offset 0 until the book is opened. The spoiler guard can then show too little, but never too much.
- Opening never waits for the network. If a newer position arrives before the first page turn, the reader jumps there, with a toast. A CFI that does not fit the book falls back to the percentage.

**`progress-service.ts`**: `setReadStatus(bookId, status)`, and an `onFinished` callback in `ProgressSaver`. It knows nothing about Jellyfin. `reader-store.ts` and `comic-store.ts` connect both, and start the sync after `saver.close()`.

## 4. Interface (Layer 4)

- `ui-store.ts`, `BottomNav.tsx`, `App.tsx`: section **Jellyfin** at `#/jellyfin`. Back leads to the library.
- `src/store/jellyfin-store.ts`: servers, items, downloads. Downloads go on if the reader leaves the page.
- `src/pages/JellyfinPage.tsx` and `src/components/jellyfin/`:
  - **Sign in**: address, username, password, optional name. A calm note if the address is unencrypted.
  - **Browser**: server switcher, tabs for several libraries, search on the server, sorting by title or date added, 60 items at a time with **Show more**.
  - **Card**: cover, title, series and volume, format, played checkmark. One button: **Download**, then progress with **Cancel**, then **Open**. Formats that Kanso cannot open, such as PDF, say so instead.
  - **Server settings**: Test Connection, Sync Now with the time of the last sync, Bookreader Plugin Sync, Disconnect with confirmation.
  - **Problems**: unreachable with **Retry** and a reminder that downloaded books are in the library. Session expired leads to signing in again. Missing download permission has its own text.
- `BookActionsDialog.tsx`: **Mark as read** / **Mark as unread** for all books. The position stays.

Reused: `Tabs`, `SearchField`, `Switch`, `ConfirmDialog`, `styles.ts`, the fields of `TranslationSettings.tsx`, the progress bar of `PackInstall`, the grid of `BookGrid.tsx`, `TypographicCover`, `describeImport()`.

## 5. Tests

- `tests/unit/jellyfin.test.ts`: addresses, exact header including special characters, every URL, valid and broken answers, both kinds of 404, all cases of `resolveProgress`.
- `tests/unit/jellyfin-service.test.ts` (real SQLite, mocked HTTP): sign-in without a stored password, download marks, EPUB, CBZ, and a `.cbr` with ZIP content, duplicates, cancelling and HTTP errors without leftovers, series fallback without a series "Books", cover limit, disconnecting.
- `tests/unit/jellyfin-sync.test.ts`: finished, unread, offline and sent later, plugin in both directions, 409, missing plugin.
- **Secrets**: a test runs all of these flows, failures included, and looks for token and password in URLs, errors, console output and toasts.
- `tests/unit/http.test.ts`: headers in every method, no redirects with a token, local network question for local hosts only, `loggingBehavior: 'none'`.
- `tests/e2e/jellyfin.spec.ts`, also added to `built-bundle` in `playwright.config.ts`: the complete flow from the prompt against a mocked server, with synthetic books and PNG covers.

## 6. Order of work

1. `devlog/phase-6/slice-13/prompt.md` and `plan.md`.
2. `SPEC.md` §4, §5, §7A.
3. Adapters and Kotlin, then core, services, sync, UI. Tests go along with each part.
4. Docs: new `docs/modules/jellyfin.md`; `android-native.md`, `ARCHITECTURE.md`, `README.md`, and `CODEBASE_MAP.md` (297 of 300 lines, so I have to shorten it elsewhere). `DECISIONS.md` from 063 on, closing the Jellyfin open point. New open point for Slice 14: a backup must not contain tokens.
5. Verification, `done.md`, one signed commit without trailers, push, CI.

## 7. Verification

- `./kanso test`, `pnpm build`, `./kanso apk`.
- Release build with R8 (`./gradlew :app:assembleRelease`), then `dexdump`: all plugin methods and callbacks are still there.
- `gh run watch` until every job is green.
- **Not covered by automated tests:** a real Jellyfin server, the real plugin, and the permission dialog on the phone. `done.md` gets a short walkthrough for the Pixel: sign in to a local server, download a large comic, cancel once, finish a book in airplane mode, go online, Sync Now.
