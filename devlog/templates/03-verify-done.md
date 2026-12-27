### Context & Access Gate (Required First Step)
Before reviewing, verify that you have full, active access to the **Kanso Phone Ebook Reader** notebook, specifically:
- Root specs: `AGENTS.md`, `VISION.md`, `ARCHITECTURE.md`, `SPEC.md`
- Project chats: `"Ebook Reader App Vision"`, `"Kanso Project Foundation"`, and `"Kanso Phase Planning"`

Briefly confirm the sources you can see and state the official title/scope of **Phase [PHASE #], Slice [SLICE ##]**. If any required source is missing or inaccessible, **abort immediately** and tell me what you can and cannot see.

---

### Task: Verify Completed Implementation for Phase [PHASE #], Slice [SLICE ##]

=== BEGIN done.md ===
[PASTE devlog/phase-[PHASE #]/slice-[SLICE ##]/done.md HERE]
=== END done.md ===

=== OPTIONAL: EXTRA CHAT NOTES, WARNINGS, OR ERRORS ===
[LEAVE BLANK OR PASTE ANY EXTRA WARNINGS / SKIPPED STEPS / TERMINAL OUTPUT FROM CLAUDE CODE'S CHAT]
=== END OPTIONAL NOTES ===

Audit this completed slice against the confirmed plan, the Phase [PHASE #], Slice [SLICE ##] prompt in `"Kanso Phase Planning"`, `SPEC.md` acceptance criteria, `VISION.md`, and `AGENTS.md`.

Check specifically for:
1. **Acceptance Criteria & Completeness:** Was every required feature, file, and edge case genuinely delivered (no unannounced stubs, TODO shortcuts, or silently omitted requirements)?
2. **Verification & Test Integrity:** Did `./kanso test` (`tsc --noEmit`, ESLint, Vitest unit/integration, Playwright E2E) and `pnpm build` pass cleanly with zero skipped/weakened tests? If this slice is Slice 01, touched `android/`/Capacitor, or ended a Phase, did `./kanso apk` succeed and produce `dist-apk/kanso-debug.apk`?
3. **Docs, `devlog/`, & Git Hygiene:** Were `devlog/phase-[PHASE #]/slice-[SLICE ##]/{prompt.md,plan.md,done.md}`, `docs/CODEBASE_MAP.md`, relevant `docs/modules/*.md`, `docs/DECISIONS.md` (if needed), and `README.md` updated? Was there a single clean SSH-signed Conventional Commit on `main` pushed to `origin main`?
4. **Red Flags:** Flag any subtle concerns worth double-checking (e.g., potential layer violations, browser-only assumptions that could break on Android 17, missing CI checks, or leftover artifacts).

---

### Required Output Format
1. **Verdict:** Either **PASS — READY FOR NEXT SLICE** or **FIXES REQUIRED BEFORE MOVING ON**.
2. **Issues & Follow-Up Prompt (only if needed):** List every issue clearly and provide one ready-to-paste follow-up prompt for Claude Code to fix them, re-run verification, update `done.md`, commit cleanly (`fix(slice-[SLICE ##]): ...`), and push.
3. **My Manual Checks & To-Dos:** Give me a short, concrete checklist of anything I should manually run or verify now—including exact `./kanso` commands (compatible with `fish` on CachyOS), whether this is a good checkpoint to test on my Pixel 10 Pro (`./kanso phone` or `./kanso apk --install`), and whether I should verify the GitHub Actions CI/JUnit checkmark on the pushed commit.
