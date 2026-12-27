# Slice 04: Full visual customization and per-format presets

## Context

Kanso can read EPUBs in every direction and flow, but its look is fixed: four themes that can only be
changed on the Settings page, the browser's default type size, and foliate's 7 % margins. Slice 04 adds a
custom theme, full typography and layout control saved separately for horizontal and vertical books,
imported fonts, and one settings sheet for everything in the reader. Changes must show live in the open
book, and must never lose or overwrite the reading position.

No SQLite DDL change. No Kotlin change (Capacitor's own `SystemBars.setStyle` is enough).

## Decisions worth a look before you approve

1. **"Publisher" is a real value, not only for fonts.** Weight, line height and paragraph spacing start as
   `null` = publisher's own and become numbers once you move the slider. Each slider has a small reset.
   Otherwise the defaults alone would flatten every book's design.
2. **Bundled fonts**: Literata, Source Serif 4, Atkinson Hyperlegible Next (all SIL OFL, variable weight, from
   the `@fontsource-variable/*` npm packages, served from the app itself). For Japanese: "Mincho" and "Gothic"
   as system font stacks, because Android already ships Noto CJK and a bundled one would add several MB.
3. **Defaults** stay close to today's look: horizontal 16 px, margins 16 / 0 / 28 (top / bottom / side).
   Vertical: 18 px so furigana stays legible, margins 24 / 16 / 20. Top is added to the camera cutout area and
   bottom to the line with the percentage, so every slider step is visible. Range 0–96 px.
4. **A vertical book keeps the vertical preset while it is scrolled** in horizontal lines (it follows
   `layout.chosen`, like its flow setting does), so it does not lose its Japanese font.
5. **Unreadable custom colours cannot lock you out**: the book uses exactly your colours, while the app's own
   text falls back to black or white if the contrast is too low.

## 1. Core models (`src/core/`, pure, Zod)

- **`color.ts`**: parse/normalize hex (`#rgb`, `#rrggbb`, with or without `#`), mix, luminance, contrast.
- **`themes.ts`**: the only source for theme colours. `THEME_IDS` + `custom`; `customThemeSchema` (each colour
  falls back to its default by itself); `resolveTheme(id, custom)` → book colours (`background`, `text`,
  `link`, `highlight`), app tokens (surface, muted, border… derived for custom), `isDark`, `furiganaDim`,
  `replacesBookColors` (dark and custom). `highlight` is used for selected text and `<mark>` for now.
- **`typography.ts`**: `PRESET_PROFILES = ['epub:horizontal', 'epub:vertical-rl', 'comic']` (`comic` is reserved
  as a type only), `profileFor(format, layout)`, slider ranges, default per profile, `presetSchema(profile)`
  that clamps numbers and repairs single broken fields.
- **`font-file.ts`**: `CustomFont` schema (`id, displayName, filePath, format, addedAt`, plus `isVariable`),
  `inspectFont(bytes)`: magic bytes `00010000`/`true`, `OTTO`, `wOF2`, table directory within the file,
  detects variable fonts. Rejects collections, WOFF 1, truncated and foreign files.
- **`reader-css.ts`**: deterministic CSS builders, split into
  - *paint* (colours, selection, furigana dim/hide), which can never move text, and
  - *layout* (font, size, weight, line height, spacing, alignment, hyphens, ruby base rules),
  - plus side margin, `@font-face`, and the existing `buildLayoutStyles` (moved here).
- **`publisher-css.ts`**: small rewrite of the book's own CSS (also `<style>` blocks and `style=""`) while it is
  unpacked, hooked into the existing `adaptStyleSheets()` in `chapter-loading.ts`:
  - `font-size`/`line-height` in px/pt → rem, or the size slider would do nothing in many books
  - `font-weight: normal|400` and `text-align: left|justify|start` → `var(--kanso-…, <original>)`, so bold
    text and centred titles survive a changed weight or alignment
- `types.ts`: `AppSettings` gains `customTheme`, `customFonts`, `preset:epub:horizontal`,
  `preset:epub:vertical-rl`. One `app_settings` row each, so presets cannot overwrite each other.

## 2. Services and adapters

- **`settings-service.ts`**: schemas for the new keys; broken or missing values fall back as today.
- **`font-service.ts`** (new):
  - `importFont()`: pick → `inspectFont` → trial load with the browser's `FontFace` → write
    `fonts/<id>.<ext>` → save the list. File first, list last. The id comes from the file's SHA-256, so
    importing the same font twice does not duplicate it.
  - `deleteFont()`: in one transaction, removes it from the list and resets presets that use it; then deletes the file.
  - `FontLoader`: owns the Blob URLs while a book is open, returns the `@font-face` CSS (bundled + imported,
    `font-display: block`), revokes on delete and on close. An unreadable font is logged and skipped.
- **`system-service.ts`**: `applySystemBarsTheme()` and an `onAppHidden` helper. New adapter method
  `setSystemBarsTheme({ background, isDark })`: Android → `SystemBars.setStyle`, web → `theme-color` meta tag.
  Closes the open point "System bar icons" in `DECISIONS.md`.

## 3. Engine: live styles without losing the place

`FoliateWrapper.setStyles(changes: Partial<{ paint, layout, margins, fontFaces }>)`:

- **paint** only swaps the style sheet.
- **layout / margins** run as one step in the existing navigation queue, coalesced so a dragged slider applies
  only the newest value: `expectNewLayout()` → apply → `renderer.render()` (page count is right at once) →
  `renderer.goTo(place)` → report with reason `layout`. `place` changes only through navigation, so any number of
  changes and back ends on the same page. This also fixes a real gap: after paging back into a chapter,
  foliate's anchor is "the last page" instead of a piece of text, and a new size would move the reader.
- `reader-store` still saves only `reason: 'navigation'`, so no slider position can reach `progress`.
- **Continuous scroll**: `setStyles()` keeps using `realign()`, and now also refills chapters (smaller text can
  leave the screen half empty) and reports.
- **`@font-face` in every chapter**: `style-injector.ts` manages a separate `<style>` per iframe, inserted on the
  chapter's `load` event and touched only when the list of fonts changes. In foliate's own sheet, each slider
  step would create all fonts anew and flicker. URLs are absolute, since chapters are `blob:` documents.
- **Margins**: foliate offers only one percentage for both sides and the column gap. Instead:

  | Shown as | Top, bottom | Side |
  | --- | --- | --- |
  | Horizontal pages, scrolling | padding of `foliate-view` | `body` padding, repeated in each column |
  | Vertical pages | padding of `foliate-view` | padding of `foliate-view` |

  foliate's `gap` shrinks to 0.5 %, not 0: it rounds page counts up, and without slack a rounding error would add
  a blank page. `EpubViewport` keeps only the safe areas and the footer line. Fixed-layout pages get no margins.
- `reader-store.ts` builds the styles itself (theme, active preset, furigana, fonts) and updates them when
  settings or the detected layout change. The right preset is therefore set before the first page is drawn.

## 4. UI

- **`settings-store.ts`**: `change()` stays. New `adjust()` applies at once and saves 300 ms after the last change,
  or when the app is hidden, for sliders and colour pickers. `importFont()`, `deleteFont()`.
- **`App.tsx`**: sets the theme's CSS variables on `<html>` (`data-theme` stays) and the system bar style, so Library and
  Settings follow every theme. `reader-themes.css` keeps only the colours used before the settings are loaded.
- **`SettingsSheet.tsx`** replaces `ReadingOptionsPanel.tsx`. New `Modal` placement `sheet`: bottom sheet of about 24 rem, from
  1024 px a drawer on the right, transparent backdrop. The top and bottom bars hide while it is open so the text stays
  visible. Closing by outside tap, Escape and Back comes from `Modal` and the history.
  - *Theme*: swatches; for Custom, colour picker + hex field for four colours
  - *Typography*: profile name ("Horizontal Books" / "Vertical Japanese"), fonts shown in their own typeface, import
    and delete, five sliders. Import errors appear in the sheet, because a toast would be hidden behind it.
  - *Layout*: three margin sliders, alignment, hyphenation, "Reset Profile Defaults" (typography + layout of this profile)
  - *Reading Mode*: flow, writing mode, furigana, moved over unchanged
- New small components: `Tabs`, `SliderField`, `Switch`, `ColorField`, and `ThemePicker` (shared with `SettingsPage`).

## 5. Tests

**Fixture** `tests/fixtures/synthetic-font.ts`: builds a tiny valid TTF in memory with an unusual glyph width, so tests can
measure that it is really used, and wraps the same tables as WOFF2 (Node's Brotli). No font file is committed.

**Vitest**
- Profiles resolve and save independently; clamping; broken and legacy `app_settings`; hex validation; contrast fallback
- `style-injector.test.ts`: all four themes (exact `#000000`), custom colours, each typography setting, `@font-face`
- `publisher-css`: conversions, and what must stay untouched (bold, centred, `text-align-last`, prose)
- Font service: imports TTF/OTF/WOFF2, rejects bad bytes, import cancelled, save fails, delete resets presets, URLs revoked
- Store: `adjust()` saves once, flushes when hidden, reverts on failure. Native hooks: system bar style.
- Startup colours in CSS equal those in `themes.ts`

**Playwright**, engine: changing size, margins and font is never reported as navigation and returns to the same page, in pages,
scrolling and vertical text, also on a chapter's last page after paging back; no blank pages at margin 0.

**Playwright**, app (`reader-settings.spec.ts`, also against the production build, where bundled fonts could break):
- Themes incl. `rgb(0, 0, 0)` and live custom colours, position identical, Library and Settings follow
- Every slider and option: computed style in the iframe, a real mouse drag, reload, same text and saved position
- Font import: rejected file, select, `document.fonts` loaded and text width changed in the iframe, reload, delete
- 26 px in the English book leaves the vertical one alone, and the other way round
- Sheet closes by outside tap, Escape and Back

`reading-modes.spec.ts` only gets the new way to open its options. `reader-store` and `style-injector` tests move to the new
interface with all their assertions kept.

## 6. Files

- **New**: the core files above, `font-service.ts`, `file-hash.ts` (SHA-256, taken out of `library-service.ts`), the components,
  `public/licenses/` (OFL text), fixture and tests
- **Changed**: `foliate-wrapper.ts`, `seamless-scroll.ts`, `chapter-loading.ts`, `style-injector.ts`, `foliate-js.d.ts`,
  `reader-store.ts`, `settings-store.ts`, `ui-store.ts`, `settings-service.ts`, `system-service.ts`, native adapters, `App.tsx`,
  `ReaderPage.tsx`, `SettingsPage.tsx`, `ReaderHud.tsx`, `EpubViewport.tsx`, `Modal.tsx`, `reader-themes.css`, `package.json`,
  `playwright.config.ts`
- **Removed**: `ReadingOptionsPanel.tsx`
- **Docs**: `CODEBASE_MAP.md`, `modules/epub-engine.md`, `DECISIONS.md` (publisher CSS rewrite, margins, separate font sheet,
  bundled fonts), `README.md`, `ARCHITECTURE.md` (file tree), `SPEC.md` (new adapter method, font packages, `app_settings` keys;
  the DDL stays untouched)

## 7. Order of work and verification

1. Save `devlog/phase-2/slice-04/prompt.md` and `plan.md`.
2. Core with unit tests → services → engine with its browser tests → stores and UI → app browser tests → docs.
3. `./kanso test`, `pnpm build`, and `./kanso apk` (the Android adapter changes and fonts are added to the bundle).
4. Look at the sheet in screenshots at phone and desktop size, in light, OLED and custom themes.
5. `done.md`, one signed commit `feat(slice-04): …` without trailers, push to `origin main`.

Only a real phone can confirm the status bar icons, the system colour picker and the Mincho/Gothic stacks. A phone is
connected, but I will not install anything on it unless you ask. The handoff will contain the steps to check these.
