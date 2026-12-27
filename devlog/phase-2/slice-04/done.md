# Slice 04: Full visual customization and per-format presets — done

## What was built

**For readers**

- One settings sheet in the reader ("Reading settings", the letters at the top right) with four tabs. A bottom sheet
  on phones, a drawer on the right of wide windows. The page stays visible and changes at once.
  - **Theme**: Paper Light, Warm Sepia, Dark Gray, OLED Black (`#000000`), and Custom with colours for background,
    text, links and highlights (colour picker and hex code). Also on the Settings page. The whole app follows.
  - **Typography**: font, size, weight, line height, letter and paragraph spacing. "Publisher" leaves it to the book.
  - **Layout**: top, bottom and side margins, alignment, hyphenation, "Reset Profile Defaults".
  - **Reading Mode**: flow, writing mode and furigana, moved here from the former options panel.
- Typography and layout are saved separately for horizontal books and vertical Japanese ones.
- Fonts: Literata, Source Serif 4 and Atkinson Hyperlegible Next are bundled, Mincho and Gothic come from the system,
  and `.ttf`, `.otf` and `.woff2` files can be imported and deleted.
- Icons in Android's system bars stay readable on light and dark themes.

**Inside**

- No change of any look can touch the saved position: only navigation is saved, and every reflow returns to the CFI of
  the last navigation. Fast slider changes are combined.
- Settings from sliders are saved 300 ms after the last change, or when the app is hidden.
- No change to the SQLite DDL and no new Kotlin code.

## Files

- **Core**: new `color.ts`, `themes.ts`, `typography.ts`, `fonts.ts`, `font-file.ts`, `reader-css.ts`,
  `publisher-css.ts`; changed `types.ts`
- **Adapters**: `setSystemBarsTheme()` in `native/{types,android-native,web-native}.ts`
- **Engine**: `foliate-wrapper.ts`, `style-injector.ts`, `seamless-scroll.ts`, `chapter-loading.ts`, `foliate-js.d.ts`
- **Services**: new `font-service.ts`, `file-hash.ts`; changed `settings-service.ts`, `system-service.ts`,
  `library-service.ts`
- **Stores**: `settings-store.ts`, `reader-store.ts`, `ui-store.ts`
- **UI**: new `SettingsSheet.tsx`, `settings/{TypographyTab,LayoutTab,ReadingModeTab,PresetFields}.tsx`,
  `common/{Tabs,SliderField,Switch,ColorField,ThemePicker}.tsx`, `common/theme-variables.ts`; changed `App.tsx`,
  `ReaderPage.tsx`, `SettingsPage.tsx`, `ReaderHud.tsx`, `EpubViewport.tsx`, `Modal.tsx`, `reader-themes.css`;
  removed `ReadingOptionsPanel.tsx`
- **Other**: `public/licenses/fonts.txt`, three `@fontsource-variable/*` packages, `playwright.config.ts`
- **Docs**: `CODEBASE_MAP.md`, `modules/epub-engine.md`, `DECISIONS.md` (015 to 018), `README.md`, `ARCHITECTURE.md`,
  `SPEC.md` (§1 fonts, §3 keys of `app_settings`, §4 adapter method)

## Verification

- `./kanso test`: types and lint clean, 357 unit tests and 118 browser tests passed, none skipped
- `pnpm build`: ok
- `./kanso apk`: ok, `dist-apk/kanso-debug.apk` (14 MB)
- Not tested on a phone: icons in the system bars, Android's colour and file pickers, the Mincho and Gothic fonts

## Run and check

```sh
./kanso web              # http://127.0.0.1:5173 (port taken: env KANSO_PORT=5180 ./kanso web)
./kanso apk --install    # on the connected phone
./kanso test
```

1. Open a book, turn a few pages, tap the middle, then the letters at the top right.
2. **Theme**: try all of them, then Custom and change the background. The text stays where it is.
3. **Typography**: drag Font Size to both ends and back to 16 px. You are on the same page again. Import a font.
4. **Layout**: change the margins, then "Reset Profile Defaults".
5. Open a vertical Japanese book. It has its own size and margins. On the phone, compare the clock and icons at the top
   in Paper Light and OLED Black.

## Known limits

- Text sizes set with the CSS shorthand `font: 16px …` do not follow the size slider.
- Weights between regular and bold need a font that has them, such as the bundled ones.
- The highlight colour is used for selected text and `<mark>` until highlights exist.
