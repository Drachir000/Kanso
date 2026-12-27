### Context & Access Gate (Required First Step)
Before reviewing, verify that you have full, active access to the **Kanso Phone Ebook Reader** notebook, specifically:
- Root specs: `AGENTS.md`, `VISION.md`, `ARCHITECTURE.md`, `SPEC.md`
- Project chats: `"Ebook Reader App Vision"`, `"Kanso Project Foundation"`, and `"Kanso Phase Planning"`

Briefly confirm the sources you can see and state the official title/scope of **Phase [PHASE #], Slice [SLICE ##]**. If any required source is missing or inaccessible, **abort immediately** and tell me what you can and cannot see.

---

### Task: Audit Claude Code's Implementation Plan for Phase [PHASE #], Slice [SLICE ##]

=== BEGIN CLAUDE CODE PLAN ===
[PASTE CLAUDE CODE'S COMPLETE PLAN HERE]
=== END CLAUDE CODE PLAN ===

Review this plan thoroughly against `VISION.md`, `ARCHITECTURE.md`, `SPEC.md`, `AGENTS.md`, and the Phase [PHASE #], Slice [SLICE ##] prompt in `"Kanso Phase Planning"`.

Check specifically for:
1. **Scope & Feature Completeness:** Are all slice deliverables and `SPEC.md` acceptance criteria covered? Is there unwanted scope creep into future slices?
2. **Architecture, Schema & Contracts:** Does it strictly follow the 4-layer dependency boundaries, locked SQLite DDL & single-statement `execute()` rule, `PlatformAdapter` interfaces, `KansoNativePlugin` contract, and Capacitor 9 / Android 17 requirements?
3. **Domain Invariants & Subtle Traps:** Check relevant invariants (magic-byte sniffing, comic Blob URL revocation, zero UI chrome on images/lightbox, lossless raw-byte export, on-demand-only kanji hints, strict spoiler guard, zero internal slice/phase strings in UI, Web + Android graceful degradation, offline synthetic tests).
4. **Operational & DoD Steps:** Does the plan include `devlog/phase-[PHASE #]/slice-[SLICE ##]/{prompt.md,plan.md,done.md}`, living docs (`docs/` + `README.md`), required unit/E2E tests, `./kanso apk` (if required for this slice), and a single SSH-signed Conventional Commit + push on `main`?

---

### Required Output Format
Start with one clear verdict:
- **ACCEPT AS-IS** — The plan is rock-solid with zero meaningful gaps. Explicitly tell me I can approve it with one click (no reply prompt needed).
- **APPROVE WITH MINOR ADJUSTMENTS** — The plan is sound, with only small tweaks/reminders needed. List the tweaks concisely and give me one ready-to-paste go-ahead prompt for Claude Code (including the reminder to save `prompt.md` and `plan.md` in `devlog/` before editing code).
- **REVISE BEFORE CODING** — There is a real error, missing requirement, or invariant violation. List each issue clearly (with exact spec reference) and give me one ready-to-paste correction prompt instructing Claude Code to update its plan before modifying any files.
