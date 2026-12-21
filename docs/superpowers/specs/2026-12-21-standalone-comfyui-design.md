# SimpliJutsu standalone on ComfyUI: design

Date: 2026-12-21. Status: draft for approval.

## Intent

SimpliJutsu is an open-source video swap studio (people, things, motion) that stands on its own. Someone who has never heard of SimpliGen finds it on GitHub, installs it into the ComfyUI they already run, and uses it there. Running inside SimpliGen is the extra: the same studio, installed from a link, with SimpliGen doing the setup. The README offers both:

- **Option A: Standalone.** Install into your own ComfyUI.
- **Option B: Inside SimpliGen.** Settings, Plugins, paste the repository link.

Why: SimpliJutsu is meant to be its own open project (decided 2026-12-12), not a SimpliGen feature. Today it only runs as a SimpliGen plugin, so it cannot be released yet.

## Goals

- A ComfyUI user installs SimpliJutsu like any custom node (ComfyUI Manager or `git clone` into `custom_nodes`), restarts ComfyUI, and opens the studio at `http://127.0.0.1:8188/simplijutsu`.
- The three modes produce the same results as inside SimpliGen: the same workflows, rendered by the same renderer (`@simpligen/workflow-core`), with the same presets and settings.
- The studio tells the user what is missing and fixes what it can: it downloads the model files the presets name into ComfyUI's own model folders, from a click, with progress; it names the node packs and the ComfyUI version it needs when they are absent.
- Clip trimming, the clip strip and background removal work standalone.
- One repository, one editor, two hosts. The SimpliGen plugin keeps working exactly as it does now.

## Non-goals

- Installing ComfyUI, Python or a GPU driver. A user without ComfyUI is pointed at SimpliGen (Option B) or ComfyUI's own installer.
- A cloud, accounts or anything that leaves the PC besides the model downloads the user starts.
- The SimpliGen-only parts in standalone: the character picker (cast), Send to, the Gallery, the run time estimate from SimpliGen's fleet data. Their slots stay empty, as the host contract already allows for the `free` edition.
- Our own engine or ComfyUI fork. Stock ComfyUI only.

## Anti-goals

- Standalone must not need SimpliGen, an account, a licence key or any SimpliGen server.
- It must not change what the SimpliGen plugin can do or loosen anything SimpliGen checks: the plugin bundle and its manifest stay as they are.
- It must not break a user's ComfyUI: no pip install of heavy or pinned packages at load, no overwriting of model files that differ from what the preset names, nothing written outside ComfyUI's own folders.
- No name of the old studio this was ported from anywhere (the existing name rule and its test apply to the new files too).

## What exists today

- `src/editor/` is the studio. It talks only to a host object (`src/editor/hostContract.mjs`, `edition: 'simpligen' | 'free'`, optional members and slots).
- `src/host/` is the SimpliGen host (`createSimpliGenHost`) over `@simpligen/plugin-toolkit`. It is the only code that imports the toolkit.
- `packs/simplijutsu-pack.json` holds the three presets; `workflows/` their ComfyUI workflows (placeholder templates rendered by `@simpligen/workflow-core`, MIT, on npm).
- Node classes the workflows use: ComfyUI core from v0.42.0 (the MiniMax H3 nodes arrived in v0.42.0; MoGe, Qwen Image, LTX and the video nodes are core), plus rgthree's Power Lora Loader and two KJNodes classes: `GetImageSizeAndCount` in the workflows and `VRAM_Debug`, which the renderer adds for presets that set `reclaimVramBefore*`. ComfyUI's requirements include PyAV.
- What happens before and around a run is SimpliGen's App code today, not the open renderer: the reference slots, the MiniMax guides with their audio pins, prompt prefix, suffix and switches, quality to steps, the preset's LoRAs, audio slices, and the scene chain that runs a 4 to 30 s clip as up to six 5 s scenes (`App/electron/providers/comfyui.js`, `services/sceneChainScenes.js`, `services/refVideoWindowing.js`): each scene's reference window and sound cut at the preset's `referenceVideoFps`, frame counts checked, each scene's last frames fed into the next, the scenes joined and the sound put back.
- What SimpliGen does for the plugin today and standalone must do itself: render and queue the job, upload the inputs, follow progress, model presence and downloads, clip probe, trim and strip (ffmpeg), background removal (BiRefNet general ONNX on the CPU), copy to the clipboard, keep results.

