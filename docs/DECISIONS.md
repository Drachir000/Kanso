# Decisions

Non-obvious choices and their reasons. Check here before "fixing" something that looks odd.

## 001: SQLCipher on Android, for FTS5 only

**Context.** The schema needs FTS5 with the `trigram` tokenizer. Android 17's SQLite (3.50.6, checked
on a Pixel 10 Pro) is built without FTS5, so the first migration fails with fast-sql's default mode.

**Decision.** Open the database in fast-sql's `encrypted` mode with
`net.zetetic:sqlcipher-android`, which bundles a SQLite that has FTS5. The key is a constant.

**Consequences.**

- About 1 MB of native code per CPU architecture.
- `kanso.db` can only be opened with SQLCipher and the key from `android-db.ts`.
- This is not protection for secrets. The app sandbox is.
- Keep the SQLCipher version equal to the one fast-sql compiles against (its `build.gradle`).

**Rejected.** Patching fast-sql to bundle plain SQLite (must be redone on every update). A different
schema on Android (breaks the schema lock).

## 002: sqlite-wasm directly on the web, with the SAH pool VFS

**Context.** fast-sql has a web mode, but it is built on SQLite's Worker1 API, which the SQLite
authors have deprecated and advise against. It also pins sqlite-wasm 3.53, which lacks
`preserveOnInitFailure`.

**Decision.** Use `@sqlite.org/sqlite-wasm` in our own worker with the `opfs-sahpool` VFS.

**Consequences.**

- FTS5 with `trigram` is included. Unit tests run the same engine in memory.
- Fastest OPFS option according to SQLite's documentation.
- One tab at a time. WAL requires exclusive locking on the web anyway, so other VFSes would have the
  same limit.
- A pnpm override gives fast-sql the same sqlite-wasm version, so only one WASM file is bundled.

## 003: No COOP/COEP headers

The SAH pool does not need them. Leaving them out also avoids `require-corp`, which would block
images from other servers, such as Jellyfin covers. Do not add them without a concrete need.

## 004: Kotlin without a Kotlin Gradle plugin

Android Gradle Plugin 9 compiles Kotlin itself. Applying `kotlin-android` in addition breaks the
build. `KansoNativePlugin.kt` sits next to `MainActivity.java`, and `MainActivity` registers it
before `super.onCreate()`, because Capacitor only discovers plugins from npm packages by itself.

## 005: `./kanso phone` does not use `cap run --url`

That command temporarily edits the tracked `AndroidManifest.xml`, which stays modified if it is
interrupted. Instead, `capacitor.config.ts` reads `KANSO_LIVE_RELOAD_URL`, which only affects a
git-ignored file. `./kanso apk` syncs again and refuses to package a live-reload address.

`adb reverse` makes the dev server reachable as `localhost` on the phone. That needs neither Wi-Fi
nor Android 17's local network permission.

## 006: Services between UI and adapters

Layers may not be skipped, so the UI cannot call adapters. `app-startup.ts` and `settings-service.ts`
exist for that reason and own everything the UI needs from the database so far.

## 007: `@capacitor/app` for the Back gesture

Without it, Back closes the app even from Settings. With it but without a listener, Back does nothing
on the first page. `android-back-button.ts` handles both cases.

## Open points for later work

- **Search**: see "known traps" in [modules/database.md](modules/database.md).
- **Jellyfin on the local network**: apps targeting Android 17 must declare and request
  `ACCESS_LOCAL_NETWORK` at runtime. Plain HTTP servers also need an exception in
  `network_security_config.xml`.
- **System bar icons** follow the system theme, not Kanso's. A black theme on a phone in light mode
  shows dark icons on black. `NativeHooksAdapter` has no method for this yet.
