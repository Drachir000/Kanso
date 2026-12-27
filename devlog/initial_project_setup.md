First, please confirm you have full and detailed access to the “Ebook Reader App Vision” Chat in this (“Phone Ebook Reader” as of right now) Gemini Notebook. In it, we discussed the overall vision and plan for this project, what to include, the technical stack, etc. If you cannot access it, or feel that you lack context on it for some reason, please abort immediately and explain what you can and cannot see to me.

Now, next, we create the Projects foundation, and the basis on which we later build the actual APP.

First, please come up with a name for the APP; it doesn’t need to be anything fancy, but I’m still undecided on whether I will publish it or at least make it publicly available once it’s done, so we might as well stay professional (I will only publish it if it doesn’t take too much effort, cost me anything, create some responsibility, etc. I am certainly no saint, but if I can publish it without any hassle (perhaps even to the Play Store? I don’t know how that works or what is necessary; this isn’t a priority, but if it’s free and without effort…), then why not give others the option to use it too?)

Next, we plan the core documents for the Project root (`AGENTS.md`, `VISION.md`, `ARCHITECTURE.md`, and `SPEC.md` are the ones I used so far; if you decide a different schema is better, feel free to change/update/rearrange; otherwise we’ll stick with this).

The `AGENTS.md` is the file that gets read by every coding agent every time and contains some overall rules, procedures, and limits for the project. So far I’ve always given you the file I used (or still use) in the last Project and then let you modify and migrate it to the current one and sometimes added some things to it. So, here is the one from last time:

```
# Project Rules & Agent Operating Manual (MuxForge)

## Documentation Map (Read Before Coding)
- **`VISION.md`**: Product rationale, user environment, pain points solved, UX philosophy, signature features, and 5-phase / 12-slice roadmap. Read before designing UI flows, batch semantics, or new features.
- **`ARCHITECTURE.md`**: 4-layer module boundaries, directory tree, dependency rules, subprocess/streaming architecture, and core data flows. Read before creating modules, routes, or cross-layer imports.
- **`SPEC.md`**: Locked SQLite schema, API contracts, Pydantic schemas, external CLI invocation specs (`mkvmerge`, `mkvpropedit`, `mkvextract`, `ffmpeg`, `alass`), and slice-by-slice acceptance criteria. Read before every schema, API, or adapter change.
- **Schema Lock**: The SQLite schema in `SPEC.md` §4 is locked. Never alter tables, columns, or constraints without updating `SPEC.md` first, writing a clean Alembic migration, and updating tests.

## Locked Stack & Target Environment
- **Host Target**: Linux x86_64 (CachyOS / Arch-based, KDE Plasma Wayland, `fish` shell, Ryzen 9 9900X, NVIDIA RTX 5090 CUDA 13.5).
- **Backend (`backend/`)**: Python 3.14+ managed via `uv` (`ruff`, `pyright` / `mypy --strict`, `pytest`), FastAPI, Pydantic v2, SQLAlchemy 2.0 + Alembic, SQLite (WAL mode + `PRAGMA foreign_keys = ON`), `httpx`, `pysubs2`, `anitopy`, `guessit`.
- **Frontend (`frontend/`)**: TypeScript (`strict: true`), React 19 + Vite, Tailwind CSS + shadcn/ui, TanStack Query, Zustand, `jassub` (`libass` WASM + WebGL for ASS/SSA rendering), Zod, Vitest, Playwright.
- **Native Media Tooling (System PATH / Optional Sidecars)**:
  - Required: `mkvmerge`, `mkvpropedit`, `mkvextract` (MKVToolNix), `ffmpeg`, `ffprobe`.
  - Optional (graceful degradation): `alass` / `alass-cli`, `ffsubsync`, `faster-whisper` (CUDA), Jellyfin HTTP API.
- **Single Runtime Data Directory**: All app state (`muxforge.db`, `staging/`, `proxy_cache/`, `snapshots/`, `exports/`, `logs/`, `id_maps/`) lives under `MUXFORGE_DATA_DIR` (env var; defaults to `./data`).

## Non-Negotiable Domain & Architectural Invariants
- **Strict 4-Layer Boundaries**: Respect `ARCHITECTURE.md` §2. Pure domain logic (`backend/app/core/` — episode pairing, semantic rule compilation, chapter XML/OGM serialization, subtitle static QA scoring, command-plan builders) must never invoke subprocesses, touch the network, or import FastAPI/SQLAlchemy.
- **Never Silently Mutate or Overwrite Source Media**:
  - Full remuxing, cutting, and batch processing MUST write to a separate output path (or atomic temp file `.muxforge.tmp` → rename) and NEVER overwrite an existing input file unless the user explicitly enables overwrite with confirmation.
  - In-place `mkvpropedit` edits (chapters, track flags/names, segment title) MUST first save an automatic rollback snapshot (original header JSON + chapters XML) in `MUXFORGE_DATA_DIR/snapshots/` and display an explicit, unmistakable Save button + result banner.
- **Track ID Truth Comes Strictly from `mkvmerge -J`**: Never parse `mkvinfo` output to determine track IDs for `mkvmerge` or `mkvextract`. Always use `mkvmerge -J <file>` JSON identification output and pass mux jobs via `@options.json` files to guarantee safe Unicode/path escaping.
- **Semantic Batch Mirroring (No Blind Index Copying)**: Batch recipes MUST resolve tracks per episode using semantic matchers (track type, language, codec, flags, title regex, with explicit fallback order) and ALWAYS run a dry-run Preflight Validation Matrix flagging duration mismatches, missing tracks, or missing `.ass` fonts before executing.
- **Zero Internal Leakage in User-Facing UI**:
  - **NEVER** render Slice names, Phase names, `SPEC.md` section references, internal milestone IDs, or developer placeholders (e.g., `"Slice 3"`, `"Phase 2"`, `"SPEC §5.2"`, `"Implemented in S4"`) anywhere in user-facing UI text, page titles, buttons, tooltips, empty states, or toast messages.
  - **DO** write concise, helpful code comments (`# ...` / `// ...`) inside source files referencing slice scope, architectural invariants, or deliberate `TODO`s—these help future sessions retain context without cluttering the user experience.
