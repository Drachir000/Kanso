You are implementing **Phase 2, Slice 04 (Full Visual Customization & Per-Format Presets)** for **Kanso**.

### 1. Mandatory Pre-Read (Do This First)
Read these files completely before designing your plan:
- `AGENTS.md`
- `VISION.md` (§3 UX & Design Philosophy, Pillar 1: Deep Visual Customization)
- `ARCHITECTURE.md` (4-layer rules, Phase 2 Slice 04 scope)
- `SPEC.md` (`FileSystemAdapter.pickFontFile()`, `app_settings`, Slice 04 acceptance criteria)
- `docs/CODEBASE_MAP.md`, `docs/DECISIONS.md`, and `docs/modules/epub-engine.md`

Do NOT read past `devlog/` slices.

---

### 2. Exact Scope for Slice 04 (Deliverables)
Implement strictly Slice 04:

1. **Layer 1 Preset & Theme Models (`src/core/`)**
   - Define strict, Zod-validated domain types and pure helpers (zero DOM/React/Capacitor imports) for:
     - **Profile Keys (`(format, writing_mode)`):** Independent saved typography & layout presets for:
       - Horizontal Books (`epub:horizontal`)
       - Japanese Vertical Books (`epub:vertical-rl`)
       - *(Reserve a clean typed profile key for Comics so Phase 3 plugs in without schema migration)*
     - **Themes:** 4 built-in themes (**Paper Light**, **Warm Sepia**, **Dark Gray**, **True OLED Black `#000000`**) PLUS a **Custom Theme** definition (`background`, `text`, `link`, `highlight` hex colors, with hex validation & safe defaults).
     - **Typography & Layout Settings (per profile):**
       - `fontFamily` (curated bundled offline fonts + imported custom fonts + publisher default)
       - `fontSize` (e.g. px / % range)
       - `fontWeight` (e.g. 300–700)
       - `lineHeight`
       - `letterSpacing`
       - `paragraphSpacing`
       - `margins` (independent `top`, `bottom`, `side`)
       - `textAlign` (`'publisher' | 'left' | 'justify'`)
       - `hyphenation` (`boolean`)
     - Pure CSS builder functions generating deterministic, properly scoped reader CSS from a resolved theme + typography preset + furigana mode + custom `@font-face` rules.

2. **Layer 3 Custom Local Font Loader & Settings Service (`src/services/`, `src/engines/epub/style-injector.ts`)**
   - **Bundled Offline Fonts:** Include clean, open-licensed local font options (or crisp system/bundled stacks) with **ZERO external CDN requests** (100% offline).
   - **Custom Local Font Loader (`font-service.ts` or inside `settings-service.ts`):**
     - Uses `FileSystemAdapter.pickFontFile()` to import `.ttf`, `.otf`, and `.woff2` files (validate format/magic bytes cleanly—reject invalid files gracefully).
     - Persists imported font bytes via `FileSystemAdapter.writeAppFile('fonts/<id>.<ext>', bytes)` and stores font metadata (`id`, `displayName`, `filePath`, `format`, `addedAt`) in `app_settings` (Zod-validated JSON; no SQLite DDL changes).
     - Supports deleting imported custom fonts (removing the stored file and resetting any preset referencing that deleted font back to default).
     - Loads imported fonts into both the app UI (for font selector previews) and every `foliate-js` chapter iframe (`style-injector.ts`) via managed Blob URLs / `@font-face` rules (cleanly revoking Blob URLs on unload/delete).
   - **Live Style Injection Without CFI Loss (`src/engines/epub/style-injector.ts` & `foliate-wrapper.ts`):**
     - Applying any theme, custom color, font family, custom font, font size, weight, line height, letter spacing, paragraph spacing, margin, alignment, or hyphenation change MUST update the open book immediately **without losing the user's current CFI reading position** and without triggering spurious 0% progress overwrites.
     - Keep Android status bar / system bar icon contrast readable when switching between light (Paper/Sepia) and dark (Dark Gray / OLED Black / dark Custom Theme) palettes via `system-service.ts`.

3. **Layer 4 Full Reader Settings Sheet (`src/components/reader/SettingsSheet.tsx` & `src/store/settings-store.ts`)**
   - Build a sleek, thumb-friendly bottom sheet (mobile) / side drawer (wide desktop) triggered from `ReaderHud`, cleanly absorbing Slice 03's Reading Flow, Writing Mode, and Native Furigana controls so all reader controls live in one cohesive, uncluttered surface.
   - Organize cleanly (e.g., compact tabs inside the sheet: **Theme**, **Typography**, **Layout**, **Reading Mode**):
     - **Theme:** Quick swatches for Paper Light, Warm Sepia, Dark Gray, True OLED Black (`#000000`), plus the **Custom Theme Editor** (color pickers + hex inputs for background, text, link, and highlight palette).
     - **Typography:** Font family picker (showing active profile label cleanly, e.g., *"Horizontal Books"* or *"Vertical Japanese"*), **"Import Font (.ttf, .otf, .woff2)"** button + delete button for imported fonts, font size, font weight, line height, letter spacing, paragraph spacing.
     - **Layout:** Independent Top, Bottom, and Side margin sliders, Text Alignment (`Publisher` / `Left` / `Justified`), Hyphenation toggle, and **"Reset Profile Defaults"** button.
     - **Reading Mode:** Flow (Paginated / Continuous Scroll), Writing Mode (Auto / Horizontal / Vertical / RTL), Native Furigana (Show / Dim / Hide).
   - Ensure `SettingsSheet` uses a subtle translucent backdrop or compact height so the user can see typography/theme changes live on the book text behind it, and closes cleanly on outside tap, `Escape`, or Android Back.
   - Sync the Library & SettingsPage theme seamlessly with the selected theme (including True OLED Black `#000000` and Custom Theme background/text when appropriate).

