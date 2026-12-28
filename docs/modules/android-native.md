# Android native code

`KansoNativePlugin.kt` has the plugin methods, `KansoWebView.kt` changes the WebView itself. The contract is in `SPEC.md` section 5, the TypeScript side in
`src/adapters/native/`. Everything above that layer uses `NativeHooksAdapter` and works in a browser as well.

| File                | Purpose                                                          |
| ------------------- | ---------------------------------------------------------------- |
| `kanso-native.ts`   | Types of the plugin; `orFallback()` for methods that are missing |
| `android-native.ts` | The adapter on Android                                           |
| `web-native.ts`     | The same in a browser                                            |
| `VolumeKeys.kt`     | Decides which volume key events belong to the reader             |
| `DeviceFiles.kt`    | Files of the device, by real path or `content://` address        |
| `Downloads.kt`      | Downloads into the app files                                     |

## Rules

- Plugin methods run on a thread of their own. File access is fine there, but anything about the window has to go
  through `activity.runOnUiThread`.
- Release builds run R8, which cannot see that Capacitor calls the methods. `proguard-rules.pro` keeps them. To check:
  `./gradlew :app:assembleRelease`, then look for the method with `dexdump`. Callbacks such as `onLocalNetworkDecided` count, too.
- Every method of the contract is implemented. `orFallback()` still covers an app that is newer than its native part, as with
  `./kanso phone`. It is only for features the reader can do without. Saving must not use it, or a failure would look like
  success.

## Volume keys

```text
MainActivity.dispatchKeyEvent() -> KansoNativePlugin.handleKey() -> VolumeKeys -> event volumeKeyPressed
  -> AndroidNativeHooks -> system-service.onVolumeKey() -> useVolumeKeys() -> stepForward() / stepBack()
```

- Key down **and** key up have to be consumed, or Android shows its volume slider. `VolumeKeys` also consumes the up that belongs to
  a down it took, even if the reader was left in between.
- A key that is held turns a page every 300 ms at most.
- `useVolumeKeys()` gives the keys back while a panel, a dialog or the image viewer is open, while a text field has the focus,
  and while the app is in the background. Without a listener, for example during a reload, Kotlin intercepts nothing.
- Interception ends with the _last_ listener. When one book follows another, the new reader registers before the old one leaves.
- Off by default ([decision 069](../DECISIONS.md)).

## Brightness

`setBrightness()` changes only the window of Kanso, never the setting of the phone, so it needs no permission. A value below 0 removes
the override, and adaptive brightness takes over again. `brightness-store.ts` does that when the reader is left and when the
app is hidden, and sets the value again when it comes back.

`getBrightness()` falls back to the brightness of the system, so the first drag starts near what is on the screen. Android stores that
value on a scale of its own, hence only near.

## Saving an image

```text
ImageLightbox -> media-service.exportImage() -> AndroidNativeHooks.exportImageLossless()
  1. chunked-write.ts   cache/export-<uuid>, 3 MB per message
  2. Kotlin             new entry in MediaStore with IS_PENDING = 1, stream copy, IS_PENDING = 0
  3. finally            delete the cache file
```

- Nothing decodes the image. The file in `Pictures/Kanso/` has the same SHA-256 as the one in the book.
- While `IS_PENDING` is 1, no other app sees the image. If anything fails, the entry is deleted.
- **Equal names**: Android appends `(1)`, `(2)` and so on, when the image is _published_, not when the entry is
  created. After 32 it throws an `IllegalStateException`. Then Kotlin saves again with the time in the name.
- The path in the message comes from MediaStore, because of that.
- No permission is needed from Android 10 on. Older versions reject with `UNAVAILABLE`.

## Saving a text

`exportTextFile()` writes the Markdown of a notebook to `Documents/Kanso/<title> <date> <time>.md`, with the Filesystem
plugin of Capacitor. File managers and editors such as Obsidian find it there.

- No permission is needed from Android 11 on. Older versions refuse to write there (`OS-PLUG-FILE-0007`), which becomes an
  `ExportUnavailableError` and a message for the reader. Kanso does not ask for access to the whole storage.
- The time in the name keeps earlier exports, which the reader may have edited ([decision 037](../DECISIONS.md)).

Backups take the same way. Their name only has the date, so they also bring a second one with the time. It is used if the first
is taken. Android also refuses names that belong to a file of an earlier installation, which `stat()` cannot see
([decision 074](../DECISIONS.md)).

In a browser, the same file is a download.

## Downloads

`Downloads.kt` writes straight to the disk, so a comic of 400 MB never passes the bridge. `AndroidHttp.download()` uses it.

- Every download has a thread and a connection of its own. `cancelDownload()` closes the connection, which ends it at once, even while
  the server is silent.
- The file is called `<name>.partial` until it is complete. After a failure or a cancellation it is deleted.
- `downloadProgress` goes to every listener, so each one has to compare `destination`.
- `headers` may contain a token. With `followRedirects: false`, it only goes to the address that was asked for, and a redirect rejects
  with `MOVED` ([decision 063](../DECISIONS.md)). Messages contain neither the address nor the headers.
- [Decision 061](../DECISIONS.md) says why this is not `Filesystem.downloadFile()`.

## Selected text

Android shows its own toolbar above selected text and would cover the menu of the app. `KansoWebView` replaces the WebView
of Capacitor through the app's own copy of `capacitor_bridge_layout_main.xml`. While `setSelectionToolbar(false)` is in
effect, it empties the menu of the toolbar and turns off the text classifier, which would otherwise still offer "Define".
[Decision 033](../DECISIONS.md) says why the toolbar is not simply refused.

