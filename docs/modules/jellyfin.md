# Jellyfin

Books from the reader's own Jellyfin server: browse, download, read offline, and tell the server what was read. Kanso talks to the
REST API directly. It never shows the web page of Jellyfin.

```text
JellyfinPage -> jellyfin-store -> jellyfin-service -> JellyfinSession -> HttpAdapter
reader-store, comic-store, launch.ts, library-store -> jellyfin-service (sync only)
```

| File                              | Responsibility                                                              |
| --------------------------------- | --------------------------------------------------------------------------- |
| `core/server-url.ts`              | Addresses as people type them. Shared with LibreTranslate                   |
| `core/jellyfin.ts`                | Header, addresses, schemas, `resolveProgress()`, `JellyfinError`            |
| `services/jellyfin-client.ts`     | `JellyfinSession`: the only code that sees a token                          |
| `services/jellyfin-service.ts`    | Entry point: servers, libraries, downloads. Exports the parts below as well |
| `services/jellyfin-covers.ts`     | Covers, with at most 300 per server on the device                           |
| `services/jellyfin-sync.ts`       | Finished books and positions, in both directions                            |
| `store/jellyfin-store.ts`         | What the page shows, running downloads, all messages about problems         |
| `tests/fixtures/fake-jellyfin.ts` | A server for unit and browser tests, with and without the plugin            |

## Secrets

- The password goes into the body of one request and is not stored. The token is in `jellyfin_servers.access_token`.
- The token is only ever sent in the header `Authorization`, never in an address. That is why covers are downloaded and shown as
  object URLs instead of `<img src="https://server/…">`.
- `JellyfinError` holds a reason and nothing else. Foreign messages go through `redactSecrets()` before they reach a log.
- **Requests with a token never follow a redirect**, or the header could end up at another host. The reader is told that the server
  has moved.
- `listServers()` returns a `JellyfinAccount`, which has no token. Stores and components never get one.
- Two tests run every flow with a server that fails in every way, and look for both secrets in everything that was written or shown.

## Servers

The ID of a row is `<ServerId>-<UserId>`, both from Jellyfin. So signing in again renews the token of the same row, and after a
disconnect and a new login all books know their server again. `device_id` stays the same when a login is renewed, because Jellyfin
allows one session per device.

`disconnectServer()` deletes the row, the covers and the notes of the sync, then asks the server to end the session. Books stay, with
their `jellyfin_*` columns.

## Downloads

```text
downloadBook() -> incoming/jellyfin-book -> importBookFiles({ appFile }) -> UPDATE books SET jellyfin_… -> delete what is left
```

- One at a time, so there is one name for the unfinished file. After a crash, the next download overwrites it.
- `appFile` means that the import may move the file. Large comics are not copied.
- The import looks at the content. A `.cbr` that is a ZIP becomes a `cbz`, as everywhere else.
- A book that is in the library already is only linked (`isNew: false`).
- **Series**: the file decides. `SeriesName` of Jellyfin only counts together with a number, because without a series, Jellyfin
  puts the name of the folder there. It is also ignored if it is the name of the library or of the author.
- PDF and everything else that Kanso cannot open is listed, but without a button.

## Sync

Reading never waits for the network. Everything that starts by itself fails silently and is tried again at the next occasion:
when a book is finished or closed, at the start of the app, and when it comes back to the screen. Only "Sync now" tells about problems.

`app_settings` has one row per server, `jellyfinSync:<id>`, with a note per book:

| Field      | Meaning                                                          |
| ---------- | ---------------------------------------------------------------- |
| `played`   | What the server last said or heard. `null` if that never came up |
| `wanted`   | A change that the server has not heard of yet                    |
| `position` | `positionKey()` of what both sides had after the last exchange   |

**Finished books** (always on):

- Finishing a book marks it as played. Paging back never takes that back, only "Mark as unread" does.
- "Played" from the server finishes a book here only if it was never opened on this device.

**Exact positions** (with the plugin [codevardhan/jellyfin-plugin-bookreader](https://github.com/codevardhan/jellyfin-plugin-bookreader),
if the reader turns it on):

- The plugin stamps when it _received_ a position, not when that page was read. So times alone would let old progress win.
  `resolveProgress()` first asks which side has changed since the last exchange, and compares times only if both have.
- `PUT` sends back `lastReadAt` of the `GET` before it. A 409 has the newer progress and is resolved once more. After that, the
  next sync takes care of it.
- **404 has two meanings**: with `{ "error": … }` nobody has read the book yet, without it there is no plugin. Kanso notes that and
  only asks again after "Sync now", "Test connection" or when the switch is turned on.
- A received position is stored with chapter 0, because nobody knows the chapter before the book is open. A first-mention search can
  then find too little, but never too much.
- When a book is opened, it shows its own position at once. If the server knows a newer one before the first page turn, the reader
  jumps there and gets a way back (`catchUp()` in both reader stores).
- A CFI from another file of the same book may not fit. `FoliateWrapper` then uses the percentage. That is where a page _ends_, so
  it goes to just before it.
- The plugin has no bookmarks that Kanso could understand, so those stay on the device.

## Good to know

- `Views` has all kinds of libraries. Only those with `CollectionType: "books"` are shown.
- Values of the `Authorization` header are percent-encoded, which Jellyfin decodes. Quotes in a device name would break it otherwise.
- One broken item in an answer is skipped. The others still show up.
- On Android, the first request to a private address asks for the local network ([android-native.md](android-native.md)).
- Browsers need CORS, which Jellyfin allows by default. A page on `https` cannot reach a server on `http`.
- Automated tests never talk to a real server or to the real plugin.
