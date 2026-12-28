# Slice 14: Native Android polish, reading stats, JSON backup and restore

## Context

This is the last slice of the roadmap. Kanso still lacks the ergonomic features of VISION Pillar 7 (volume keys, brightness gesture, image dimming, tap zones, stats, footer clock) and the JSON backup of Pillar 6. `getBrightness` exists in Kotlin, while `setBrightness` and the volume keys are only stubs. `reading_sessions` exists in the schema, but nothing writes to it. Afterwards the app should be ready for release: no unimplemented plugin method, complete docs, green tests, and a checked R8 build.

**No schema change, no new dependency.**

## Choices to check before you approve

| # | Choice | Why |
|---|---|---|
| 1 | **Volume keys are off by default.** Dimming (0.85) and the brightness gesture are on, the footer clock is off. | VISION calls volume keys an "optional toggle", and they take over the volume of music that is playing. |
| 2 | **`seriesAliases` and `standaloneBooks` are stored with the series and books** in the backup, not under `settings`. | They hold device-specific ids and are library data. This way they are restored without the settings checkbox. |
| 3 | **The setting `translation` is left out completely**, not only its keys. Imported fonts, `dictPacks`, watched folders, Jellyfin ids and file paths are left out, too. | A list of what is allowed cannot leak a secret that is added later. |
| 4 | **File name** `kanso-backup-YYYY-MM-DD.json`. If Android already has that file, or refuses the name, the time is added. | Otherwise a second backup on the same day would replace the first (decision 037). |
| 5 | **Mouse drags** change the brightness of an ebook only if they start in the empty margin. Touch works in the whole strip, and in comics the mouse does, too. | A downward mouse drag over text has to keep selecting text. |
| 6 | **At least one tap zone always opens the controls.** If none does, the middle takes over, and the editor says so. | Nobody can lock themselves out of the menu. |
| 7 | **New `LICENSE` file**: MIT, "Copyright (c) 2026 Drachir000". The version stays `0.1.0`. | `package.json` says MIT, but the file is missing. Tell me if you want another name or `1.0.0`. |

## 1. Core (`src/core/`, pure)

**`tap-zones.ts`** (extend; existing functions and their assertions stay)
- `TapRegion` = left, center, right, top, bottom. `RegionAction` = `next | prev | hud | none`.
- `TapZoneSettings` = `{ preset, custom }` with a Zod schema.
- Geometry: 30 % bands. A side column covers the full height if it turns pages; otherwise top and bottom span the full width. This reproduces today's behaviour exactly, including the corners.
- Presets:
  - *Classic*: as today, including top/bottom for vertical comic pages and only the middle for webtoons
  - *One-Handed Right*: right and bottom = next, left and top = previous
  - *One-Handed Left*: left and bottom = next, right and top = previous
  - *Top/Bottom*
  - *Custom*
- Left and right are swapped through the existing `stepTowards()` (`reading-mode.ts`). Center, top and bottom never are.

**New files**
- `brightness-gesture.ts`
  - The strip starts 32 px plus `safe-area-inset-left` from the edge, so Android's Back gesture never meets it. It ends at 15 % of the width, but at least at 64 px and at most at 96 px.
  - Dead zone of 8 px, then `|dy| > 1.5 * |dx|`, or the drag is given up for good.
  - The result is clamped to 0.02..1.0.
- `image-dimming.ts`: settings schema `{ dimImagesInDarkMode, strength 0.70..0.95 }`, `shouldDimImages(theme, setting)` based on `ResolvedTheme.isDark`.
- `reading-stats.ts`: `sessionEnd()`, `summarizeSessions()`, `formatDuration()` ("1h 24m", "18m").
- `backup-schema.ts`: strict `KansoBackupV1Schema` and the pure merge rules of section 4.

**`types.ts` and `settings-service.ts`**: new keys `tapZones`, `imageDimming`, `brightnessGesture`, `volumeKeys` (`{ enabled, inverted }`), `showFooterClock`.

## 2. Android and adapters

