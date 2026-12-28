### Context & Access Gate (Required First Step)
Before planning anything, verify that you have full, active access to the **Kanso Phone Ebook Reader** notebook, specifically:
- Root specs: `AGENTS.md`, `VISION.md`, `ARCHITECTURE.md`, `SPEC.md`
- Project chats: `"Ebook Reader App Vision"` and `"Kanso Project Foundation"` (plus `"Android SDK Setup"` if relevant)

Briefly confirm the sources you can see and list the exact Slice numbers and titles for **Phase [PHASE #]** from `ARCHITECTURE.md`. If any required source is missing, incomplete, or inaccessible, **abort immediately**, list what you can and cannot see, and do not guess or proceed.

---

### Task: Plan Phase [PHASE #] in Full Detail
Plan out **Phase [PHASE #]** for **Kanso** and produce complete, copy-paste-ready kickoff prompts for **Claude Code** for every slice in this phase.

Prioritize **strict spec compliance, zero dropped features, zero broken invariants, and top code/UX quality**.

For **each slice** in Phase [PHASE #], provide:

1. **Claude Code Model & Effort Recommendation**
   - Pick from:
     - **Models:** `"Opus 5.6"`, `"Sonnet 5.6"`, `"Fable 5.2"` *(only with AI credits — use sparingly)*, `"Haiku 5.5"`, `"opusplan"`
     - **Effort:** `"low"`, `"medium"`, `"high"`, `"xhigh"`, `"max"`
   - Briefly justify the pick in 1 line (e.g., architectural complexity, native Kotlin/Capacitor work, WASM workers, or UI polish).

2. **Complete, Self-Contained Claude Code Slice Prompt** *(wrapped in a clean four-backtick code block so nested backticks never break it)* that includes:
   - **Exact Scope & Out-of-Scope Boundaries:** Every deliverable required for this slice from `ARCHITECTURE.md`, `VISION.md`, and `SPEC.md`, plus explicit "Do NOT implement yet" guardrails to prevent scope creep.
   - **Mandatory Pre-Read List:** Exact root specs (`AGENTS.md`, `VISION.md`, `ARCHITECTURE.md`, `SPEC.md`) and live docs (`docs/CODEBASE_MAP.md`, `docs/DECISIONS.md`, relevant `docs/modules/*.md`) to read first (reminding Claude Code not to waste context reading past `devlog/` folders).
   - **Technical Contracts & Non-Negotiable Invariants:** Exact SQLite tables/rules (including the single-statement `execute()` rule), `PlatformAdapter` / `KansoNativePlugin` contracts, 4-layer boundaries, Web + Android graceful degradation, zero internal slice/phase leakage in user-facing UI, and every slice-specific pitfall or edge case to guard against.
   - **Required Test Coverage:** Specific offline, deterministic unit/integration tests (Vitest) and web E2E tests (Playwright) using programmatic synthetic fixtures covering all acceptance criteria and failure modes for this slice.
   - **Strict Workflow & Definition of Done Instructions:**
     - Enter **Plan Mode first**: present a concrete implementation plan and wait for my approval before modifying any files.
     - Upon plan approval, save `devlog/phase-<P>/slice-<SS>/prompt.md` (verbatim) and `devlog/phase-<P>/slice-<SS>/plan.md`.
     - Update `docs/CODEBASE_MAP.md`, the relevant `docs/modules/*.md`, `docs/DECISIONS.md` (if any non-obvious decisions/workarounds are made), `README.md`, and `./kanso` (if CLI behavior changes).
     - Run `./kanso test` and `pnpm build` (and `./kanso apk` if this is Slice 01, touches `android/` or Capacitor plugins/config, or closes the Phase), fixing all failures without weakening tests.
     - Write `devlog/phase-<P>/slice-<SS>/done.md`, mirror the End-of-Slice Handoff Report in chat, create ONE clean SSH-signed Conventional Commit on `main`, and push via SSH to `origin main`.
     - **CI Verification via `gh`:** After pushing, use `gh` to find and watch the GitHub Actions run for the pushed commit (`gh run list --commit "$(git rev-parse HEAD)" --limit 1`, then `gh run watch <run-id> --exit-status`). Confirm all jobs and JUnit check runs pass before reporting completion. If any job fails, inspect it with `gh run view <run-id> --log-failed`, fix the root cause cleanly without weakening tests, update `done.md`, commit (`fix(slice-<SS>): ...`), push, and re-watch until green. Never run `gh auth token` or print credentials.

3. **Prerequisites, Sample Files & Manual Testing Prep (For Me)**
   - At the end of the response, tell me whether any sample files (e.g., real Japanese vertical EPUB, colored CBR/RAR5 manga, custom `.ttf`/`.otf` font, dictionary DB), running services (e.g., Jellyfin server), or device prep (Pixel 10 Pro connected via USB/ADB) would be useful during or after Phase [PHASE #]—and specify **what**, **how**, and **where** to provide or test them.

---

### Current Context Notes
- `gh` (GitHub CLI) is installed and authenticated locally; Claude Code should use `gh run watch` after every push to verify GitHub Actions turns green before finishing.
- Claude Code currently has generous usage available (including a 2x usage bonus event), so prefer stronger models/higher effort wherever it improves architectural precision or prevents rework.
