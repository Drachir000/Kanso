You are implementing **Phase 6, Slice 13 (Direct Jellyfin REST Client & Sync)** for **Kanso**, delivering one of Kanso's core founding goals: connecting directly to a user's Jellyfin server over its REST API, browsing Book libraries with crisp covers, downloading raw unmodified `.epub`/`.cbz`/`.cbr`/`.cb7` files locally for lag-free offline reading (eliminating Jellyfin's clunky reader and blank-page manga bugs), and syncing read status / optional `jellyfin-plugin-bookreader` progress.

### 1. Mandatory Pre-Read (Do This First)
Read these files completely before designing your plan:
- `AGENTS.md` (4-layer boundaries, single-statement SQLite rule, Schema Lock, Web + Android graceful degradation, zero internal UI leakage, offline tests, Git/SSH signing & `gh` CI verification rules)
- `VISION.md` (§1 Core Pain Point #1; Pillar 6: Direct Jellyfin REST Client & Progress Sync Modes; §5 Anti-Goal: never embed Jellyfin's web reader)
- `ARCHITECTURE.md` (4-layer rules, directory structure, Phase 6 Slice 13 scope)
- `SPEC.md` (§2 Android 17 cleartext/LAN config, §3 `jellyfin_servers` & `books.jellyfin_*` columns, §4 `HttpAdapter`, §5 `KansoNativePlugin` items #12 & #13, §7A Jellyfin REST API & `jellyfin-plugin-bookreader` contracts, Slice 13 acceptance criteria)
- `docs/CODEBASE_MAP.md`, `docs/DECISIONS.md` (especially Decision 059 & the "Jellyfin on the local network" open point!), and `docs/modules/android-native.md`

Do NOT read past `devlog/` slices.

---

### 2. Exact Scope for Slice 13 (Deliverables)
Implement strictly Slice 13:

1. **Layer 1 Pure Jellyfin Protocol & Zod Validation (`src/core/jellyfin.ts`)**
   - Implement pure, zero-DOM/zero-network Jellyfin protocol helpers and strict Zod schemas (zero `any`):
     - `normalizeServerUrl(input: string): string` (validates `http://` or `https://`, trims trailing slashes, rejects invalid/non-HTTP schemes, detects whether URL is plaintext HTTP leaving the device for clear UI warning).
     - `buildJellyfinAuthHeader({ deviceName, deviceId, appVersion, accessToken? })` strictly matching `SPEC.md §7A`:
       `MediaBrowser Client="Kanso", Device="<deviceName>", DeviceId="<uuid>", Version="<appVersion>"` (+ `, Token="<accessToken>"` when authenticated). Properly escape/sanitize header parameter values.
     - Pure URL builders for all `SPEC.md §7A` endpoints:
       - `POST /Users/AuthenticateByName`
       - `GET /Users/{userId}/Views` (filter to `CollectionType === 'books'`, with clean support if a user has multiple Book libraries)
       - `GET /Users/{userId}/Items?ParentId={libId}&IncludeItemTypes=Book&Recursive=true&Fields=Overview,Path,ProviderIds,SeriesName,IndexNumber` (plus server-side `SearchTerm` and pagination `StartIndex` / `Limit` for large libraries)
       - `GET /Items/{itemId}/Images/Primary?maxWidth=480&quality=85`
       - `GET /Items/{itemId}/Download`
       - `POST /Users/{userId}/PlayedItems/{itemId}` and `DELETE /Users/{userId}/PlayedItems/{itemId}`
       - Optional `jellyfin-plugin-bookreader` endpoints (`GET /books/{itemId}/progress`, `POST /books/{itemId}/progress` — verify exact payload shape cleanly and parse defensively with Zod!).
     - Pure response schemas (`AuthResponseSchema`, `ViewsResponseSchema`, `ItemsResponseSchema`, `BookReaderProgressSchema`) plus clean filename derivation from `Path` / `Name` so downloaded files retain accurate names for 3-tier series detection and format handling.
     - Pure conflict-resolution helper for optional `jellyfin-plugin-bookreader` sync (comparing local `progress.updated_at` vs remote timestamp cleanly).
     - Pure error sanitizer ensuring `access_token` and user passwords can NEVER appear in error messages, toasts, or logs.

2. **Layer 2 `HttpAdapter` & Kotlin `Downloads.kt` Header Support (`src/adapters/http/`, `KansoNativePlugin.kt`, `Downloads.kt`)**
   - Review `docs/DECISIONS.md` (Decision 059 & Open Points): plain HTTP and Android 17 `ACCESS_LOCAL_NETWORK` (`requestLocalNetworkAccess({ host })`) are already wired, and `Downloads.kt` already streams cancellable downloads to private storage.
   - Extend `HttpAdapter` cleanly (update `SPEC.md §4` & `§5` first!):
     - Add optional `headers` support to `HttpAdapter.get()`, add `HttpAdapter.delete()` (needed for `DELETE /Users/{userId}/PlayedItems/{itemId}`), and add binary/blob fetch support (`getBytes()` or equivalent for authenticated cover images so Jellyfin tokens NEVER get appended as `?api_key=` query strings in `<img src>` URLs!).
     - Add optional `headers` parameter to `KansoNativePlugin.downloadFile({ url, destination, headers? })` in `Downloads.kt` / `KansoNativePlugin.kt` (and `HttpAdapter.downloadToAppFile`) so large 300–500 MB manga/comic raw downloads (`GET /Items/{itemId}/Download`) stream directly to disk on a background Kotlin thread with the `Authorization: MediaBrowser ...` header, progress reporting, and cancellation—never buffering giant files in JS RAM and never leaking tokens in URLs!
     - Ensure `HttpAdapter` automatically triggers `requestLocalNetworkAccess({ host })` on Android 17 for LAN Jellyfin hosts on every method (`get`, `post`, `delete`, `getBytes`, `downloadToAppFile`), and verify `loggingBehavior: 'none'` stays intact so Android logcat never prints `Authorization` headers.
     - Verify R8 keep rules in `proguard-rules.pro` retain all updated `KansoNativePlugin` methods via a release build check.

3. **Layer 3 Jellyfin Service (`src/services/jellyfin-service.ts`)**
   - Full server account management persisted in the locked `jellyfin_servers` table (`SPEC.md §3`, single-statement `db.execute()`, zero SQLite DDL changes):
     - `listServers()`, `connectServer({ name?, baseUrl, username, password })` (generates a persistent `device_id` UUID, calls `AuthenticateByName`, saves `jellyfin_servers` row — **never** stores the raw password, only the returned `access_token`!), `disconnectServer(serverId)` (removes server row and clears any cached server covers; keeps already-downloaded local books intact in the user's library while clearing or preserving their link gracefully), `toggleBookreaderPlugin(serverId, enabled)`, `testConnection(serverId)`.
   - **Browse, Search & Cover Caching:**
     - `listBookLibraries(serverId)` → fetches Book views (`CollectionType === 'books'`).
     - `listLibraryItems(serverId, libraryId, { searchTerm?, startIndex?, limit? })` → returns normalized `JellyfinBookItem[]` annotated with local download state (matching existing `books` rows by `(jellyfin_server_id, jellyfin_item_id)` so the UI immediately shows **"Downloaded / Open"** vs **"Download"**!).
     - `loadServerCoverObjectUrl(serverId, itemId)` → fetches authenticated cover bytes via `HttpAdapter`, caches lightweight cover files locally (e.g., `jellyfin-covers/<serverId>/<itemId>.jpg` with bounded cache / clean eviction) so browsing previously viewed libraries stays fast and crisp, returning a revocable Blob URL (with clean revocation lifecycle!).
   - **One-Tap Raw Download & Local Library Import:**
     - `downloadBook(serverId, item, { onProgress, signal })`:
       - Streams raw unmodified bytes from `GET /Items/{itemId}/Download` (never transcoded, never altered!) to a temporary app file (with progress % and cancel support).
       - Imports the downloaded file through Kanso's existing `library-service.ts` pipeline (so magic-byte format detection, SHA-256 deduplication, cover extraction, 3-tier series auto-grouping—using Jellyfin's `SeriesName`/`IndexNumber` as a clean fallback if the file lacks embedded metadata!—and background FTS5 indexing for EPUBs all work automatically!).
       - Links the resulting `books` row with `jellyfin_server_id = serverId` and `jellyfin_item_id = item.id` (single-statement update).
       - If the user downloads a book whose SHA-256 already exists locally, links the existing book to the Jellyfin item cleanly instead of creating a duplicate!
       - Cleans up temporary files on completion, error, or cancellation.
   - **Two-Mode Progress & Played Sync:**
     - **Standard Mode (Zero Server Plugins, Default):**
       - When a Jellyfin-linked book crosses into `read_status === 'finished'` (or user manually toggles Read/Unread / triggers Sync), calls `POST /Users/{userId}/PlayedItems/{itemId}` (or `DELETE` if unmarked).
       - Also fetches remote `UserData.Played` when browsing or syncing so completion badges stay accurate.
       - Network/offline failures while reading NEVER block reading or lose local SQLite progress—silently log/surface a subtle non-blocking sync status and retry cleanly on manual **"Sync Now"** or next online sync.
     - **Optional `jellyfin-plugin-bookreader` Sync Mode (Opt-In per Server):**
       - When `bookreader_plugin_enabled === 1` on a server:
         - Checks endpoint availability cleanly (`GET /books/{itemId}/progress` / `POST /books/{itemId}/progress`).
         - Syncs exact EPUB CFI / comic `page_index` + `percent` (and bookmarks if supported by the plugin endpoint) using timestamp comparison so newer local or remote progress wins cleanly without clobbering.
         - **Graceful 404 Fallback (`SPEC.md §7A`):** If the server returns `404` (plugin not installed), automatically falls back to Standard Mode and stores/shows a clear, subtle status note in server settings (never crashes or loops!).

4. **Layer 4 Navigation & Jellyfin UI (`src/pages/JellyfinPage.tsx`, `src/store/jellyfin-store.ts`, `BottomNav.tsx`)**
   - **Navigation (`BottomNav.tsx` & `ui-store.ts`):**
     - Add **Jellyfin** section (`#/jellyfin`) to `BottomNav` alongside Library, Explorer, and Settings (still hidden inside `ReaderPage`, and Back returns to Library cleanly).
   - **`JellyfinPage.tsx`:**
     - **Connect Server View (when no server connected, or "Add Server"):** Clean form for Server URL (showing an honest, calm notice if `http://` is used outside loopback), Username, Password, optional Display Name, and **Connect** button. Never logs or displays the password/token.
     - **Server Browser View:**
       - Server selector / switcher (supports multiple servers) + compact Server Settings dialog/panel (Test Connection, **Sync Now** button, opt-in **`Bookreader Plugin Sync`** toggle with clear fallback status note, Disconnect Server with confirmation).
       - Book library tabs/selector (if the Jellyfin server has multiple Book libraries) + search input + sort options.
       - Responsive cover grid/list displaying cover art, title, series/volume info, file format badge (if known from path), Jellyfin Played checkmark, and a prominent single-tap action button:
         - **Download** (shows live inline progress bar + **Cancel** while downloading)
         - **Open** (once downloaded locally—opens directly into Kanso's EPUB or Comic reader!)
       - Clean offline/unreachable error state with a **Retry** button and reminder that already-downloaded books remain 100% readable offline in **Library**.
   - **Automatic Sync Hooks:** Hook Standard Mode Played sync (and optional Bookreader plugin sync) cleanly into `progress-service.ts` / `reader-store.ts` / `comic-store.ts` on finish/close without adding any network latency to page turns or breaking offline reading.

---

### 3. Explicit Out-of-Scope Guardrails (Do NOT Implement Yet)
- Do NOT implement hardware volume-button page turns, left-edge screen brightness swipe gesture, dark-mode image dimming, customizable tap zones, reading session stats UI, or full JSON Backup/Restore yet (Slice 14).
- Do NOT embed or wrap Jellyfin's built-in web reader in an iframe/WebView (explicit Anti-Goal in `VISION.md §5`).
- Do NOT alter the locked SQLite DDL in `SPEC.md §3` (`jellyfin_servers` and `books.jellyfin_server_id` / `jellyfin_item_id` already exist!).
- Do NOT make live network calls to any external or LAN Jellyfin server during Vitest or Playwright tests (Invariant #10).
- Zero internal terminology ("Slice 13", "Phase 6", etc.) anywhere in user-facing UI.

---

### 4. Technical Pitfalls & Invariants to Guard Against
- **Token & Password Hygiene:** Verify with a unit test that neither the Jellyfin `access_token` nor the user's password EVER appears in query strings (`?api_key=`), error messages, console output, or toast text!
- **Cover Blob URL Revocation:** Every cover Blob URL created by `JellyfinPage` / `JellyfinBookCard` MUST be revoked cleanly on unmount or server switch (matching `BookCover` hygiene).
- **Offline Reading Never Blocked:** If the user is offline (e.g., on a train/flight) and finishes a Jellyfin-linked book, local SQLite progress saves instantaneously with zero UI freeze or annoying error modal; sync happens gracefully when reachable.
- **Large Comic Downloads on Android:** A 400 MB colored manga from Jellyfin MUST stream directly to disk in Kotlin (`Downloads.kt`) and then move/import without loading redundant copies into JS strings.
- **Strict 4-Layer Boundaries & Single-Statement SQLite Rule:** Zero raw `fetch()` or Capacitor calls inside React components or stores; all HTTP goes through `HttpAdapter`, all SQL goes through `jellyfin-service.ts` with single statements per `execute()`.

---

### 5. Required Test Coverage
1. **Vitest Unit & Integration Tests (`tests/unit/`):**
   - `jellyfin.test.ts`: URL normalization & plaintext HTTP warning detection, exact `Authorization: MediaBrowser ...` header formatting, endpoint URL builders, Zod validation for Auth / Views / Items / Bookreader responses (and graceful rejection of malformed payloads), secret redaction (token/password never in error text), progress timestamp conflict resolution.
   - `jellyfin-service.test.ts`: against mocked `HttpAdapter` + real SQLite:
     - `connectServer` stores token (never password), lists Book views & items, marks already-downloaded books accurately.
     - `downloadBook` downloads a synthetic EPUB and a synthetic CBZ (including a misnamed `.cbr` with ZIP bytes!) → imports into local library with `jellyfin_server_id` + `jellyfin_item_id` linked, deduplicates cleanly on re-download, cleans up temp files on cancellation or HTTP failure.
     - Standard Mode Played sync (`POST` on finish, `DELETE` on unread) + graceful offline failure without breaking local progress.
     - Optional `jellyfin-plugin-bookreader` sync: round-trip `GET`/`POST` progress sync AND **404 automatic fallback to Standard Mode** with status note!
     - `disconnectServer` removes server row without deleting local downloaded books.
   - `http-adapter.test.ts` / `native-hooks.test.ts`: headers passed through `get`, `delete`, `getBytes`, `downloadToAppFile`; Android 17 `requestLocalNetworkAccess` triggered for LAN hosts and skipped for public hosts.
2. **Playwright Web E2E Tests (`tests/e2e/jellyfin.spec.ts` — dev server AND production bundle):**
   - Uses Playwright `page.route` mocking a local Jellyfin server (100% offline, zero external traffic) serving synthetic Book libraries, real synthetic PNG cover art, a synthetic EPUB3, and a synthetic CBZ comic:
     - Navigate to **Jellyfin** via `BottomNav`, log in with Server URL + username + password → verify server connects and displays Book libraries & covers cleanly (and verify `Authorization: MediaBrowser ...` header was sent and NO token appeared in any URL!).
     - Search server items, click **Download** on both the synthetic EPUB and synthetic CBZ → verify progress + transition to **Open** → click **Open** → verify both open cleanly in Kanso's EPUB and Comic readers and appear in **Library**!
     - Reach the end of the downloaded book → verify Standard Mode `POST /Users/{id}/PlayedItems/{itemId}` fires cleanly.
     - Enable **Bookreader Plugin Sync** toggle → test both a working mocked `/books/{id}/progress` sync AND a mocked `404` response confirming automatic graceful fallback to Standard Mode with clear UI notice!
     - Reload the page → verify the connected server persists without re-entering credentials → disconnect server and confirm downloaded books remain intact in Library.
   - Zero console warnings/errors and zero unmocked outside requests.

---

### 6. Workflow & Definition of Done (Mandatory)
1. **Plan Mode First:** Present a concrete implementation plan detailing `HttpAdapter` / `Downloads.kt` header extensions, authenticated cover caching & Blob URL lifecycle, raw download → `library-service.ts` linking & dedup, Standard + Bookreader sync modes, `JellyfinPage` UX, files to create/modify, and tests. **WAIT for my explicit approval before editing any files.**
2. **Immediate `devlog/` Recording:** Immediately after plan approval, save:
   - `devlog/phase-6/slice-13/prompt.md` (this prompt verbatim)
   - `devlog/phase-6/slice-13/plan.md` (the confirmed implementation plan)
3. **Living Documentation Updates:**
   - Update `docs/CODEBASE_MAP.md` (keep <= 300 lines!).
   - Create `docs/modules/jellyfin.md` documenting the Jellyfin REST client, auth header/secret hygiene, cover caching, raw download streaming, Standard Played sync, and `jellyfin-plugin-bookreader` 404 fallback.
   - Update `docs/modules/android-native.md` (authenticated `Downloads.kt` headers & LAN local-network notes), `docs/DECISIONS.md` (close the Jellyfin open point & record any new decisions), `SPEC.md` (§4/§5 updates), `ARCHITECTURE.md` file tree, and `README.md`.
4. **Verification:**
   - Run `./kanso test` (typecheck, lint, Vitest, Playwright on dev + prod bundle — all passing, zero skipped/weakened tests).
   - Run `pnpm build`.
   - **Mandatory Android Build + R8 Check** (since Kotlin `Downloads.kt` / `KansoNativePlugin.kt` changed): Run `./kanso apk` and verify a release R8 `dexdump` check retains all plugin methods.
5. **Handoff, Git & CI Verification via `gh` (Mandatory):**
   - Write `devlog/phase-6/slice-13/done.md` and mirror **"What Was Built & How to Run / Verify"** in chat.
   - Create **ONE** clean SSH-signed Conventional Commit on `main` (`feat(slice-13): ...`, no `Signed-off-by:` or `Co-Authored-By:` trailers) and push via SSH to `origin main`.
   - **CI Verification via `gh`:** After pushing, find and watch the GitHub Actions run for the pushed commit (`gh run list --commit "$(git rev-parse HEAD)" --limit 1`, then `gh run watch <run-id> --exit-status`). Confirm all jobs and JUnit check runs pass before reporting completion. If any job fails, inspect it with `gh run view <run-id> --log-failed`, fix the root cause cleanly without weakening tests, update `done.md`, commit (`fix(slice-13): ...`), push, and re-watch until green. Never run `gh auth token` or print credentials.
