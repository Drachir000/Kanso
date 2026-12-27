You are implementing **Phase 2, Slice 05 (Clutter-Free Full-Screen Image Lightbox & Lossless Export)** for **Kanso**, closing out Phase 2 with a complete, verified Android 17 APK build.

### 1. Mandatory Pre-Read (Do This First)
Read these files completely before designing your plan:
- `AGENTS.md` (especially Invariant #5: Clutter-Free Reading & Image Immersion, Lossless Export)
- `VISION.md` (Pillar 3: Clutter-Free Image Lightbox & Lossless Export)
- `ARCHITECTURE.md` (4-layer rules, §4A step 6 raw image extraction, Phase 2 Slice 05 scope)
- `SPEC.md` (§4 `NativeHooksAdapter.exportImageLossless`, §5 `KansoNativePlugin.exportImageToGallery`, §6 Image magic bytes, Slice 05 acceptance criteria)
- `docs/CODEBASE_MAP.md`, `docs/DECISIONS.md`, and `docs/modules/epub-engine.md`

Do NOT read past `devlog/` slices.

---

### 2. Exact Scope for Slice 05 (Deliverables)
Implement strictly Slice 05:

1. **Layer 1 Pure Logic (`src/core/`)**
   - Create `src/core/magic-bytes.ts` (image signature detection for JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`, WebP `RIFF....WEBP`, AVIF `....ftypavif`, GIF `GIF8`, returning canonical MIME type & file extension—cleanly extensible for archive magic bytes in Slice 06).
   - Create pure Lightbox gesture / transform math helper (e.g., `src/core/lightbox-transform.ts`): scale clamping (`1x`–`8x`), focal-point zoom math (pinch midpoint & double-tap `1x ↔ 2.5x`), pan clamping to viewport/image bounds, and swipe-down / pinch-out dismiss threshold checks. Zero DOM imports.

2. **Layer 3 Raw Unmodified EPUB Image Extraction (`src/engines/epub/image-extractor.ts`)**
   - Ensure in-book EPUB illustrations (`<img>` and `<svg><image>`) render completely inline with **ZERO overlaid buttons, zoom icons, badges, captions, or borders** (Invariant #5).
   - Update `src/engines/epub/section-gestures.ts` and `foliate-wrapper.ts` so:
     - Tapping (or starting a pinch gesture on) an inline EPUB illustration invokes an `onImageActivate` callback instead of turning the page or toggling the HUD.
     - Links wrapping an image (or intentional text selection) are handled cleanly without breaking normal navigation.
   - Implement `src/engines/epub/image-extractor.ts`:
     - Resolves the image's internal EPUB archive path relative to the chapter XHTML document (handling relative `../` paths, URL encoding, `<img src>`, and `<svg><image href / xlink:href>`).
     - Reads the **EXACT raw unmodified bytes (`Uint8Array`)** directly from the EPUB archive/book loader—**NEVER** via `<canvas>`, `toBlob()`, or re-encoded `<img>` pixels!
     - Determines accurate `mimeType` and clean filename (using `magic-bytes.ts` with archive entry name fallback), plus image pixel dimensions (`width × height`) and exact `byteLength`.

3. **Layer 2 & Native Android Kotlin Lossless Gallery Export (`KansoNativePlugin.kt` + `src/adapters/native/`)**
   - **Android Native (`android/app/src/main/java/app/kanso/reader/KansoNativePlugin.kt` & `src/adapters/native/android-native.ts`):**
     - Implement `exportImageToGallery` writing the exact unmodified raw bytes to Android `MediaStore.Images.Media` under `Pictures/Kanso/` (`MediaStore.MediaColumns.RELATIVE_PATH = Environment.DIRECTORY_PICTURES + "/Kanso"`, using `IS_PENDING = 1` → write raw `OutputStream` → `IS_PENDING = 0` on Android 10+ / Android 17 so Pixel Photos discovers it immediately and atomically).
     - **Zero Re-Encoding:** Never call `BitmapFactory` or `Bitmap.compress()`—copy the exact bytes straight into MediaStore.
     - **Binder Size Guard (Critical):** Large high-res manga/light novel illustrations (e.g., 5–20 MB PNGs) will crash Android with `TransactionTooLargeException` if passed as a single base64 string across the Capacitor Binder bridge. Either write the raw bytes to a temporary app cache file first and pass the file path to `exportImageToGallery` (or support a clean file-path / chunked handoff in `KansoNativePlugin.kt` and delete the temp file immediately afterward), while preserving `NativeHooksAdapter.exportImageLossless({ bytes, filename, mimeType })` cleanly! Update `SPEC.md §5` if adding a cache-file path overload.
     - Handle filename collisions cleanly (MediaStore auto-disambiguation or unique naming) and return `{ savedPath }`.
     - Verify R8 keep rules in `proguard-rules.pro` still cover `KansoNativePlugin`.
   - **Web Fallback (`src/adapters/native/web-native.ts`):**
     - Creates a `Blob` directly from the unmodified `Uint8Array` + `mimeType`, triggers a clean browser file download (`<a download="...">`), revokes the temporary object URL after triggering, and returns `{ savedPath: filename }`.
   - Expose export cleanly through a Layer 3 service (e.g., `src/services/system-service.ts` or `src/services/media-service.ts`) so Layer 4 components never touch Layer 2 adapters directly.

4. **Layer 4 Reusable Full-Screen Image Lightbox (`src/components/lightbox/ImageLightbox.tsx` & `src/store/ui-store.ts`)**
   - Store active lightbox payload in `ui-store.ts` using a generic, format-agnostic shape (`{ bytes: Uint8Array; filename: string; mimeType: string; width?: number; height?: number }`) so Phase 3's Comic Viewer (Slice 07) reuses the exact same `ImageLightbox` seamlessly.
   - Render `ImageLightbox` over a pure `#000000` full-screen overlay respecting Android 17 safe areas:
     - **Zero UI Chrome by Default:** Opens showing ONLY the crisp illustration—no top bar, no close `X`, no export button, no metadata overlay until the user taps once.
     - **Single-Tap Minimal Translucent Toolbar:** Toggles a clean translucent bar displaying **Close**, **Lossless Export** (with clean feedback toast on completion/failure), and subtle metadata (dimensions `W × H`, format e.g. `PNG`, human-readable file size).
     - **Fluid Gestures (Touch + Desktop):**
       - Smooth hardware-accelerated pinch-to-zoom (`1x`–`8x`) using CSS `transform: translate3d(...) scale(...)` anchored to the pinch center.
       - Smooth touch/mouse pan while zoomed in (clamped to bounds).
       - Double-tap / double-click toggles fit (`1x`) ↔ `2.5x` zoom centered on tap location (without triggering the single-tap toolbar toggle!).
       - Pinch-out below `1x` OR vertical swipe-down (when at `1x`) dismisses cleanly back to the exact reading spot.
       - Desktop mouse wheel zoom + `Escape` to dismiss; Android Back button closes the lightbox cleanly via `ui-store.ts`.
     - **Strict Memory Hygiene:** Create the display Blob URL inside the lightbox lifecycle and immediately call `URL.revokeObjectURL()` on close/unmount.

---

### 3. Explicit Out-of-Scope Guardrails (Do NOT Implement Yet)
- Do NOT implement CBZ/CBR/CB7 archive unpacking (`fflate`/`libarchive.js`) or the Comic Viewer yet (Slices 06–07).
- Do NOT implement dark-mode image dimming (`brightness(0.85)` — Slice 14), though structure `ImageLightbox` cleanly so Slice 14 can guarantee dimming never applies inside the lightbox.
- Do NOT implement bookmarks, highlights, search, Japanese NLP, or Jellyfin (Slices 08–13).
- Zero internal terminology ("Slice 05", "Phase 2", etc.) anywhere in user-facing UI.

---

### 4. Technical Pitfalls & Invariants to Guard Against
- **Byte-for-Byte Lossless Proof:** The exported bytes MUST match the raw image entry inside the EPUB archive with an identical SHA-256 digest. Never touch `<canvas>` for export.
- **Single-Tap vs Double-Tap Disambiguation:** Tapping once toggles the minimal toolbar; double-tapping zooms `1x ↔ 2.5x` cleanly without flashing the toolbar on/off.
- **No Reading-Position Drift:** Opening, zooming, exporting, and dismissing the Lightbox must NEVER turn the underlying EPUB page, toggle the reader HUD, or alter the book's saved CFI.
- **Android 17 MediaStore Permissionless Write:** On Android 10–17, inserting into `MediaStore.Images.Media` with `RELATIVE_PATH = Pictures/Kanso` requires **zero** runtime `WRITE_EXTERNAL_STORAGE` permission—do NOT request deprecated legacy storage permissions.
- **Strict 4-Layer Boundaries:** `ImageLightbox` calls Layer 3 service (never `NativeHooksAdapter` or Capacitor directly).

---

### 5. Required Test Coverage
1. **Synthetic Illustrated EPUB3 Fixture (`tests/fixtures/synthetic-epub.ts`):**
   - Extend the fixture generator to embed a real non-trivial raw PNG illustration (and optionally a JPEG) referenced inside a chapter (`<img src="../images/plate-01.png" ... />`) and expose the fixture's exact raw image bytes + SHA-256 hash for byte-identity assertions.
2. **Vitest Unit & Integration Tests (`tests/unit/`):**
   - `magic-bytes.test.ts`: verifies JPEG, PNG, WebP, AVIF, GIF detection and unknown-byte handling.
   - `lightbox-transform.test.ts`: verifies `1x–8x` clamping, focal-point zoom math, pan clamping, and swipe-down/pinch-out dismiss thresholds.
   - `image-extractor.test.ts`: extracts the illustration from the synthetic EPUB3 (including relative `../` paths and `<svg><image>` if supported) and asserts the extracted `Uint8Array` SHA-256 is **100% identical** to the original raw bytes packed into the EPUB.
   - `web-native.test.ts`: verifies `exportImageLossless` triggers a Blob download with exact unmodified bytes and revokes its temporary URL.
3. **Playwright Web E2E Tests (`tests/e2e/`):**
   - Import and open the illustrated synthetic EPUB3:
     - Verify the inline `<img>` inside the chapter has **zero** overlaid UI buttons, badges, or chrome.
     - Tap the illustration → verify `ImageLightbox` opens full-screen with **zero visible toolbar/controls by default**.
     - Double-tap/double-click → verify zoom increases (`scale > 1`) and double-tap again resets to `1x` without leaving the toolbar stuck open.
     - Single tap → verify Close button, Lossless Export button, and image metadata (`W × H`, `PNG`, size) appear.
     - Click **Lossless Export** → capture Playwright's `download` event, read the downloaded file from disk, compute its SHA-256 hash, and assert a **100% byte-for-byte SHA-256 match** against the original raw PNG embedded in the synthetic EPUB3!
     - Dismiss the lightbox (Close / `Escape` / swipe-down) → verify the reader returns to the exact same CFI / chapter text with zero console/page errors and zero leaked Blob URLs.

---

### 6. Workflow & Definition of Done (Mandatory)
1. **Plan Mode First:** Present a concrete implementation plan (raw byte extraction from `foliate-js`/EPUB archive, Binder-safe Kotlin MediaStore implementation, lightbox gesture physics, files to create/modify, and tests). **WAIT for my explicit approval before editing any files.**
2. **Immediate `devlog/` Recording:** Immediately after plan approval, save:
   - `devlog/phase-2/slice-05/prompt.md` (this prompt verbatim)
   - `devlog/phase-2/slice-05/plan.md` (the confirmed implementation plan)
3. **Living Documentation Updates:**
   - Update `docs/CODEBASE_MAP.md` (<= 300 lines).
   - Update `docs/modules/epub-engine.md` (image tap interception & raw archive extraction).
   - Create `docs/modules/android-native.md` documenting `KansoNativePlugin.kt` (MediaStore `Pictures/Kanso/` lossless export, Binder-safe handoff, R8 keep rules).
   - Update `docs/DECISIONS.md` and `README.md` (mark Phase 2 complete).
4. **Full End-of-Phase Verification (Mandatory):**
   - Run `./kanso test` (typecheck, lint, Vitest, Playwright — all passing, zero skipped/weakened tests).
   - Run `pnpm build`.
   - **Mandatory Android Build:** Run `./kanso apk` (and verify clean Kotlin compilation + `dist-apk/kanso-debug.apk` creation, plus R8 release check if `KansoNativePlugin.kt` changed). If your Pixel 10 Pro is connected via ADB, optionally verify MediaStore export + cleanup cleanly.
5. **Handoff & Git Protocol:**
   - Write `devlog/phase-2/slice-05/done.md` and mirror **"What Was Built & How to Run / Verify"** in chat.
   - Create **ONE** clean SSH-signed Conventional Commit on `main` (`feat(slice-05): ...`, no trailers) and push via SSH to `origin main`.
