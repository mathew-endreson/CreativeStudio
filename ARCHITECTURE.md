# CreativeStudio: architecture

(The product was BluxTech Studio until 2026-11-28; identifiers, folders and module names keep that name.)

```
┌────────────────────────── Windows desktop application ──────────────────────────┐
│  Tauri 2 shell (desktop/src-tauri, Rust)                                        │
│    starts the engine from <resources>, reads BLUXTECH_READY {port, token},      │
│    opens the window on http://127.0.0.1:<port>/boot/<token>, kills it on exit   │
│                                                                                 │
│  UI (desktop/src, React + TypeScript, served BY the engine)                     │
│    Login · Activate · Setup · Projects · Analysis · Possible ads ·              │
│    Build & results · Timeline editor (desktop/src/edit) · Fresh edit ·          │
│    Library · Settings · Jobs                                                    │
├──────────────────────────── local AI engine ────────────────────────────────────┤
│  engine/bluxtech_engine (Python 3.12, FastAPI, 127.0.0.1 only)                  │
│    security.py   boot token -> HttpOnly cookie; /api and /media need it          │
│    jobs.py       SQLite job queue: heavy (1) · claude (2, one per product) ·     │
│                  light (3); live logs over SSE; cancel kills the process tree    │
│    stages.py     the judgment steps = prompt template + output file + schema     │
│      analyze · amend · propose (from Camel Studio)                               │
│      graphics · fix · revise · fresh (stages_more.py)                            │
│    claude_runner  `cli`: claude.exe -p --output-format stream-json (own login)   │
│    agent_runner   `sdk`: Claude Agent SDK (bundled runtime) + API key (DPAPI)    │
│    products.py / fresh.py   products from a folder, build queue, results,        │
│                             fresh edits (one footage -> one ad)                  │
│    timeline.py   one ad edited by hand: clips -> mixes.json, pictures ->         │
│                  beats_<mid>.json (source time), rebuild without Claude;         │
│                  the ad's document (project.json) and the edit commands          │
│    edit_ops.py   the editor's moves as pure functions (trim, split, cut out,     │
│                  pictures): the edit endpoint and the skill's studio_edit.py     │
│    license.py · settings.py · environment.py                                     │
├──────────────────────────── media engine ───────────────────────────────────────┤
│  .claude/skills/bluxstudio-skill/scripts  (the skill: the only place with style rules) │
│    batch.py prepare/transcribe/scan/cut/build/check/render · new_project.py ·    │
│    transcribe.py (faster-whisper) · asset_lib.py (GPT library) · finalize.py    │
│  FFmpeg/FFprobe · HyperFrames (Node, Chrome) · Whisper · u2net matte             │
├──────────────────────────── local storage ──────────────────────────────────────┤
│  workspace (Documents\CreativeStudio, or the project root in dev; a            │
│    Documents\BluxTech Studio from 0.1.8 or earlier is renamed on first start)  │
│    _hyperframes/<slug>_src  product batch: product.json, analysis.json,          │
│                             proposals.json, mixes.json, beats_<slug>_src.json    │
│    _hyperframes/<mix id>    one HyperFrames project per ad (+ .work reports)     │
│    _hyperframes/<slug>      a fresh edit (.work/fresh.json marker)               │
│    <product>/Ads            the finished MP4s                                    │
│  %LOCALAPPDATA%\com.bluxtech.studio\engine   engine.db (settings, license, device │
│    (dev: %LOCALAPPDATA%\BluxTech Studio)     id, sealed API key) · studio.db (jobs,│
│                                              logs) · thumbs                       │
└─────────────────────────────────────────────────────────────────────────────────┘
                 │ HTTPS                                   │ HTTPS
   ┌─────────────┴──────────────┐             ┌────────────┴─────────────┐
   │ Supabase                    │             │ Claude service            │
   │  Auth (email + password)    │             │  model inference only     │
   │  Postgres licenses,         │             │  (API key, or the owner's │
   │   license_devices (RLS)     │             │   Claude Code login)      │
   │  Edge Function `license`:   │             └───────────────────────────┘
   │   activate/check/deactivate │
   │  (RS256 license token)      │
   └─────────────────────────────┘
```

## Why the engine serves the UI

The UI is plain HTML served by the engine on a random localhost port, and the Tauri window simply opens that URL.
Every URL in the UI stays relative (`/api/...`, `/media/...`, SSE streams, `<video>` sources), the boot cookie rides
on all of them, and the same build runs in a browser for development. The Tauri capability `main` grants that
origin the Tauri API it needs (the native file pickers, the window's own close / minimize / maximize / drag, the
update commands); everything else (open in Explorer, folder listing, thumbnails) goes through the engine.