**`KansoNativePlugin.kt`**
- `setVolumeKeyInterception({ enabled })` sets a `@Volatile` flag.
- `onVolumeKey(event)`: returns `true` for DOWN and UP. It reports `volumeKeyPressed` on DOWN, and at most every 300 ms while the key is held. An UP whose DOWN was consumed is consumed even if interception ended in between. Without a listener (after a reload), nothing is intercepted.
- `setBrightness({ value })`: on the UI thread, `0.01f..1f`, or `BRIGHTNESS_OVERRIDE_NONE` for values below 0.
- `getBrightness()`: the override, or else the system brightness as 0..1, or else -1. So the first drag starts close to what is on the screen. The system value is only approximate with adaptive brightness.

**`MainActivity.java`**: `dispatchKeyEvent()` asks the plugin first, then `super`.

**`proguard-rules.pro`**: explicit rules for `MainActivity.dispatchKeyEvent` and `KansoWebView`.

**`src/adapters/`**
- `kanso-native.ts`, `android-native.ts`: the types and real implementations. Interception ends only when the last listener is gone, so changing books cannot switch it off for the new one.
- `web-native.ts`: brightness sets the CSS variable `--screen-dim`; -1 removes it. Volume keys stay a no-op.
- `filesystem/`: `pickBackupFile()`, like `pickFontFile()`. `exportTextFile` gets an optional second name for choice 4.

## 3. Reader

**Brightness gesture**
- No overlay element, because it would swallow taps, links and text selection. New `src/engines/edge-drag.ts` uses `listenToTouches()` from `engines/pinch.ts`, plus the mouse. It is attached to every chapter document in `FoliateWrapper.listenForGestures()` before the swipe detection, and to the frame of `ComicViewport`.
- It takes over the touch only once the drag is clearly vertical, so horizontal swipes and Back stay untouched. In the strip, a vertical drag then changes the brightness instead of scrolling. Long presses and existing selections are left alone.
- `BrightnessGesture.tsx` shows the pill (sun and %) and the web's dimming layer with `pointer-events: none`. Both are inside `ReaderPage`, so the lightbox is never covered.
- New `brightness-store.ts`: keeps the value while the reader is open, also when changing volumes. Restores the system brightness on leaving and on `onAppHidden`, and applies the value again on `onAppShown`.

**Volume keys**: hook `useVolumeKeys` in `use-reader-page.ts`, calling the existing `stepForward/stepBack` and comic `step()`, so every mode and direction works. Active only while a book is open, no dialog or lightbox is open, no text field has the focus, and the app is visible.

**Image dimming**
- Ebooks: an `img, svg image` rule in `buildPaintCss()` (`reader-css.ts`), which cannot move text.
- Books with fixed pages get no style sheet, so the filter goes on their view element.
- Comics: on each `<img>` in `ComicViewport`.
- `ImageLightbox` is not touched.

**Tap zones**: `reader-store.onTap` and `watchGestures` pass both coordinates and the settings to the core function.

**Footer clock**: next to the percentage in `EbookReader`, and next to the page number in the comic `PageCounter`. Updates on the minute.

## 4. Stats and backup services

**`stats-service.ts`**
- `ReadingSessionTracker` is created in `openBook()` and `openComic()` next to `ProgressSaver`.
- Starts when the book is shown. Ends on close, on another book, on `onAppHidden`, or when idle. A page counts for at most 5 minutes without any interaction; the next interaction starts a new session. Sessions under 5 s are dropped.
- Page turns, scrolling, taps, keys, selections and panels count as interaction. A look into another volume is not recorded until "Stay here" (decision 041).
- One `INSERT` per session, sent at once, for the same reason as in `saveProgress()`.
- `getBookReadingTimeMs()`, `getReadingStatsSummary()`.

**`backup-service.ts`**: `createBackupJson()`, `exportBackup()`, `inspectBackupJson()`, `restoreBackupJson()`.

Restore validates everything first, then runs in one transaction with single statements. It reads what is there, computes the missing rows, and inserts them in batches like `index-service.ts`.

