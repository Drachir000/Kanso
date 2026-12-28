# Android native code

`KansoNativePlugin.kt` has the plugin methods, `KansoWebView.kt` changes the WebView itself. The contract is in `SPEC.md` section 5, the TypeScript side in
`src/adapters/native/`. Everything above that layer uses `NativeHooksAdapter` and works in a browser as well.

| File                | Purpose                                                          |
| ------------------- | ---------------------------------------------------------------- |
| `kanso-native.ts`   | Types of the plugin; `orFallback()` for methods that are missing |
| `android-native.ts` | The adapter on Android                                           |
| `web-native.ts`     | The same in a browser                                            |

## Rules

- Plugin methods run on a thread of their own. File access is fine there, but anything about the window has to go
  through `activity.runOnUiThread`.
- Release builds run R8, which cannot see that Capacitor calls the methods. `proguard-rules.pro` keeps them. To check:
  `./gradlew :app:assembleRelease`, then look for the method with `dexdump`.
- `orFallback()` is only for features the reader can do without. Saving must not use it, or a failure would look like
  success.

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

In a browser, the same file is a download.

## Selected text

Android shows its own toolbar above selected text and would cover the menu of the app. `KansoWebView` replaces the WebView
of Capacitor through the app's own copy of `capacitor_bridge_layout_main.xml`. While `setSelectionToolbar(false)` is in
effect, it empties the menu of the toolbar and turns off the text classifier, which would otherwise still offer "Define".
[Decision 033](../DECISIONS.md) says why the toolbar is not simply refused.

`useOwnSelectionMenu()` turns it off while an ebook is open, and on again while a text field has the focus, because pasting
into a note needs it. After an update of Capacitor, compare the layout file with the one of `@capacitor/android`.

## Browser fallbacks

For images, `web-native.ts` downloads a `Blob` with the same bytes, and frees its URL after 10 s.

## Reading large files

`android-fs.ts` reads files through the local server of the WebView, because base64 over the bridge would need several times
the memory. That server sends no `Content-Length`, so `arrayBuffer()` would have to grow and copy its buffer again and again.
`readWithSize()` gets the size from `stat()` and fills one buffer of the right length.

## Testing on a phone

Unit tests replace the plugin, so changes in Kotlin need a real device. A debug build can be controlled from the
computer, even if the phone is locked:

```sh
adb forward tcp:9333 localabstract:webview_devtools_remote_(adb shell pidof app.kanso.reader)
```

Then open `chrome://inspect`, or connect to `http://127.0.0.1:9333/json`. Android stops apps in the background after a
few seconds. `adb shell am unfreeze --sticky app.kanso.reader` prevents that until the app is closed.
