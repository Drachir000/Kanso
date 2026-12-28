# Slice 13: Jellyfin client and sync

Kanso signs in to a Jellyfin server, shows its book libraries, downloads the original files into the library, and tells the server what
was read. With an optional plugin, the exact place follows from device to device.

## What was built

**For the reader**

- New section _Jellyfin_ in the navigation: sign in, several servers, library tabs, search, sorting, covers, played marks.
- One button per book: _Download_, then progress with _Cancel_, then _Open_. PDF and other files that Kanso cannot open say so.
- Finished books are marked as played. Without a connection, that waits for the next sync and never disturbs reading.
- Server settings: _Test connection_, _Sync now_, _Bookreader plugin sync_, _Disconnect_. Downloaded books always stay.
- _Mark as read_ and _Mark as unread_ in the actions of every book.

**Core**: `src/core/jellyfin.ts`, `server-url.ts`; `createPool()` in `queue.ts`; `translation.ts` uses the shared address code.

**Adapters**: `http/` with headers, `put`, `delete`, `getBytes`, status codes and no redirects for requests with a token;
`moveAppFile()` in `filesystem/`.

**Android**: `Downloads.kt` and `KansoNativePlugin.kt` take headers for `downloadFile` and refuse redirects if asked to.

**Services**: `jellyfin-service.ts`, `jellyfin-client.ts`, `jellyfin-covers.ts`, `jellyfin-sync.ts`; `library-service.ts` (moves a
downloaded file, series as a fallback), `progress-service.ts` (`setReadStatus`, `receiveProgress`, `onFinished`).

**Engines**: `foliate-wrapper.ts` falls back to the percentage if a position does not fit the file, and has `resume()`.

**Interface**: `JellyfinPage.tsx`, `components/jellyfin/`, `jellyfin-store.ts`, shared `common/Field.tsx` and `common/Select.tsx`;
hooks in `reader-store.ts`, `comic-store.ts`, `launch.ts`, `library-store.ts`; `BottomNav.tsx`, `BookActionsDialog.tsx`, `ui-store.ts`.

**Tests**: `jellyfin`, `jellyfin-service`, `jellyfin-sync`, `jellyfin-store` and `queue` unit tests, `tests/e2e/jellyfin.spec.ts` on the
dev server and the production bundle, and a synthetic server in `tests/fixtures/fake-jellyfin.ts`.

**Docs**: new `docs/modules/jellyfin.md`; decisions 063 to 067; `SPEC.md` §4, §5, §7A; `ARCHITECTURE.md`, `CODEBASE_MAP.md`,
`README.md`, and the module docs of Android and both engines.

## What differs from the prompt

- **Plugin**: the chosen one, `codevardhan/jellyfin-plugin-bookreader`, uses `GET` and `PUT /api/BookReader/books/{id}/progress`.
- **404 of the plugin** has two meanings. With an error message, only this book has no progress yet. Without one, there is no plugin.
- **Newer position**: the plugin stamps the upload and not the reading. So Kanso also remembers what both sides last agreed on.
- **Bookmarks** are not synced, because the plugin has no endpoint for them.
- **`SeriesName`** only counts together with a volume number, because Jellyfin puts the folder name there otherwise.
- `downloadToAppFile` is the existing `download()`, and `http-adapter.test.ts` the existing `http.test.ts`.

The database schema is unchanged.

## Found and fixed on the way

- A book that was finished before it was linked to a server was never reported.
- A comic lost a jump that came before its first layout.

## Verification

- `./kanso test`: type check and ESLint clean, 2053 unit tests, 347 browser tests, nothing skipped.
- `pnpm build`: ok. `./kanso apk`: ok, `dist-apk/kanso-debug.apk` (30 MB).
- Release build with R8: `dexdump` finds all 18 plugin methods and all 4 callbacks.

**Not covered by automated tests**: a real Jellyfin server, the real plugin, Android's dialog for the local network, and a large download
on a phone. The walkthrough below covers them.

## Try it on the Pixel

```sh
./kanso apk --install
```

1. Open _Jellyfin_ and enter the address (such as `192.168.1.20:8096`), username and password. Android asks about the local network.
   Expected: the book libraries with covers.
2. Download a large comic and cancel halfway. Download it again and tap _Open_. Expected: it opens like every other comic.
3. Switch on airplane mode and read a downloaded book to its last page. Expected: no message, and no delay.
4. Go online, open _Server settings_ and tap _Sync now_. Expected: "Everything is up to date." and the played mark in Jellyfin.
5. If the server has the plugin BookReader, switch on _Bookreader plugin sync_, read on in Jellyfin's reader, and open the book in Kanso.
   Expected: it moves to that place and offers a way back.

On the computer: `./kanso web`, or `env KANSO_PORT=5180 ./kanso web` if the port is taken.