`useOwnSelectionMenu()` turns it off while an ebook is open, and on again while a text field has the focus, because pasting
into a note needs it. After an update of Capacitor, compare the layout file with the one of `@capacitor/android`.

## Handing a text to another app

`invokeProcessText()` opens Android's chooser with all apps that can do something with a text, such as Google Translate or DeepL.
It resolves with `available: false` if there is none, and `translation-service.ts` then translates in Kanso.

- **`<queries>` in the manifest is essential.** Without it, Android hides all other apps, and the answer is always "none".
- Kanso does not learn which app was chosen, or whether the reader closed the chooser.
- To see which apps answer: `adb shell cmd package query-activities -a android.intent.action.PROCESS_TEXT -t text/plain`.

## The local network

`requestLocalNetworkAccess({ host })` shows Android's dialog the first time a request goes to a private address. Older versions,
public addresses and the phone itself need nothing. It is called by `android-http.ts` only, so nothing else has to think about it.
Servers for Jellyfin and LibreTranslate are the usual reason.
Plain HTTP is allowed for the app, but not for books ([decision 059](../DECISIONS.md)).

Capacitor logs nothing, because it would log keys ([decision 058](../DECISIONS.md)).

## Dictionary packs

They lie next to `kanso.db` in `files/`, and are opened without a key: [database.md](database.md#dictionary-packs).

## Browser fallbacks

For images, `web-native.ts` downloads a `Blob` with the same bytes, and frees its URL after 10 s.

## Files of the device

`storage_kind` says who owns a file:

| Kind       | Path                            | Comes from                                   | `deleteBook()` |
| ---------- | ------------------------------- | -------------------------------------------- | -------------- |
| `internal` | `books/<id>.<ext>`              | "Import book", "Open with" with `content://` | deletes it     |
| `external` | `/storage/emulated/0/…`         | explorer and scans with access to all files  | never          |
| `saf_uri`  | `content://…/tree/…/document/…` | explorer and scans in a picked folder        | never          |

The adapters have no method to change or delete a file of the reader, so no mistake above them can do that
([decision 044](../DECISIONS.md)).

- **Access to all files** is a page in the settings of Android, not a dialog. `requestAllFilesAccess()` answers when the app is
  on the screen again. Android 10 and older reject with `UNAVAILABLE`.
- **One picked folder** (SAF) works without that. `takePersistableUriPermission()` keeps the access until it is released, or
  until the app is uninstalled.
- Without access, Android claims that a file does not exist. `DeviceFiles.unavailable()` looks at the permission to tell
  `NO_ACCESS` from `NOT_FOUND`. In TypeScript, both become a `FileUnavailableError`.
- **Moved files**: the reader says that the file is gone. When the same content is imported from another place, by hand or by a
  scan, the book gets the new path and keeps everything else (`status: 'reconnected'`).

## "Open with"

```text
VIEW intent -> KansoNativePlugin.load() or handleOnNewIntent()   keeps the file until somebody takes it
  -> event launchIntentFile if JavaScript listens, else getInitialIntentFile()   each file exactly once
  -> store/launch.ts -> libraryStore.openFile() -> reader
```

- Access to a `content://` address ends with the activity, so that file is copied first, stream to stream in Kotlin
  ([decision 045](../DECISIONS.md)).
- `BridgeActivity` already passes intents on to plugins. `MainActivity` only drops the intent when Android restores the
  activity. Otherwise the same book would open again and again.
- Android knows no MIME type for most comics. File managers send `application/octet-stream` or nothing useful, which is why the
  manifest has three filters. The price is that Kanso is also offered for other unknown files. It then says that it cannot open them.

## Reading large files

`android-fs.ts` reads files through the local server of the WebView, because base64 over the bridge would need several times
the memory. That server sends no `Content-Length`, so `arrayBuffer()` would have to grow and copy its buffer again and again.
`readWithSize()` gets the size from `stat()` and fills one buffer of the right length.

Files of the device take the same way, at `/_capacitor_file_…` and `/_capacitor_content_/…`. Capacitor does not encode those
addresses, so `encodePath()` does. Without that, a name with `#` or `%` would not be found. If the server sends less than it
should, `readFileChunk` takes over with messages of at most 4 MB.

Measured on a Pixel 10 Pro with a comic of 400 MB: 1.7 s through the server, about 13 MB per second with messages. Adding it in
place took 5.5 s, and its first page 1.9 s more. No copy was made.

## Testing on a phone

"Open with" from the computer:

```sh
adb shell am start -a android.intent.action.VIEW -t application/epub+zip -d file:///sdcard/Download/a.epub app.kanso.reader
```

Volume keys and brightness, while a book is open:

```sh
adb shell input keyevent KEYCODE_VOLUME_DOWN
adb shell dumpsys window windows | grep -E "Window #|mScreenBrightness|sbrt="
```

Unit tests replace the plugin, so changes in Kotlin need a real device. A debug build can be controlled from the
computer, even if the phone is locked:

```sh
adb forward tcp:9333 localabstract:webview_devtools_remote_(adb shell pidof app.kanso.reader)
```

Then open `chrome://inspect`, or connect to `http://127.0.0.1:9333/json`. Android stops apps in the background after a
few seconds. `adb shell am unfreeze --sticky app.kanso.reader` prevents that until the app is closed.