- **Pluggable Adapters & Graceful Degradation**: Wrap every external CLI (`mkvtoolnix`, `ffmpeg`, `alass`, `ffsubsync`) and remote API (`jimaku`, `subdl`, `opensubtitles`, `anilist`, `tmdb`, `aniskip`, `jellyfin`, `whisper`) behind strict Python `Protocol` interfaces in `backend/app/adapters/`. Missing optional binaries or API keys must surface cleanly in the Environment Doctor and disable only the dependent feature—never crash core workflows.
- **Contract Single Source of Truth**: Pydantic v2 schemas in `backend/app/schemas/` define all API contracts. Keep `frontend/src/types/api.ts` synchronized with OpenAPI schemas and validate forms with Zod.
- **Visual Aesthetic & Ergonomics**: Crisp dark studio UI, `tabular-nums` for all timecodes (`HH:MM:SS.mmm`), bitrates, file sizes, durations, and offsets, clear status badges (green/amber/red), explicit Save/Export actions (never hidden shortcuts), and keyboard-first timeline ergonomics (hotkeys documented in an in-app cheat sheet).
- **Local-First Filesystem Security**: Bind backend to `127.0.0.1` by default (opt-in LAN binding via `MUXFORGE_HOST`). Never expose raw filesystem paths via static file mounts. Serve media streams, extracted fonts, and thumbnails strictly through validated media-ID endpoints with canonical path containment checks (`Path.resolve()`). Allow user-configured media root directories in settings so accidental system-path browsing is prevented.
- **Offline, Deterministic Tests**: Automated tests (`pytest`, `vitest`, `playwright`) must NEVER call live internet APIs (Jimaku, SubDL, OpenSubtitles, AniList, TMDB, AniSkip) or require multi-GB real movies. Use small synthetic fixtures (generated tiny MKVs/SRTs/ASS files or mocked CLI/HTTP adapters).