## Approaches considered

- **A. A ComfyUI custom node that serves the studio (chosen by Raynold, 2026-12-21).** The repo root is also a ComfyUI custom node. ComfyUI serves the built page and a small Python API; the page talks to ComfyUI on the same origin. Audience: ComfyUI users. Small: one new host and a small Python package.
- **B. An app of its own that installs Python, ComfyUI and the models.** One click for anyone, but it is a second SimpliGen to build and maintain, and it competes for the users SimpliGen is the easy route for. Rejected.
- **C. A hosted web page that connects to the user's ComfyUI across origins.** Needs ComfyUI started with CORS flags, cannot write model files or run ffmpeg, and a hosted page is a server we would run. Rejected in favour of A, which gets the same origin for free.

## Design

### The run preparation and the scene chain move into the open renderer

Decided by Raynold, 2026-12-21: the run preparation listed under "What exists today", the scene chain included, moves out of SimpliGen's App into `@simpligen/workflow-core` (MIT, on npm), so SimpliGen and standalone SimpliJutsu run the same code and get the same results, 30 s clips included. The App becomes a consumer of it, like every other piece of rendering. The split:

- **workflow-core holds the decisions** (pure, no files, no processes): which inputs go into which slots, the guides and pins, the prompt, the steps, and for a chain the plan: each scene's reference window (start, frames, fps), its sound window, which frames of the scene before it is handed, the frame count each scene must come back with, and how the scenes are joined and the sound laid back.
- **Each host does the media work the plan asks for**, behind one small interface (cut a window, extract frames, check a frame count, join, mux sound): SimpliGen with ffmpeg as today, standalone in the Python side with PyAV.
- The SimpliGen side of this move is a SimpliGen change of its own: extract, keep every existing App test green, publish a new workflow-core, and the App release that carries it. SimpliJutsu's standalone host is built on the published version. SimpliGen's own latent hand-over (the Video Studio's held takes) is not part of this: scene-chain runs do not use it, and it stays SimpliGen's.

### One repository, three parts

- **The editor** (`src/editor/`): unchanged in role. Anything both hosts need is fixed there.
- **The SimpliGen host** (`src/host/`): unchanged. Built into `main.js`, `style.css` and `dist/simpligen-plugin.zip` as today.
- **The ComfyUI host** (new, `src/comfy/`): a second implementation of the host contract with `edition: 'free'`, built into its own bundle that ComfyUI serves. It imports neither the toolkit nor anything from `src/host/`; shared pieces that both hosts need (for example the run progress mapping) move to a neutral module both import. A test keeps `src/comfy/` free of toolkit imports, the way `tests/page.test.mjs` does for the editor.
- **The Python side** (new): an `__init__.py` at the repo root (what ComfyUI loads) and a `simplijutsu_comfy/` package. It registers routes under `/simplijutsu` on ComfyUI's server (`PromptServer.instance.routes`) and serves the built page from a `web/` folder. It defines no nodes of its own (NODE_CLASS_MAPPINGS empty), so it never changes a workflow.

### What the ComfyUI host does

- **Recipes and readiness.** Reads the pack and workflows shipped in the repo (served by the Python side). A recipe is ready when every model file the preset names is present in ComfyUI's model folders (asked of the Python side, which uses ComfyUI's `folder_paths`) and every node class its workflow uses is in ComfyUI's `/object_info`. A missing node pack is named with its install link; a ComfyUI older than v0.42.0 is told to update.
- **Model install.** The Install button, from a click, asks the Python side to download the preset's missing files from the URLs the pack declares into the folders the pack names, with progress, resumable, one at a time, checking size and sha256 when the pack gives them. A file present under the preset's name is never replaced. Installing never installs node packs or Python packages; those are named for the user to install (ComfyUI Manager's link or the git URL).
- **Files.** The user picks or drops a clip or picture as a browser File (the standalone page can take drops; `DROP_UNSUPPORTED` is SimpliGen's limit only). It is uploaded to ComfyUI's input folder under `input/simplijutsu/` (ComfyUI's own upload route), and from then on the host's handle is that input name.
- **Clip tools.** The Python side probes, trims and makes the strip with PyAV (already a ComfyUI requirement), writing into `input/simplijutsu/`. Results are plain mp4 and png.
- **Run.** Prepares the run with `@simpligen/workflow-core` in the page, exactly as SimpliGen does after the move above, and queues it on ComfyUI (`POST /prompt` with a client id). A clip longer than one scene runs the chain: one prompt per scene, in order, the Python side doing the plan's media steps between them, and the joined clip with its sound as the take's result. Progress comes from ComfyUI's websocket (`progress`, `executing`, `execution_success`, `execution_error`, `execution_interrupted`) mapped to the editor's `RunState`. Cancel is ComfyUI's interrupt for the running prompt or a delete from the queue for a waiting one. The result is read from `/history` and shown through `/view`.
- **Results.** Stay in ComfyUI's output folder, under a `simplijutsu` prefix. `deleteTake` deletes the take's own output files through the Python side (only files under that prefix). `downloadTake` saves through the browser.
- **Background removal.** ComfyUI's own nodes (`LoadBackgroundRemovalModel`, `RemoveBackground`, core since v0.42.0), queued as a small prompt of their own before the run, with their model file downloaded on first use into ComfyUI's `background_removal` model folder like any preset file. No extra Python package. The cut-outs may differ slightly from SimpliGen's ONNX model; that is accepted, since they only clean the picture before the swap.
- **Session, language, copy.** Session in `localStorage`. Language from the browser (`navigator.language`), with the same nine locales. Copy uses `navigator.clipboard` (the page is a normal page).
- **Consent.** The consent dialog the editor already shows before a clip of a person is used stays as it is.

### The Python API (under `/simplijutsu/api`)

Small, local, same-origin JSON routes: the pack and workflows; model status per preset; install start, progress and cancel; clip probe, trim, strip; the scene chain's media steps; take delete. Every path it accepts is a name under `input/simplijutsu/`, `output/` with the simplijutsu prefix, or a model folder the pack names; anything else is refused. It never runs a shell and never imports user code.

### Build and release

- `npm run build` builds both bundles: the SimpliGen zip as today, and the standalone page into `web/`.
- A ComfyUI user installs from git, so the built `web/` must be in the repository: it is committed, and a test fails when it is older than the sources (or CI builds and commits it on release; the builder picks).
- The repo gets a `pyproject.toml` for the Comfy Registry, so ComfyUI Manager can list it. Publishing there is a separate step Raynold approves.
- A GitHub release carries `simpligen-plugin.zip` for Option B; the same tag is the standalone version.
- README: Option A and Option B, what each needs (ComfyUI v0.42.0 or later with rgthree and KJNodes, a GPU that runs H3 and LTX; or SimpliGen 1.103.0 or later), and the consent note.

### Versions

SimpliJutsu checks the version of whatever it runs on and says what to update: inside SimpliGen it reads `app.info().simpligenVersion` (1.103.0 or later), standalone ComfyUI's `/system_stats` version (v0.42.0 or later).

## Decided by Raynold

- Standalone runs on the user's own ComfyUI (approach A); installing ComfyUI is not ours.
- The run preparation and the scene chain move into the open `@simpligen/workflow-core`, so both editions share them (rejected: capping standalone at 5 s; a second copy in SimpliJutsu).
- Hooking into SimpliGen is the extra; the README offers both options.
- The repository stays SimpliGen/SimpliJutsu, Apache 2.0.

## Open for Raynold

- The Python side imports ComfyUI's code (`server`, `folder_paths`), which is GPL-3. Proposed: that folder carries its own GPL-3 licence file, everything else stays Apache 2.0, and the README says so.

## Calls made in this design (check while reading)

- No nodes of our own: every mode runs on ComfyUI core plus rgthree and KJNodes, so the workflows stay identical in both editions.
- Background removal uses ComfyUI's own nodes in standalone; nothing is pip installed by us.
- Standalone leaves the character picker, Send to, Gallery and the estimate out.
- The built page is committed so a git install works.

## Left to the builder

- How the run progress mapping is shared between the two hosts.
- The Python package's layout, and whether the downloads use ComfyUI's own helpers or the standard library.
- Whether `web/` freshness is a test or a release step.
- How the strip and trims are cached.