The look (since 2026-11-28) is a macOS-style liquid-glass workspace on a near-black floor: the window draws no
native title bar (`decorations: false`, `transparent: true`, Mica on Windows 11 with Acrylic as the fallback through
the `window-vibrancy` crate, an opaque floor where neither applies), a floating 236 px glass sidebar with the app's
own traffic-light controls, the mark, the five places (Projects, Fresh edit, Library, Jobs, Settings), recent
products with their footage tint, and the account chip; each screen opens with a glass toolbar of pills, and content
sits on solid 22 px surfaces. Glass is only for the layer that floats above content (sidebar, toolbars, inspector,
floating bars, player controls, card strips). One brand colour, the logo's purple, appears on the single primary
action of a screen and the logo dot; status is a 7 px dot with plain text, never a filled badge. The tokens are CSS
variables in `desktop/src/theme.css` (colours, six footage tints, glass recipe, radii, timings), mapped to Tailwind
utilities and the `.glass*` / `.pill-accent` / `.field` / `.press` classes in `index.css` (with the solid fallback
under `prefers-reduced-transparency` or without `backdrop-filter`, and reduced-motion). `ui.tsx` holds the
primitives (Glass, Card, Toolbar, Segmented, Status, Progress, Toggle, ...), `brand.tsx` the mark, the tint
function and the tint wall behind the sign-in card, `chrome.tsx` the window controls, `App.tsx` the shell. Inter is
bundled (`@fontsource-variable/inter`) behind the system font stack, so the UI needs nothing from the network.

Settings and Setup are written for customers: seven Settings sections (Claude, GPT image generation, Production,
Performance, Asset library, Projects, Application) and a system readiness panel of eight rows (`desktop/src/readiness.ts`
folds the engine's environment check into them, with reasons in the customer's words). No file location, tool
name, model cache, skill or key-storage mechanism is shown, and a saved API key is never displayed; Developer mode
(Settings → Application, kept per browser in `devmode.ts`) reveals the raw check and the locations. The asset
library is the shipped illustrations plus each project's own uploads (its Pictures tab: `<slug>_src/img` with its
`library.json`, prepared by the `pictures` job, 80 MB per file, never overwriting, removable one by one).

## A judgment step, end to end

1. The UI queues a job (`POST /api/products/{slug}/build`, `/fix`, `/revise`, `/api/fresh/{slug}/run` ...).
2. `claude_runner.run_stage` renders `prompts/<stage>.md` with the stage's context (paths, times, the mixes, the
   library, the output path and the JSON schema), picks the runner from Settings, and runs one turn of a fresh
   Claude session (one per job) with only the tools the stage lists (`Read/Write/Edit/Glob/Grep`, `python`,
   `ffmpeg/ffprobe`, `npx hyperframes`), permission mode `acceptEdits`, no prompts (anything else is refused). The
   session runs on Opus and decides; it hands frame reading and file search to Haiku subagents and the script runs
   and routine edits to a Sonnet one (`subagents.py`), whose short reports are all that stays in its context.
3. The stage's output file is validated against its pydantic schema plus the rules the app can check (times inside
   the source, beats inside body segments, the rendered file's length and loudness ...). Invalid: the same session is
   resumed with the problems, at most twice.
4. The app's mechanical follow-up runs as more jobs (`batch.py build`, `check`, `render`), each waiting for the one
   before. Usage (turns, tokens, cost) is recorded per project in `studio.json`.

## The two pipelines