---

### 3. Explicit Out-of-Scope Guardrails (Do NOT Implement Yet)
- Do NOT implement the Full-Screen Image Lightbox or lossless gallery export (Slice 05).
- Do NOT implement dark-mode image dimming (`brightness(0.85)` — Slice 14) or customizable tap-zone editor (Slice 14).
- Do NOT implement comics, bookmarks/highlights, FTS5 search, Kuromoji, or Jellyfin (Slices 06–13).
- Do NOT alter the locked SQLite DDL in `SPEC.md §3` (all themes, presets, and font metadata belong in `app_settings`).
- Zero internal terminology ("Slice 04", "Phase 2", etc.) anywhere in user-facing UI.

---

### 4. Technical Pitfalls & Invariants to Guard Against
- **Iframe `@font-face` Scope:** Fonts registered only in the outer React document do NOT automatically render inside `foliate-js` chapter iframes. Inject `@font-face` rules directly into the iframe CSS (and verify in Playwright that `getComputedStyle(p).fontFamily` and font loading actually succeed inside the iframe!).
- **CFI Preservation on Heavy Reflow:** Changing font size from 16px → 28px or margins from 12px → 48px dramatically changes total page count. Ensure `foliate-js` re-anchors to the current CFI cleanly and that `reader-store.ts` does not save an intermediate broken/0% location while the user drags a slider (debounce or anchor safely!).
- **Vertical-RL Margin & Spacing Semantics:** Remember that in `writing-mode: vertical-rl`, CSS physical vs logical properties behave differently (`margin-block` vs `margin-inline`, `line-height` controls column spacing, `letter-spacing` runs vertically). Verify sliders feel intuitive and never clip text off-screen in both horizontal and `vertical-rl` books.
- **Strict 4-Layer Boundaries & Single-Statement SQLite Rule:** All `app_settings` writes go through Layer 3 `settings-service.ts` using single-statement `execute()`.

---

### 5. Required Test Coverage
1. **Synthetic Font Fixture (`tests/fixtures/`):**
   - Build a tiny programmatic valid `.woff2` or `.ttf` binary fixture (no copyrighted/large binary fonts committed unless tiny open-license font) to test Custom Local Font import, persistence, `@font-face` injection, and deletion 100% offline.
2. **Vitest Unit & Integration Tests (`tests/unit/`):**
   - Preset profile resolution tests: `(epub, ltr)` vs `(epub, vertical-rl)` resolve to independent profiles and never overwrite each other.
   - Zod validation tests for Custom Theme hex colors, typography clamping, and corrupted/legacy `app_settings` fallback defaults.
   - `style-injector.test.ts`: verifies generated CSS for all 4 built-in themes (including exact `#000000` OLED Black), custom theme hexes, margins, spacing, alignment, hyphenation, and custom `@font-face` rules.
   - Custom font service tests: import valid `.ttf`/`.otf`/`.woff2`, reject invalid file bytes, list fonts, delete font (cleans up stored file and resets referencing preset).
3. **Playwright Web E2E Tests (`tests/e2e/`):**
   - **Themes & Custom Editor:** Switch across Paper Light, Warm Sepia, Dark Gray, and True OLED Black (assert exact `rgb(0, 0, 0)` background inside the chapter iframe), then edit Custom Theme hex colors and verify live update—all while verifying the reader stays at the **exact same CFI / chapter text**.
   - **Typography & Layout Sliders:** Adjust font size, weight, line height, letter spacing, paragraph spacing, top/bottom/side margins, alignment, and hyphenation; verify computed styles inside the chapter iframe update immediately, persist across reload, and keep reading position intact.
   - **Custom Local Font Loader:** Import the synthetic custom font file via the SettingsSheet picker, select it, verify the injected `@font-face` / `font-family` applies inside the chapter iframe and survives a full page reload, then delete the font cleanly.
   - **Per-Profile Isolation:** Set font size to e.g. 26px on an English horizontal EPUB, open the Japanese `vertical-rl` EPUB and verify it still uses its own independent default/saved preset; change the Japanese `vertical-rl` preset and confirm the English horizontal preset remains untouched.

---

### 6. Workflow & Definition of Done (Mandatory)
1. **Plan Mode First:** Present a concrete implementation plan (preset schema, bundled vs custom font handling inside `foliate-js` iframes, CFI preservation during reflow, `SettingsSheet` layout, files to create/modify, and tests). **WAIT for my explicit approval before editing any files.**
2. **Immediate `devlog/` Recording:** Immediately after plan approval, save:
   - `devlog/phase-2/slice-04/prompt.md` (this prompt verbatim)
   - `devlog/phase-2/slice-04/plan.md` (the confirmed implementation plan)
3. **Living Documentation Updates:**
   - Update `docs/CODEBASE_MAP.md` (<= 300 lines), `docs/modules/epub-engine.md` (style injection, custom `@font-face` iframe lifecycle, reflow CFI anchoring), `docs/DECISIONS.md` (if any non-obvious font/theme tradeoffs are made), and `README.md`.
4. **Verification:**
   - Run `./kanso test` (typecheck, lint, Vitest, Playwright — all passing, zero skipped/weakened tests).
   - Run `pnpm build`.
   - Run `./kanso apk` if any `android/` or Capacitor files were touched.
5. **Handoff & Git Protocol:**
   - Write `devlog/phase-2/slice-04/done.md` and mirror **"What Was Built & How to Run / Verify"** in chat.
   - Create **ONE** clean SSH-signed Conventional Commit on `main` (`feat(slice-04): ...`, no trailers) and push via SSH to `origin main`.
