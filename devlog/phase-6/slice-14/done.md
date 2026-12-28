# Slice 14: Native Android polish, reading stats, JSON backup and restore

The last slice of the roadmap. No schema change, no new dependency.

## What was built

**Reading comfort**
- Volume keys turn pages in ebooks and all comic modes (Android, off by default, can be inverted). The volume slider stays away. The keys
  change the volume again as soon as a dialog, the image viewer or a text field is open, the book is closed or the app is hidden.
- Brightness gesture beside the left edge, clear of Android's Back. On Android it sets the brightness of the window, on the web it darkens
  the pages. Leaving the book or the app gives the brightness back.
- Five tap zones with four presets and "Your Own", mirrored in books that run from right to left. One zone always opens the controls.
- Images are dimmed in dark themes (70 to 95 %), never in the image viewer.
- Optional clock below the page.

**Reading time**: sessions of at least 5 s, at most 5 minutes per page without a sign of life. Totals and time per book in the settings, and
the time of one book in its actions.

**Backup & Restore**: one JSON file without books, paths, servers, tokens or keys. Restoring shows a preview first, matches books by
`file_hash`, merges in one transaction, and changes nothing the second time.

**Edge to edge**: checked with emulated insets in portrait and landscape. Fixed: the main navigation was partly under a camera on the left,
and the line below the pages was partly in the area of the gesture bar.

**Release**: every method of the plugin contract is implemented. `LICENSE` (MIT) added, README with a guide for installation, backup and
licences.

## Files

- **Core**: new `brightness-gesture.ts`, `image-dimming.ts`, `reading-stats.ts`, `setting-schemas.ts`, `backup-schema.ts`, `backup-merge.ts`;
  extended `tap-zones.ts`, `types.ts`, `reader-css.ts`, `file-name.ts`, `date-format.ts`
- **Adapters**: `native/*` (volume keys, brightness, second file name), `filesystem/*` (`pickBackupFile()`)
- **Engines and services**: new `engines/edge-drag.ts`, `stats-service.ts`, `backup-service.ts`; extended `foliate-wrapper.ts`,
  `style-injector.ts`, `system-service.ts`, `settings-service.ts` and the services that list their rows for a backup
- **Stores**: new `brightness-store.ts`, `stats-store.ts`, `backup-store.ts`, `restore-message.ts`; extended `reader-store.ts`,
  `comic-store.ts`, `settings-store.ts`, `ui-store.ts`
- **UI**: new `BrightnessGesture`, `FooterClock`, `TapZoneEditor`, `ReadingControls`, `ImageDimmingSettings`, `ReadingStats`,
  `BackupSettings`, `RestoreDialog`; extended both readers, `SettingsSheet`, `SettingsPage`, `BookActionsDialog`, `BottomNav`,
  `SafeAreaFrame`, `Tabs`
- **Android**: new `VolumeKeys.kt`; extended `KansoNativePlugin.kt`, `MainActivity.java`, `proguard-rules.pro`
- **Tests**: 9 new unit test files, `tests/e2e/polish-and-backup.spec.ts` on the dev server and the production build
- **Docs**: `SPEC.md` §3 to §5, `ARCHITECTURE.md`, `CODEBASE_MAP.md`, decisions 068 to 074, `backup-and-stats.md` (new), `android-native.md`,
  `epub-engine.md`, `comic-engine.md`, `README.md`, `LICENSE`

## Found on the way

- In the new brightness code, a reload inside an open book crashed the app, because it asked before the app had started.
- An old message showed up again inside the restore dialog.
- Two settings tests failed in the first full run. The new tab was behind "Reading Mode", which the End key has to reach, and
  a second option was called "Custom". Both were changed in the app, not in the tests.

## Checks

| Check | Result |
| --- | --- |
| `./kanso doctor` | everything installed |
| `./kanso test` | types, lint and formatting clean; 2,226 unit tests in 107 files; 377 browser tests on both projects; none skipped |
| `pnpm build` | ok |
| `./kanso apk` | ok, `dist-apk/kanso-debug.apk` (30.9 MB) |
| `./gradlew :app:assembleRelease` | ok. `dexdump` finds all 20 `@PluginMethod`s, the 4 callbacks, `MainActivity.dispatchKeyEvent` and `KansoWebView` |

**On the Pixel 10 Pro (Android 17)**, with a synthetic book that was removed afterwards:
- Brightness: a drag set the window to 0.26 and back to 0.20. It was released in the background, came back with the app, and was
  released after leaving the book.
- Volume keys: each press turned a page and left the volume alone, without a slider. Outside the book, the same press changed the
  volume and showed the slider.
- Back from the outermost edge still leaves the book. Library, reader and settings sheet are clear of the camera and the gesture bar.

**Not checked on the phone**: landscape, comics, a key that is held down, and exporting or restoring a backup there. Unit and browser tests
cover them only as far as that is possible without a phone.

## How to run and verify

```sh
./kanso web              # http://127.0.0.1:5173
./kanso apk --install    # build, install and start on the phone
./kanso test             # everything
```

1. Open a book on the phone and drag up and down a little beside the left edge. Then go Home: the brightness is as before.
2. Tap the middle, open the reading settings, _Controls_, and switch on _Turn pages with the volume keys_. Close it and press volume down.
3. In the same place, choose _One-Handed Left_, and tap the left side: the next page.
4. Choose _OLED Black_ and look at a page with an image. Open the image: it is brighter there.
5. Settings → _Backup & Restore_ → _Export Backup_. Delete a bookmark, then _Import & Merge Backup_ with the same file: it is back.
   Restore it once more: "There was nothing new in this backup."