| Data | Rule |
|---|---|
| Books | Matched by `file_hash` only. Never created. Unmatched ones are counted and named in the preview. |
| Progress | The later `updated_at` wins, together with `read_status`. `last_opened_at` keeps the later value. |
| Series | Matched by id, then by name and kind through `findOrCreateSeries()`. Only series with a book on this device, or that already exist here. A series that the reader arranged beats one that was only detected, never the other way round. |
| Shelves | By name, regardless of case. |
| Bookmarks | By id, or same book and place. |
| Highlights | By id, or same book and range. The later `updated_at` wins for colour and note. |
| Glossary | By id, or same series, term and definition. |
| Saved words | By id, or same word, reading, meaning, sentence and book. |
| Sessions | By id, or same book and start. |
| Settings | Only if chosen. Comic reading modes travel by `file_hash`. |

Something deleted after the backup comes back with it. The dialog says so.

## 5. UI

- `settings/ReadingControls.tsx`: volume keys (Android only) with "Invert", brightness gesture, footer clock, and `TapZoneEditor` (a picture of the five zones, preset buttons, one picker per zone, and the note about mirroring). Used on `SettingsPage` and in a new tab "Controls" of both reader sheets.
- `settings/ImageDimmingSettings.tsx`: switch and slider, below `ThemePicker` in all three places.
- `settings/ReadingStats.tsx`: section on `SettingsPage` with total time, finished books, and time and % per book. `BookActionsDialog` shows the time of one book.
- `settings/BackupSettings.tsx`, `RestoreDialog.tsx`, `store/backup-store.ts`: export, file picker, preview, checkbox "Also restore themes & reader settings", summary. Pending settings are flushed before; afterwards `settings-store` and `library-store` load again. New panel kind `restore-backup` in `DIALOGS` (`ui-store.ts`).
- Reused controls: `Switch`, `SliderField`, `Select`, `ChoiceGroup`, `Dialog`, `Tabs`.
- **Edge-to-edge audit** of all pages named in the prompt, with emulated insets for the cutout and the gesture bar in portrait and landscape. What is clipped gets fixed with the existing `*-safe-*` utilities.

## 6. Tests

**Unit** (new unless noted)
- `tap-zones` (extended), `brightness-gesture`, `image-dimming`, `reading-stats`, `stats-service`, `backup-schema`, `backup-service`, `native-hooks` (extended), and `settings` for the new keys
- `web-native`: the existing call `setScreenBrightness()` gets its argument; the assertion stays
- Backup: round trip into a new database with other book ids, second import without duplicates, older and newer progress, no secret strings in the file, and corrupt or newer files that change nothing

**Browser**: `polish-and-backup.spec.ts`, added to the `built-bundle` list in `playwright.config.ts`
- Dimming in an ebook and a comic, `filter: none` in the lightbox and in Paper Light
- Custom tap zones, also in a `vertical-rl` book
- Brightness by touch and by mouse, reset on leaving; a horizontal swipe from the strip still turns the page
- Clock and stats
- Full backup round trip with a second import
- Safe areas
- No console messages and no outside requests

## 7. Order of work

1. `devlog/phase-6/slice-14/prompt.md` (verbatim from the session transcript) and `plan.md`
2. Core with unit tests, then settings
3. Kotlin, Java, adapters
4. Reader features, then stats, then backup, then the settings UI
5. Browser tests and the edge-to-edge audit
6. Docs:
   - `SPEC.md` §3 to §5 and the `ARCHITECTURE.md` tree
   - `CODEBASE_MAP.md` (299 of 300 lines now, so other entries get shorter)
   - `android-native.md`, `epub-engine.md`, `comic-engine.md`, new `docs/modules/backup-and-stats.md`
   - Decisions from 068 on; the open point about secrets in backups is resolved
   - `README.md` with user guide and licences, `LICENSE`
7. Verification, `done.md`, one signed commit without trailers, push, CI

## 8. Verification

```sh
./kanso doctor
./kanso test
pnpm build
./kanso apk
cd android && ./gradlew :app:assembleRelease
```

- `/opt/android-sdk/build-tools/37.0.0/dexdump` on the release APK has to find every `@PluginMethod`, `MainActivity.dispatchKeyEvent` and `KansoWebView`.
- CI: `gh run watch <run-id> --exit-status` until all jobs are green.
- **Only testable on the phone:** the volume slider staying hidden, the real brightness and its restoration, the Back gesture next to the strip, and the real cutout. No device was connected while I was planning. If the Pixel is connected later, I check these over ADB and remove the test data; otherwise `done.md` lists them as open, with a walkthrough.