## Agent Workflow & Quota Discipline
- **Respect Slice Boundaries**: Implement strictly ONE vertical slice at a time per `SPEC.md` §8. Do not prematurely scaffold future slices or perform unrelated refactors.
- **Plan Before Editing**: For any change touching more than 3 files, the SQLite schema, `mkvmerge` command generation, or batch matching logic, present a concise plan (files to touch + invariants affected) before modifying code.
- **Definition of Done**: Before declaring any slice or task finished:
  1. Backend: run `uv run ruff check .`, `uv run pyright` (or `mypy`), and `uv run pytest`.
  2. Frontend: run `npm run typecheck` (`tsc --noEmit`) and `npm run test` (`vitest run`), plus Playwright smoke/E2E tests when routes or interactive flows change.
  3. Fix all test failures, lint errors, type errors, and browser console errors before reporting completion.
- **Test Integrity**: Never weaken, skip, `xfail`, or delete assertions to force green tests.
- **Git Hygiene**: Commit after every completed slice with a clear message (e.g., `feat(slice-2): single-file track studio, mkvpropedit header edits, and remux queue`). Never commit `.venv/`, `node_modules/`, `frontend/dist/`, `data/` (`MUXFORGE_DATA_DIR`), `*.db`, `*.mkv`, `*.mp4`, `*.srt`, `*.ass`, API keys (`.env`), or ML weights.

