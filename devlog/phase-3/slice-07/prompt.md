You are implementing **Phase 3, Slice 07 (Dedicated Comic/Manga Viewer & Lightbox Integration)** for **Kanso**, completing Phase 3 with a dedicated, memory-safe comic/manga reader and verified Android 17 APK build.

### 1. Mandatory Pre-Read (Do This First)
Read these files completely before designing your plan:
- `AGENTS.md` (especially Invariants #3, #4, #5, #8, #9, #10)
- `VISION.md` (Pillar 2: Four Reading Modes, Double-Page Spread Handling, Memory-Safe Preloader; Pillar 3: Lightbox & Lossless Export on comic pages)
- `ARCHITECTURE.md` (4-layer rules, §4B Comic Pipeline, Phase 3 Slice 07 scope)
- `SPEC.md` (§3 `progress` & `app_settings` `preset:comic`, §6 Oversized Texture Guard, Slice 07 acceptance criteria)
- `docs/CODEBASE_MAP.md`, `docs/DECISIONS.md`, `docs/modules/comic-engine.md`, and `docs/modules/android-native.md`

Do NOT read past `devlog/` slices.

---

### 2. Exact Scope for Slice 07 (Deliverables)
Implement strictly Slice 07:

1. **Layer 1 Pure Comic Layout & Preloader Math (`src/core/`)**
   - Create pure comic layout helpers (zero DOM/React/Capacitor imports):
     - **Comic Preset Schema (`preset:comic`):** Activate the reserved `comic` profile in `src/core/typography.ts` (or `src/core/comic-settings.ts`, Zod-validated in `app_settings` without changing SQLite DDL):
       - `readingMode`: `'manga-rtl' | 'comic-ltr' | 'vertical-paginated' | 'webtoon'`
       - `fitMode`: `'fit-screen' | 'fit-width' | 'fit-height'`
       - `spreadMode`: `'single' | 'auto-2up'` (auto 2-page side-by-side on wide screens)
       - `coverSolo`: `boolean` (default `true`, keeps page 0 solo in 2-up spread view so subsequent spreads pair naturally)
       - `wideSpreadBehavior`: `'fit-height-pan' | 'fit-screen'` (for wide `width > height` spreads on portrait phones)
       - `background`: `'oled-black' | 'theme'` (default `'oled-black'` so manga margins blend cleanly on Pixel 10 Pro OLED)
     - **Sliding Preload Window Math:** Given `(currentIndex, pageCount, activeIndices)`, compute the exact bounded set of live page indices (`[i - 1, i, i + 1, i + 2]` — strictly `<= 4` live display Blob URLs at any time, or cleanly bounded in 2-up spread view with explicit eviction list) so eviction is 100% deterministic and unit-testable.
     - **Double-Page Spread Pairing Math:** Given page aspect ratios (`isWide = width > height`), `coverSolo`, and `spreadMode`, compute clean page slots/pairs (never splitting a wide double-page spread across two slots, and ordering pairs right-to-left in Manga RTL vs left-to-right in Comic LTR).
     - **Comic Tap-Zone Math:** Extend `src/core/tap-zones.ts` for all 4 comic modes:
       - `manga-rtl`: left = next, center = toggle HUD, right = prev
       - `comic-ltr`: left = prev, center = toggle HUD, right = next
       - `vertical-paginated`: top = prev, center = toggle HUD, bottom = next (plus smooth snap-to-page vertical navigation)
       - `webtoon`: center = toggle HUD (scrolling handles continuous vertical flow)

2. **Layer 3 Memory-Safe Sliding-Window Preloader (`src/engines/comic/preloader.ts`)**
   - Implement `ComicPreloader` wrapping `ComicArchive` + `ImageDecoder`:
     - Keeps strictly `[current - 1, current, current + 1, current + 2]` decoded display Blob URLs alive at any time (Invariant #4).
     - Immediately calls `URL.revokeObjectURL()` on every evicted page as the user advances/jumps, AND revokes all remaining Blob URLs on `destroy()` / unmount / book switch.
     - Deduplicates in-flight decodes and cancels/discards stale async loads when the user scrubs rapidly across a 300-page volume so rapid scrubbing never leaks Blob URLs or crashes memory.
     - Exposes `getRawPageForLightbox(pageIndex)` returning the **exact 100% unmodified original archive bytes** (`ImageFile` payload for `ImageLightbox`), even when the rendered display copy was downscaled by `ImageDecoder`'s `> 4096px` texture guard!

3. **Layer 3 & 4 Comic Reader, Progress Persistence & Settings (`src/components/reader/ComicViewport.tsx`, `ReaderPage.tsx`, `SettingsSheet.tsx`)**
   - **Routing (`ReaderPage.tsx`):** Automatically mounts `ComicViewport` for `'cbz' | 'cbr' | 'cb7'` books and `EpubViewport` for EPUB/text books—strictly enforcing Invariant #3.
   - **All 4 Comic Reading Modes in `ComicViewport.tsx`:**
     1. **Manga RTL (Paginated):** Swipe/tap left advances forward, `ArrowLeft` forward / `ArrowRight` backward, RTL-oriented page scrubber.
     2. **Comic LTR (Paginated):** Swipe/tap right advances forward, `ArrowRight` forward / `ArrowLeft` backward.
     3. **Vertical Paginated (Up-to-Down):** Discrete snap-to-page vertical navigation via vertical swipe, top/bottom tap zones, or `ArrowDown`/`ArrowUp` keys.
     4. **Webtoon Continuous Strip:** Zero-gap continuous vertical scroll across pages using placeholder aspect-ratio sizing + sliding-window Blob URL mounting/eviction so even a 200-page long-strip manhwa stays strictly within the bounded Blob URL memory budget!
   - **Double-Page Spread Handling:**
     - Automatically detects wide pages (`naturalWidth > naturalHeight`).
     - In **portrait** (Pixel 10 Pro): when `wideSpreadBehavior === 'fit-height-pan'`, displays the wide spread at fit-height with smooth horizontal panning (initially positioned on the **right edge** in Manga RTL and **left edge** in Comic LTR so the reader immediately sees the first half of the spread!), and lets edge-swiping past the pan boundary advance cleanly to the next/previous page.
     - On **wide desktop / landscape screens**: supports true side-by-side **2-page spread view** (when `spreadMode === 'auto-2up'`), respecting RTL/LTR order, `coverSolo`, and automatically displaying wide double-page images solo.
   - **Comic Progress Persistence (`progress-service.ts` + `reader-store.ts`):**
     - Persists `page_index` (0-based), `scroll_fraction` (0..1, preserving exact vertical position inside Webtoon mode), and `percent` (`((page_index + 1) / page_count) * 100` or exact normalized fraction) using the existing debounced `ProgressSaver` + `onAppHidden` flush (and never overwriting saved progress on initial open!).
     - Resumes at the exact saved page (and scroll offset in Webtoon mode) across full page reloads and Android app force-stops.
   - **Comic HUD & Settings Sheet:**
     - `ReaderHud` adapts cleanly for comics: Back to Library, Title, Settings button (no EPUB-only TOC button if there is no TOC), Page indicator (`Page X / N`, `tabular-nums`), and interactive page scrubber slider (mirroring direction naturally in Manga RTL!).
     - Minimal ambient footer when HUD is hidden (optional unobtrusive `X / N` page counter within the safe-area footer band, never overlapping comic art).
     - `SettingsSheet` adapts cleanly for comics (showing Comic Reading Mode — Manga RTL / Comic LTR / Vertical Paginated / Webtoon, Fit Mode, Spread options, Background, and per-book reading mode override without cluttering the sheet with irrelevant EPUB font/furigana sliders!).
     - Auto-defaults reading mode smartly on first open if `ComicInfo.xml` indicated `Manga="YesAndRightToLeft"` / `Yes` → `manga-rtl`, while allowing per-book override persisted cleanly (without modifying SQLite DDL).

4. **Full `ImageLightbox` + Lossless Export Integration on Comic Pages**
   - Comic pages display completely clutter-free with **zero overlaid buttons or chrome** (Invariant #5).
   - **Double-tap** or **pinch-zoom** on any comic page opens Kanso's existing zero-chrome `ImageLightbox` (from Slice 05) holding the **exact unmodified raw bytes** extracted directly from the comic archive entry.
   - Single tap inside Lightbox reveals Close, **Lossless Export** (Android MediaStore `Pictures/Kanso/` via `KansoNativePlugin.kt` / direct browser download on Web), and original image metadata (`naturalWidth × naturalHeight`, format, file size).
   - Dismissing the Lightbox (swipe down, pinch out, Close, `Escape`, Android Back) returns to the **exact same comic page** with HUD state preserved and zero leaked Blob URLs.

---

### 3. Explicit Out-of-Scope Guardrails (Do NOT Implement Yet)
- Do NOT implement labeled Bookmarks, EPUB SVG Highlights, or Peek & Return yet (Slice 08).
- Do NOT implement FTS5 search, 3-tier Series grouping/Shelves, Device File Explorer, or `"Open With"` intents yet (Slices 09–10).
- Do NOT implement dark-mode image dimming (`brightness(0.85)`), volume-key page turns, edge brightness swipe, or tap-zone customization UI yet (Slice 14).
- Do NOT alter the locked SQLite DDL in `SPEC.md §3`.
- Zero internal terminology ("Slice 07", "Phase 3", etc.) anywhere in user-facing UI.

---

### 4. Technical Pitfalls & Invariants to Guard Against
- **Strict 4-Page Blob URL Budget (Invariant #4):** Write an explicit unit test AND Playwright verification proving that advancing sequentially through a 12+ page comic (and jumping from page 1 → page 10) NEVER exceeds the bounded live Blob URL count (`<= 4` active display URLs in single-page/webtoon mode) and calls `URL.revokeObjectURL()` on every evicted page and on reader exit.
- **Oversized Scan Lossless Guarantee:** When a comic page exceeds `4096px` and `ImageDecoder` renders a downscaled display bitmap, opening `ImageLightbox` and clicking **Lossless Export** MUST still export the **100% original full-resolution unmodified archive bytes** (verified by SHA-256 match!).
- **Single-Tap vs Double-Tap on Comic Pages:** Tapping left/right turns the page and tapping center toggles the HUD; double-tapping or pinching opens `ImageLightbox` without inadvertently turning the page or leaving the HUD stuck open.
- **Large Android Comic Loading:** Remember users read 300–500MB colored manga on Pixel 10 Pro—verify `FileSystemAdapter.readFileBytes` + `archive.worker.ts` handle large files cleanly without redundant copies or WebView OOM, and verify `libarchive.js` WASM loads inside the Capacitor Android APK!
- **Android 17 Safe Areas & Immersive Mode:** Comic art uses full-screen immersive viewing on Android; HUD overlays cleanly without resizing or jumping the comic page.

---

### 5. Required Test Coverage
1. **Synthetic Comic Fixtures (`tests/fixtures/synthetic-comic.ts`):**
   - Multi-page (e.g., 12-page) synthetic CBZ with distinct numbered/patterned pages, one **wide double-page spread** (`width > height`, e.g., `1600 × 900`), one **oversized image** (`> 4096px` on one edge with a metadata chunk so re-encoding would alter its SHA-256), and `ComicInfo.xml` (testing both RTL manga and LTR comic).
   - Reuse the real RAR/7z fixture from Slice 06 to verify end-to-end comic viewing through `libarchive.js` WASM too.
2. **Vitest Unit & Integration Tests (`tests/unit/`):**
   - Preloader window math + `ComicPreloader` lifecycle tests: proves live Blob URLs stay strictly `<= 4` across forward turns, backward turns, rapid scrubs, and rapid jumps; verifies `URL.revokeObjectURL()` count matches evictions and drops to `0` on `destroy()`.
   - Double-page spread pairing tests: portrait vs wide 2-up, `coverSolo: true/false`, wide spread kept solo, RTL vs LTR pair ordering.
   - Comic tap-zone tests across all 4 modes (`manga-rtl`, `comic-ltr`, `vertical-paginated`, `webtoon`).
   - Comic preset (`preset:comic`) Zod validation & independent persistence (changing comic settings never touches `preset:epub:horizontal` or `preset:epub:vertical-rl`).
   - Comic progress persistence tests (`page_index`, `scroll_fraction`, `percent`, `read_status`, reload persistence).
3. **Playwright Web E2E Tests (`tests/e2e/comic-reader.spec.ts` — dev server AND production bundle):**
   - Import and open the 12-page synthetic CBZ (plus verify opening the `libarchive.js` 7z/RAR fixture renders crisp images with zero blank pages and zero console/page errors).
   - **All 4 Modes:**
     - **Manga RTL:** Verify left tap / `ArrowLeft` advances page 1 → 2 → 3 and right tap / `ArrowRight` goes back.
     - **Comic LTR:** Switch mode → verify right tap / `ArrowRight` advances and left tap goes back.
     - **Vertical Paginated:** Switch mode → verify discrete up/down page navigation.
     - **Webtoon Continuous Strip:** Switch mode → verify zero-gap continuous vertical scrolling across multiple pages, reload the page, and verify exact page + scroll position resume.
   - **Preloader Memory Hygiene:** Advance across pages 1 → 10 and verify active Blob URLs remain strictly bounded and zero URLs remain after returning to Library.
   - **Double-Page Spreads:** Navigate to the wide spread in mobile viewport (verify fit-height horizontal panning works cleanly) and wide desktop viewport (verify 2-up side-by-side pairing keeps cover solo and wide spread solo).
   - **Lightbox & Lossless Export on Comic Page (including Oversized Image):** Double-tap / pinch the oversized comic page → verify zero-chrome `ImageLightbox` opens → tap once → click **Lossless Export** → verify downloaded file SHA-256 is a **100% byte-for-byte match** to the original unmodified raw archive entry (proving downscaling never touched export bytes!) → dismiss and verify exact same comic page remains open.
   - **Exact Resume:** Reload the page mid-comic, reopen from "Continue Reading", and verify exact saved page index restores cleanly.

---

### 6. Workflow & Definition of Done (Mandatory)
1. **Plan Mode First:** Present a concrete implementation plan (preloader lifecycle & eviction design, 4 reading modes, portrait pan & desktop 2-up spread logic, comic settings sheet adaptation, Lightbox raw-byte handoff, files to create/modify, and tests). **WAIT for my explicit approval before editing any files.**
2. **Immediate `devlog/` Recording:** Immediately after plan approval, save:
   - `devlog/phase-3/slice-07/prompt.md` (this prompt verbatim)
   - `devlog/phase-3/slice-07/plan.md` (the confirmed implementation plan)
3. **Living Documentation Updates:**
   - Update `docs/CODEBASE_MAP.md` (<= 300 lines), `docs/modules/comic-engine.md` (preloader memory bounds, 4 modes, spread handling, Lightbox integration), `docs/DECISIONS.md` (any non-obvious Webtoon virtualization or spread/WASM choices), `ARCHITECTURE.md` file tree, `SPEC.md` (if `preset:comic` keys are finalized), and `README.md` (mark Phase 3 complete).
4. **Full End-of-Phase Verification (Mandatory):**
   - Run `./kanso test` (typecheck, lint, Vitest, Playwright on dev + prod bundle — all passing, zero skipped/weakened tests).
   - Run `pnpm build`.
   - **Mandatory End-of-Phase APK Build:** Run `./kanso apk` and verify `dist-apk/kanso-debug.apk` compiles cleanly and bundles the `libarchive.js` WASM assets inside the APK. If your Pixel 10 Pro is connected via ADB, optionally verify opening a comic + lossless export on device and clean up test artifacts afterward.
5. **Handoff & Git Protocol:**
   - Write `devlog/phase-3/slice-07/done.md` and mirror **"What Was Built & How to Run / Verify"** in chat.
   - Create **ONE** clean SSH-signed Conventional Commit on `main` (`feat(slice-07): ...`, no trailers) and push via SSH to `origin main`.