**Remix (a product with finished ads):** New project → `prepare` / `transcribe` / `scan` → **analyze** (Claude:
hook end, body, CTA, offer groups, busy windows, liftable lines) → **propose** (Claude: pairings that read as one
argument) → the user ticks → `pictures` (the product's pictures in `<slug>_src/img`, indexed by `asset_lib.py
index` into `img/library.json`) → **graphics** (Claude: keywords for new pictures, then the animated assets in source
time; MISSING ideas are reported, GPT draws only on request) → `build` (joins, map_beats, place, remix_broll; no
speaker cutout since the assets sit in front of him) → `check` (lint + snapshots) → `render` (+ finalize −15 LUFS) →
Results, with **fix** (placement warnings) and **revise** (free-text feedback, same file name).

**Fresh edit (one clean footage):** `new_project.py` → transcript → cutout (for the particles and the route behind
him) → the user marks hook end / body / CTA on the timeline → **fresh** (Claude: SKILL.md steps 3–10: the ad's asset
folder indexed, keywords, `plan --lib`, `place --lib`, the render) → the ad in `Edited Ads`.

**Edit on the timeline (a remix, by hand, no Claude):** *Edit on the timeline* on an idea (Ideas) or a mix
(Results) opens it in `desktop/src/edit/` (Editor, Stage, Tracks, model): a bin of the product's pictures and the
sources' analysis lines, a live preview that plays the sources back to back with the pictures animated as
`asset_motion.js` does and the camel whip at the joins (an approximation: the render is the truth), an inspector,
and the tracks (Video: the clips with a strip of frames, trimmed by their edges and dragged to reorder, split at
the playhead, a marked stretch cut out; Pictures; Words; Voice). The clips live in mixes.json (a mix) or
proposals.json (an idea) as before. The pictures stay in SOURCE time, in a beats file of the ad's own
(`beats_<id>.json`: mixes.json `beats_file`, which `batch.py build` reads instead of the product's plan; for an
idea the file waits in the batch folder and `commit_proposals` carries it into the mix), so a picture stays on its
word when a clip is trimmed; `engine/bluxtech_engine/timeline.py` validates what `map_beats.py` would keep
(inside a carrying clip, 0.20 s in / 0.25 s before its end, one picture at a time) and puts a pop on every
picture's entry. `covered_mixes` reads each mix's own file, so the Build chain plans nothing for an ad whose
pictures were set by hand. *Render* = build + check + render under the same file name, the mechanical steps of a
revision without its Claude stage; on an idea, *Build this ad* is the Build screen's chain. "Back to the plan"
drops the ad's own file.

**One document, one door (Dec 2026, after the CapCut teardown's editor-skill / command-bridge split):** the ad is
also one document in its own time, `GET .../mixes/{id}/project` and `<project>/project.json` once built (clips with
what he says, pictures with their key moments, sections, the pictures it may use), and it is changed through
edit commands, `POST .../mixes/{id}/edit` `{commands: [...]}`: `engine/bluxtech_engine/edit_ops.py` holds the
editor's moves as pure functions (trim, split, cut_out, delete / move / role of a clip, add / set / move / remove
a picture) and `timeline.save` validates and stores the result exactly as a save from the editor. The skill's
`scripts/studio_edit.py` is the command-line door to the same endpoint (`show`, then one command per change,
`build`), found through `<workspace>/.bluxtech/engine.json`, which the running engine writes with its port and
boot token; the revise and fix prompts send Claude there first, so its revisions and the user's edits go through
one set of rules and the other mixes keep their plan. What the commands cannot express still goes into the files
by hand.

## Security model

- The engine binds 127.0.0.1 and needs the per-launch boot token (cookie) on `/api` and `/media`; the UI's static
  files are public on localhost only. The running engine also writes the token to `<workspace>/.bluxtech/engine.json`
  for the skill's `studio_edit.py` (same user, same machine, the same trust as the cookie; a web page cannot read
  it); it is removed at shutdown.
- The license is decided by the `license` Edge Function and cached locally with a 7-day offline grace; a shipped public key
  makes the engine verify the function's RS256 token, so a hand-written license file does not unlock it. All desktop
  licensing is ultimately client-side; the function is the authority for device counts and expiry.
- The Anthropic API key is sealed with DPAPI for the Windows user (never returned by the API, never logged).
- The customer's Claude plan is used only through the unmodified Claude Code binary: the user signs in there
  (`claude auth login`, opened by the app in a window of its own), Claude Code keeps the credentials, and the engine
  asks `claude auth status --json` whether a sign-in exists (`claude_auth.py`). No Claude login in the app's UI, no
  token read, stored or forwarded, as Anthropic's rules require of a third-party product.
- The account's Supabase session is kept the same way (`/api/auth/session`, a custom storage for the auth client in
  `desktop/src/auth.ts`) rather than in the WebView's localStorage: the engine's port, and so the page's origin,
  changes at every launch, and localStorage would ask the customer to sign in each time.
- Claude runs with a fixed tool list and without permission prompts; the system prompt forbids deleting footage,
  projects, finished ads or the GPT library (the skill's guardrails).

## Updates

The shell carries the Tauri updater plugin and drives it through three commands (`update_status`, `update_check`,
`update_install` in `desktop/src-tauri/src/lib.rs`) rather than the plugin's JavaScript API, so that policy and
sequencing stay in Rust: a run against a developer's engine never updates, `BLUXTECH_UPDATES=off` switches it off,
`<app local data>\updater.json` lets an operator point a copy at another manifest (a rehearsal), and the
`on_before_exit` hook stops the engine before the installer replaces files (the plugin ends the process right after
launching the installer, so the normal exit path never runs). The engine also watches its parent process
(`BLUXTECH_PARENT_PID`) and exits with it, and the NSIS hooks stop anything still running from the install folder.
The UI (`desktop/src/Updates.tsx`, `updater.ts`) asks before downloading, shows progress from the `update-progress`
event, waits for running tasks when the customer agrees, and shows errors in the customer's words with a retry;
`App.tsx` runs the startup check in the background and shows a one-line banner. Because the window's page comes from
the engine (`http://127.0.0.1:<port>`), Tauri's ACL treats it as a remote origin and checks even the app's own
commands against it: `build.rs` declares the three commands (`AppManifest::commands`), which generates
`allow-update-*` permissions, and `capabilities/main.json` grants them to that origin. Signing: `bundle.createUpdaterArtifacts`
makes the NSIS installer the update artifact and signs it (minisign) with the key `installer/build.ps1` finds in
`~\.tauri\` or in CI secrets; `installer/make_update_manifest.ps1` writes `latest.json`, which the workflow attaches
to the GitHub release with the installer and its `.sig`.

## Installed layout (what `installer/build_runtime.ps1` stages)

```
<install dir>\resources\
  python\        embedded CPython 3.12 + pip + the engine's and the skill's packages (also runs the skill's scripts
                 and Claude's own `python ...` commands: it is first on PATH for every child process), with the
                 Visual C++ 2022 runtime DLLs beside python.exe (installer\vcredist: onnxruntime, ctranslate2 and
                 OpenCV import msvcp140*.dll, which a clean PC does not have)
  node\          portable Node.js 22            hyperframes\node_modules   HyperFrames 0.9.38
  ffmpeg\bin\    ffmpeg.exe, ffprobe.exe        models\                    u2net_human_seg.onnx (optional)
  engine\        bluxtech_engine + prompts      skill\bluxstudio-skill, skill\darijadz   the skills (copied into the workspace)
  (no pictures)  since Nov 28 2026 no picture library ships: on a PC without the GPT asset tool the engine makes an
                 empty <workspace>\assets\generated and the Library screen fills it (engine/bluxtech_engine/library.py:
                 uploads are cut out, placed there and indexed with asset_lib.py); the skill reads the library through
                 GPT_ASSETS_PROJECT and CAMEL_GPT_LIBRARY, which the engine sets for every child process. The same
                 folder carries brand.json (Settings → Brand, engine/bluxtech_engine/brand.py): the skill's
                 brand_guide.py renders AGENTS.md, style/style-identity-guide.md, re-coloured style/refs and
                 style/brand-ramp.json (the palette lock) from it, and gpt_assets.py / asset_lib.py read those; the
                 settings keep a copy so a re-created folder gets its brand back at the next start
  ui\            the built UI                   supabase.config.json, license_public_key.pem
```

About 1.6 GB staged, of which the Claude Code runtime bundled in the Agent SDK is 385 MB, the embedded Python with
its packages about 600 MB, FFmpeg 210 MB, the matte model 170 MB, Node 90 MB, HyperFrames 105 MB and the library 40 MB.

What the first run still fetches, through the Setup screen's job (all verified from an empty cache): the Whisper
model (1.5 GB, `faster_whisper.download_model`, about 2.5 min on a fast line), HyperFrames' Chrome
(`hyperframes browser ensure`, 270 MB) and the cutout runtime, which HyperFrames installs the first time it cuts
something out (210 MB; Setup cuts out a 64 px picture to trigger it). The matte model is copied from `models\`.
Without the Codex drawing tool the engine forces the drawing cap to 0 and the prompts skip the fill step.

The embeddable Python ships a `python312._pth`, which puts it in isolated mode: nothing from another Python on the
customer's PC leaks in, but a normal Python's first `sys.path` entry (the script's folder, or the current folder for
`python -m`) is dropped too. `installer/runtime/_bluxtech_paths.py`, loaded from a `.pth` in site-packages, puts that
entry back, because the engine starts with `python -m bluxtech_engine` and the skill's scripts import their siblings
(`batch.py` → `transcribe`, `map_beats`; `asset_lib` → `gpt_assets`). The `._pth` also lists `..\engine` outright.

PyInstaller was considered and not used: the skill's scripts, and the commands Claude runs, need a real `python`
on PATH with numpy/OpenCV/Whisper, so a freezer that bundles only the engine would leave them without an interpreter.