## Mandatory End-of-Slice Handoff Report
Every time you finish a slice, you MUST end your response with a concise, actionable **"What Was Built & How to Run / Access"** section containing:
1. **What Was Created / Changed**: Exact new/updated features and key files created (grouped cleanly by backend/frontend).
2. **How to Start / Run**: Exact commands to install any new dependencies, run migrations (if any), and launch backend + frontend (compatible with `fish` shell on CachyOS, using `uv` and `npm`).
3. **How to Access & Verify**: Exact URL/port (`http://127.0.0.1:5173` etc.) and a concrete 3–5 step manual walkthrough the user can run immediately to test the newly delivered functionality.
```

Take inspiration from it when creating the one for this project, but there are also some things I want to add this time (more on those below).

The `VISION.md` contains a comprehensive and detailed explanation of my idea and vision for this project, what I want to achieve with it, and what features I want, etc. So that the AI never loses track of the goal and can make better decisions/suggestions based on what I actually want. I have no specific format or the like; just don’t cut any corners; every detail you leave out might get misinterpreted later on (this goes for all files here, though).

The `ARCHITECTURE.md` focuses mainly on the folder, feature, etc. structure of the project. Where what belongs, and so on. It also records a detailed implementation plan (Phases (if the project is big enough to warrant splitting into different phases in addition to slices), Slices and their order and exact content). The actual technical spec belongs in the next one though:

The `SPEC.md` records the technical stack, tools/programming-langauges/etc. to use, and everything connected with that. Don’t be too vague here either.

As for general procedure, etc. I want to improve/change this time (please update, improve, and add to the files as and where necessary). I have quite a few ideas this time:

* I publish my git repositories on GitHub (using GitHub Desktop for CachyOS) (or rather link them, since so far most of them are private). If the AI could also push, after committing the final slice, that would be great. That said, it might need an access token, something I don’t want to end up in any internet traffic logs, or even just Claude's logs, memories, etc., which I might not notice or even be able to see/remove. IF it’s possible, please include it in the AGENTS.md and tell me how to set up the token on GitHub and git/claude so the actual token never gets exposed.  
* I want to properly keep track of Prompts, Plans, and Summaries, so in the last project I created a “Prompts/” folder in my project root and started keeping md files for some recurring prompt templates, every slice prompt, plan, and the final response of the AI per slice in them. Here is the folder tree I used (although, now that I think of it, “Prompts/” might not be the best name for it anymore):  
  prompts/  
  ├── initial\_plan.txt  
  ├── Phase 1  
  │   ├── Slice 1  
  │   │   ├── done.md  
  │   │   ├── plan.md  
  │   │   └── prompt.md  
  │   ├── Slice 2  
  │   │   ├── done.md  
  │   │   ├── plan.md  
  │   │   └── prompt.md  
  \[...\]  
  ├── template\_phase\_plan  
  ├── template\_slice\_done\_confirmation  
  └── template\_slice\_plan\_confirmation  
  So far, I’ve done all of that by hand, so it would be a great help if the AI could do it automatically for me, too. The Initial Prompt and Plan can be written to file at the start of the implementation (after the plan was confirmed), since they won’t change from then on and are still fresh in the context at that point. As for the done.md, perhaps it would be good to have the AI write a short end-of-slice summary/walkthrough including what changes were made, what was implemented, how to run, how to test, how to compile/package, etc., instead.  
* An optional addition: Commit signing. If possible, as long as it’s easy and secure enough to do, why not? Please include it and guide me through the setup (since it’s been a while since I last created a key and the setup for the AI to use it might even differ a bit); otherwise, just leave it out.  
* Fixed git and commit structure. I would prefer if everything stays nicely ordered and in the same format. In the past, the coding agents would sometimes create extra branches and sometimes operate on master; furthermore, the format of their commit messages, if they sign off, etc., would change. I actually don’t have a clear preference as to how exactly it should be done, but if you could set up one format/code of conduct for git, etc., and have it always follow that, so my repository is less of a mess at the end, please.  
* I’ve heard that optimizing the context can improve code quality and prevent issues, so could you perhaps (as long as what I’m proposing is actually helpful and doesn’t harm in any way) have the AI agents create and maintain a comprehensive and structured docs folder with MDs containing every file, method, feature, etc., so it can easily navigate, understand, and find everything, even when the context resets between sessions/slices? I know that GitHub has a Wiki feature, if it’s possible, and as long as it’s not too difficult or too much work, and as long as it’s compatible with the ideal structure anyway, we can maybe use it for that too? Still, that’s only an optional suggestion; the priority here is helping the coding agents and improving the quality.  
* While we’re at it, why not have the coding agents create and maintain a`README.md`, including a project description, overview, explanation, and instructions to run/compile/package/install/update/etc. Whatever else might be useful.  
* In the past, I’ve somehow got GitHub to do and show JUnit tests per commit (I wouldn’t even know how to recreate that today). I know that doing extensive testing is already part of the Project rules (In my last project, it just did over 500 tests of only one kind after only Slice 7). If it’s possible, feasible, and not too much work/effort and doesn’t cause issues, could we perhaps somehow attach the test results to the commits, so they are shown in GitHub as well? (Again, if there is anything I need to do other than you adding those instructions for the coding agents, please guide me through it in your response, and also, once again; if it isn’t possible feasible, or worth it, or would otherwise cause harm, just don’t include it and shortly tell me so. This goes for all suggestions)  
* Last time, I already told the AI to give me instructions on how to run and test the new version of the app. However, this time I want to slightly improve upon it, since it had me run multiple commands in two different terminals each time, just to launch it. Perhaps have it create and maintain one script/programm/etc. to start everything properly? Also, if there is something to compile/package/etc. please either have it do so at the end of the Slice and point me to the result, or have it give me instructions on how to do it myself. If the AI does it itself, it might automatically detect and fix any issues/errors that might occur, so right now that sounds rather good to me. I might want to test the app on my phone from time to time as well (probably not after every slice, but I don’t want to build an entire comprehensive app, only to THEN discover it doesn’t actually work/look good on my phone).

Now, with all of that done, what I actually want you to do:

* Familiarize yourself with the full plan and vision for this project from the “Ebook Reader App Vision” Chat  
* Plan out the files for the root directory of the Project (I will put a folder with the Project name you come up with here: `/home/mrab/Documents/Vibecoding/`).  
* Research, think about, and plan out my improvement suggestions, and then add them to the files.  
* Finally, I want you to send me each file in a code block, so I can easily copy them. Be careful not to accidentally end the code block too soon (It happened in the past).  
* Also send me detailed guides to everything else I need to do and set up, both in general and for the new suggestions I made if you ended up implementing them.  
* Do NOT create any actual prompts for Slices, etc. I will explicitly prompt you to do that later.  
* Also, either include it in the first slice, or better yet, also create a comprehensive `.gitignore` file for this project.
