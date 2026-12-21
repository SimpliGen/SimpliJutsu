# SimpliJutsu standalone on ComfyUI: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** SimpliJutsu runs on a user's own ComfyUI as a custom node that serves the studio at `/simplijutsu`, with the SimpliGen plugin unchanged beside it.

**Architecture:** One repository, one editor (`src/editor/`), two hosts: the SimpliGen host (`src/host/`, unchanged in role) and a new ComfyUI host (`src/comfy/`) built into `web/`. Pieces both hosts need move to a neutral `src/shared/`. A small Python package (`simplijutsu_comfy/`, loaded by a root `__init__.py`) serves the page and a same-origin JSON API under `/simplijutsu/api` for model status and installs, clip tools and the scene chain's media steps (PyAV). The page prepares every run with `@simpligen/workflow-core` 0.2.0 exactly as SimpliGen does, and queues it on ComfyUI's own `/prompt`.

**Tech Stack:** React 18 and esbuild (existing), `@simpligen/workflow-core` ^0.2.0, `node --test`; Python 3.10+ inside ComfyUI, aiohttp (ComfyUI's server), PyAV (a ComfyUI requirement), the standard library for downloads, pytest for tests.

**Spec:** `docs/superpowers/specs/2026-12-21-standalone-comfyui-design.md` (approved by Raynold 2026-12-21). Part A of the spec (the run preparation and scene chain in workflow-core) is done: `@simpligen/workflow-core` 0.2.0 is on npm. This plan is Part B.

**Branch:** `feat/standalone-comfyui` off `docs/standalone-design` (which carries the spec and this plan), in a worktree of `D:\Developerment\SimpliJutsu`.

## Global Constraints

- Licence: the whole repository is Apache 2.0, copyright 2026 SimpliGen, the Python side included. New files carry no other licence.
- Name rule: the old studio this was ported from is never named in any tracked file, path or commit message (`tests/name.test.mjs`).
- No em dashes, en dashes or `--` asides in user-facing text, docs, comments or commits.
- Boundaries: only `src/host/` imports `@simpligen/plugin-toolkit`. `src/comfy/` imports nothing from `src/host/`. `src/shared/` imports neither the toolkit, `src/host/` nor `src/comfy/`. `src/editor/` stays host-agnostic as today.
- The SimpliGen plugin does not change: `simpligen-plugin.json`, the zip's `FILES`, and every existing `src/host` behaviour and test stay as they are (moved modules keep their tests green).
- Minimum versions: ComfyUI `0.42.0` (from `/system_stats` `system.comfyui_version`); SimpliGen `1.103.0` (from `app.info().simpligenVersion`).
- Node packs a standalone user needs: rgthree-comfy (`Power Lora Loader (rgthree)`), ComfyUI-KJNodes (`GetImageSizeAndCount`, `VRAM_Debug`). Their install links come from the preset's `extensions` entries.
- The Python side defines no nodes (`NODE_CLASS_MAPPINGS = {}`), pip installs nothing, runs no shell, imports no user code, and writes only under ComfyUI's `input/simplijutsu/`, `output/simplijutsu/` and the model folders the pack (or the background removal entry below) names.
- A model file present under the preset's name is never replaced or deleted. Downloads go one at a time to `<name>.part` and are renamed only after the size and sha256 (when the pack gives them) match.
- Routes: the page at `GET /simplijutsu` (and its assets under `/simplijutsu/`), the API under `/simplijutsu/api/`.
- Handles: a file the ComfyUI host holds is named by a handle `input/simplijutsu/...` or `output/simplijutsu/...` (forward slashes, relative to ComfyUI's input or output directory). Anything else is refused.
- Sound format for a clip's own track and every cut sound: 16-bit PCM WAV, 32000 Hz, 2 channels (what SimpliGen sends).
- Background removal (standalone): ComfyUI core nodes `LoadBackgroundRemovalModel` and `RemoveBackground`, model `background_removal/birefnet.safetensors` from `https://huggingface.co/Comfy-Org/BiRefNet/resolve/884af709e9b795d89dafbf97f29c8d6a2386f5c6/background_removal/birefnet.safetensors`, 444473596 bytes, sha256 `9ab37426bf4de0567af6b5d21b16151357149139362e6e8992021b8ce356a154` (MIT). Cut-outs go on grey `#EBEBEB` (235, 235, 235), as SimpliGen does.
- Results live in `output/simplijutsu/<takeId>/`; every SaveVideo in a rendered graph gets `filename_prefix` `simplijutsu/<takeId>/scene_<i>` (single pass: `scene_0`).
- The Python side must run on the Python and PyAV a ComfyUI ships: Python 3.10 to 3.13 and PyAV 17.1 or later (Raynold's portable ComfyUI has 3.13 and PyAV 18.1); use no PyAV API newer than 17.1.
- Reference implementation for media behaviour: SimpliGen's `App/electron/services/ffmpegRunMedia.js` (in `D:\Developerment\SimpliGen`, read only). PyAV results must follow the same contract (the workflow-core README's `RunMedia` section).

## Review Focus

1. **A clip with no sound in a mode that keeps sound** (people, things): the run goes on with the clip's soundtrack set to none, and a chained run joins without sound. Test in Task 10.
2. **A model download cut off** (ComfyUI closed, network drop): the next install resumes from `<name>.part`, and no half file ever appears under the real name. Test in Task 4.
3. **A model file already present under the preset's name but with another size**: never replaced; reported present, and the install skips it. Test in Task 4.
4. **The page reloaded while a run goes**: a single-pass run is picked up again from ComfyUI's history and queue; a chained run shows as lost, not failed, and nothing queues a second GPU job. Test in Task 10.
5. **A handle or path outside the allowed roots** (`..`, an absolute path, a drive letter, a backslash, `output/` without `simplijutsu/`, a model folder the pack does not name): refused with 400 and nothing read or written. Test in Task 3.

---

### Task 1: Shared modules, and workflow-core 0.2.0

A pure move: nothing a user sees changes.

**Files:**
- Modify: `package.json` (dependency `@simpligen/workflow-core` to `^0.2.0`), `package-lock.json`
- Create: `src/shared/recipes.mjs` (from `src/host/recipes.mjs`: `PACK_ID`, `presetIdOf`, `passesFor`, `recipesFromPack`, `runAspect`, `runOptions`, and the private `recipeFromPreset`, `studioPresetsOf`)
- Create: `src/shared/runProgress.mjs` (from `src/host/runs.mjs`: `partsOf`, `isActiveRun`, `cancelFailed`)
- Create: `src/shared/session.mjs` (from `src/host/session.mjs`, whole; `SESSION_KEY`, `SAVE_INTERVAL_MS`, `createSession`)
- Create: `src/shared/page/GuidePanel.jsx`, `src/shared/page/guideBlocks.mjs`, `src/shared/page/PageErrorBoundary.jsx`, `src/shared/page/pageParts.mjs` (from `src/host/pageWiring.mjs`: `createGuidePanel`, `hostInLanguage`, `FATAL_FALLBACK`, `showFatal`, `closePage`, `applyTheme`)
- Modify: every `src/host/` module and test that imported the moved names now imports them from `src/shared/`. `src/host/recipes.mjs` keeps only `createRecipesStore`; `src/host/pageWiring.mjs` keeps only what touches `sg`.
- Move tests with their modules (`git mv`): `recipes`, `session`, `guideBlocks`, `PageErrorBoundary`, and the `partsOf`/`isActiveRun` cases out of `runs.test.mjs` into `src/shared/runProgress.test.mjs`.
- Create: `src/shared/boundary.test.mjs`

**Interfaces:**
- Produces (exact names, same signatures as today): `src/shared/recipes.mjs` exports `PACK_ID`, `presetIdOf(recipeId)`, `passesFor(video, seconds)`, `recipesFromPack(pack, readyById = {})`, `runAspect(input, recipe)`, `runOptions(input, recipe)`; `src/shared/runProgress.mjs` exports `partsOf(percent, passes)`, `isActiveRun(run)`, `cancelFailed(cause)`; `src/shared/session.mjs` exports `createSession({ initial, storage, ... })` where `storage` is `{ set({key, value}) }`; `src/shared/page/pageParts.mjs` exports `createGuidePanel()`, `hostInLanguage(host, translator)`, `FATAL_FALLBACK`, `showFatal({container, translator, ready})`, `closePage({root, host})`, `applyTheme(theme, style)`.

- [ ] **Step 1: Write `src/shared/boundary.test.mjs`**: walks `src/shared/` (non-test `.mjs/.jsx`) and asserts no file contains `@simpligen/plugin-toolkit`, `'../host/`, `'../../host/`, `'../comfy/` or `'../../comfy/`; and walks `src/comfy/` (it may not exist yet: an absent folder passes) asserting none contains the toolkit or `/host/`.
- [ ] **Step 2: Run it**: `node --test src/shared/boundary.test.mjs`. Expected: PASS once the folder exists with one file; create `src/shared/runProgress.mjs` first by moving the three functions, then run. (The move steps below keep it green.)
- [ ] **Step 3: Move the modules and tests** listed above with `git mv` where whole files move, and update imports. `createGuidePanel` and the others moved into `pageParts.mjs` must not reference `sg`.
- [ ] **Step 4: Bump workflow-core**: `npm install @simpligen/workflow-core@^0.2.0`.
- [ ] **Step 5: Run everything**: `npm test`, then `npm run build`. Expected: every test passes (the same count as before the move plus the boundary test), and the build writes `dist/simpligen-plugin.zip`.
- [ ] **Step 6: Commit**: `refactor: move host-neutral pieces to src/shared, workflow-core 0.2.0`.

### Task 2: The version notice, and the SimpliGen version check

**Files:**
- Create: `src/shared/versions.mjs`, `src/shared/versions.test.mjs`
- Create: `src/shared/page/VersionNotice.jsx`, `src/shared/page/versionNotice.test.mjs`
- Modify: `src/host/start.jsx`, `src/host/SimpliJutsuPage.jsx` (render the notice above the editor when SimpliGen is older)
- Modify: `locales/*.json` (new keys `version.simpligenOld`, `version.comfyOld`, English in the code as fallback; the other eight locales get the English text, translated later as the repo does for new keys)

**Interfaces:**
- Produces: `MIN_SIMPLIGEN = '1.103.0'`, `MIN_COMFYUI = '0.42.0'`, `versionAtLeast(version: string|null|undefined, min: string): boolean|null` (null when `version` is not a readable `x.y.z`, with an optional leading `v` and any `-suffix` ignored), and `<VersionNotice kind="simpligen"|"comfyui" version={string} t={fn} />`.

- [ ] **Step 1: Write the failing tests**

```js
test('versionAtLeast compares numerically and reads a leading v', () => {
  assert.equal(versionAtLeast('1.103.0', MIN_SIMPLIGEN), true);
  assert.equal(versionAtLeast('1.99.12', MIN_SIMPLIGEN), false);
  assert.equal(versionAtLeast('v0.48.2', MIN_COMFYUI), true);
  assert.equal(versionAtLeast('0.41.9', MIN_COMFYUI), false);
  assert.equal(versionAtLeast('0.42.0-rc1', MIN_COMFYUI), true);
  assert.equal(versionAtLeast('', MIN_COMFYUI), null);
  assert.equal(versionAtLeast(undefined, MIN_COMFYUI), null);
});
test('the SimpliGen notice names the version it needs', () => {
  const html = renderToString(<VersionNotice kind="simpligen" version="1.99.0" t={(k, f, v) => fill(f, v)} />);
  assert.match(html, /1\.103\.0/);
  assert.match(html, /role="status"/);
});
```

English copy (exact): `version.simpligenOld`: `SimpliJutsu needs SimpliGen {{min}} or later. You have {{version}}. Update SimpliGen from its About page.`; `version.comfyOld`: `SimpliJutsu needs ComfyUI {{min}} or later. You have {{version}}. Update ComfyUI, then restart it.`

- [ ] **Step 2: Run**: `node --test src/shared/versions.test.mjs src/shared/page/versionNotice.test.mjs`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** `versions.mjs` and `VersionNotice.jsx` (a `role="status"` line in the page's own notice style; reuse `editor.css` tokens). In `start.jsx` read `info?.simpligenVersion`; `SimpliJutsuPage` gets a `simpligenVersion` prop and shows the notice only when `versionAtLeast(...) === false` (an unreadable version shows nothing: older SimpliGen builds may not report it, and SimpliGen's own plugin check already refuses a toolkit it lacks).
- [ ] **Step 4: Run** `npm test`. Expected: PASS, with a `SimpliJutsuPage` test that a `1.99.0` prop shows the notice and `1.103.0` does not.
- [ ] **Step 5: Commit**: `feat: name the SimpliGen version SimpliJutsu needs`.

### Task 3: The Python package: loading, paths, catalog and status routes

**Files:**
- Create: `__init__.py` (repo root), `simplijutsu_comfy/__init__.py`, `simplijutsu_comfy/paths.py`, `simplijutsu_comfy/catalog.py`, `simplijutsu_comfy/routes.py`, `simplijutsu_comfy/comfy_bindings.py`
- Create: `pyproject.toml`, `requirements-dev.txt`, `tests_py/conftest.py`, `tests_py/test_paths.py`, `tests_py/test_catalog.py`, `tests_py/test_routes_status.py`
- Modify: `.gitignore` (`__pycache__/`, `.pytest_cache/`, `*.pyc`), `package.json` (`"test:py": "python -m pytest tests_py -q"`)

**Interfaces:**
- Root `__init__.py`: `NODE_CLASS_MAPPINGS = {}`, `NODE_DISPLAY_NAME_MAPPINGS = {}`, `WEB_DIRECTORY` NOT set (the page is ours, not a ComfyUI frontend extension); calls `comfy_bindings.register()` inside a try that logs one line and leaves ComfyUI running on any error.
- `comfy_bindings.register()`: the only module that imports ComfyUI (`server.PromptServer`, `folder_paths`). Builds `Roots(input_dir, output_dir, model_dirs: Callable[[str], list[str]])` from `folder_paths.get_input_directory()`, `get_output_directory()`, `get_folder_paths(name)`, and calls `routes.add_routes(PromptServer.instance.routes, deps)`.
- `paths.py`: `class Refused(ValueError)`; `resolve_handle(handle: str, roots: Roots, *, write: bool = False) -> Path` (only `input/simplijutsu/...` or `output/simplijutsu/...`; refuses empty, absolute, drive letters, backslashes, `.` or `..` segments, NUL, and any result outside the root after `resolve()`); `handle_of(path: Path, roots) -> str`; `model_target(folder: str, filename: str, roots, allowed_folders: set[str]) -> Path` (folder must be in `allowed_folders`, filename a plain name with no separators).
- `catalog.py`: `load_pack(repo: Path) -> dict`; `workflow_text(repo, name) -> str` (only names the pack's presets give as `workflow`); `ModelFile = (folder, filename, url, bytes|None, sha256|None)` as a dataclass; `files_of(video: dict) -> list[ModelFile]` with the field map `unet -> diffusion_models`, `clip -> text_encoders`, `vae -> vae`, `checkpoint -> checkpoints`, each with its `<field>Url`; each `loras[]` entry `-> loras`; each `extraModels[]` entry `-> its dir`; `bytes` from `video.sizes[url]`, `sha256` from `video.checksums[url]`; a field with no URL is still listed (url None, it cannot be installed); `BACKGROUND_REMOVAL = ModelFile('background_removal', 'birefnet.safetensors', <url>, 444473596, <sha>)` (values in Global Constraints); `allowed_folders(pack) -> set[str]` (every folder `files_of` gives for any preset, plus `background_removal`).
- Routes (JSON, all `GET`): `/simplijutsu` (serves `web/index.html`), `/simplijutsu/{file}` (files directly in `web/` only), `/simplijutsu/api/pack`, `/simplijutsu/api/workflow/{name}` (text), `/simplijutsu/api/models/{presetId}` -> `{ files: [{folder, filename, bytes, present}], ready }` where `presetId` is a preset id or `background-removal`, `present` is `model_dirs(folder)` holding the file (any of the folder's paths), `ready` is every file present.

- [ ] **Step 1: Write `requirements-dev.txt`** (`pytest`, `pytest-aiohttp`, `aiohttp`, `av`, `numpy`) and `tests_py/conftest.py` (repo root on `sys.path`; a `roots` fixture with temporary input, output and model dirs).
- [ ] **Step 2: Write the failing tests.** `test_paths.py`, one test per refusal (Review Focus 5):

```python
@pytest.mark.parametrize('bad', ['', '/etc/passwd', 'C:/x', 'input\\simplijutsu\\a.mp4', 'input/simplijutsu/../a.mp4',
    'input/other/a.mp4', 'output/a.mp4', 'models/vae/x', 'input/simplijutsu/./a', 'input/simplijutsu/a\x00.mp4'])
def test_resolve_refuses(bad, roots):
    with pytest.raises(Refused):
        resolve_handle(bad, roots)

def test_resolve_keeps_a_nested_handle(roots):
    p = resolve_handle('output/simplijutsu/take-1/scene_0_00001_.mp4', roots)
    assert p == roots.output_dir / 'simplijutsu' / 'take-1' / 'scene_0_00001_.mp4'

def test_model_target_refuses_an_unnamed_folder(roots):
    with pytest.raises(Refused):
        model_target('custom_nodes', 'x.py', roots, {'vae'})
```

`test_catalog.py` on the real `packs/simplijutsu-pack.json`: people lists `diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors`, `text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors`, `vae/minimax_h3_video_vae_fp16.safetensors`, `vae/minimax_h3_audio_vae_fp32.safetensors` and its turbo LoRA under `loras`, each with bytes and sha256; every model file name any of the three workflows names (a value ending in `.safetensors` in the template text) is in that preset's `files_of`; `workflow_text(repo, '../package.json')` raises `Refused`.
`test_routes_status.py` (aiohttp test client over `add_routes`): `/simplijutsu/api/models/simplijutsu-people` with an empty model dir answers `ready: false` and every `present: false`; after writing the four files and the LoRA it answers `ready: true`; `/simplijutsu/api/models/nope` is 404; `/simplijutsu/..%2Fpackage.json` is 404 or 400; `/simplijutsu` answers `web/index.html` when it exists (the test writes a temporary one).
- [ ] **Step 3: Run** `npm run test:py`. Expected: FAIL (modules missing).
- [ ] **Step 4: Implement** the modules. `routes.add_routes(routes, deps)` registers handlers on the given `RouteTableDef`; `deps` carries `repo`, `roots` and (added by Tasks 4 and 5) the installer and media.
- [ ] **Step 5: Write `pyproject.toml`** for the Comfy Registry: `[project] name = "simplijutsu"`, `version` equal to `package.json`'s, `description`, `license = { file = "LICENSE" }`, `dependencies = []`; `[project.urls] Repository = "https://github.com/SimpliGen/SimpliJutsu"`; `[tool.comfy] PublisherId = "simpligen"`, `DisplayName = "SimpliJutsu"`, `Icon` pointing at the repo's `icon.png` raw URL. Add a `tests/build.test.mjs` case that `pyproject.toml`'s version equals `package.json`'s.
- [ ] **Step 6: Run** `npm run test:py` and `npm test`. Expected: PASS.
- [ ] **Step 7: Commit**: `feat(comfy): the ComfyUI custom node serves the pack and model status`.

### Task 4: Model install

**Files:**
- Create: `simplijutsu_comfy/installer.py`, `tests_py/test_installer.py`
- Modify: `simplijutsu_comfy/routes.py`, `simplijutsu_comfy/comfy_bindings.py`

**Interfaces:**
- `class Installer(roots, allowed_folders, fetch=urllib_fetch)`: `start(files: list[ModelFile]) -> None` (queues the missing ones that have a URL; a call while one runs adds to the queue), `state() -> dict` `{active: bool, file: {folder, filename}|None, received: int, total: int|None, done: int, count: int, error: {code, message}|None}`, `cancel() -> None` (stops after the current chunk; keeps the `.part`). Runs in one worker thread. `fetch(url, start_byte) -> (response_stream, total|None)` is injectable; the default uses `urllib.request` with `Range: bytes=<start>-` when resuming and `User-Agent: SimpliJutsu`.
- Error codes in `state().error.code`: `size_mismatch`, `checksum_mismatch`, `network`, `disk`.
- Routes: `POST /simplijutsu/api/models/{presetId}/install` -> `state()`; `GET /simplijutsu/api/install` -> `state()`; `POST /simplijutsu/api/install/cancel` -> `state()`.

- [ ] **Step 1: Write the failing tests** with a fake `fetch` over in-memory bytes:
  - `test_install_writes_part_then_renames`: after `start`, the file exists under its name with the right bytes, and no `.part` is left.
  - `test_install_resumes_from_part` (Review Focus 2): a `.part` holding the first half exists; the fake asserts it was asked from that byte; the final file's sha256 matches.
  - `test_cut_download_leaves_no_real_file` (Review Focus 2): a fetch that raises halfway leaves only `.part` and `state().error.code == 'network'`.
  - `test_present_file_is_never_replaced` (Review Focus 3): a file of another size already under the name is left byte for byte and not fetched.
  - `test_checksum_mismatch_removes_part`: wrong bytes of the right size end with `checksum_mismatch`, no real file, and the `.part` deleted (a resume would only repeat the bad bytes).
  - `test_one_at_a_time`: two files are fetched in order, never overlapping.
  - `test_refuses_unnamed_folder`: a `ModelFile` whose folder is not allowed is not fetched.
  - Route test: `POST .../simplijutsu-people/install` then polling `GET /simplijutsu/api/install` reaches `active: false` with `done == count`.
- [ ] **Step 2: Run** `python -m pytest tests_py/test_installer.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.** Write to the first path of `model_dirs(folder)`; hash streamed bytes (a resumed `.part` is hashed first); `os.replace` the `.part` only after size and hash match.
- [ ] **Step 4: Run** `npm run test:py`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(comfy): install a preset's model files from a click, resumable`.

### Task 5: Clip tools on the Python side

**Files:**
- Create: `simplijutsu_comfy/clips.py`, `tests_py/media_fixtures.py` (makes small test clips with PyAV: a 3 s 30 fps 320x180 clip with a 440 Hz stereo tone, and the same without sound), `tests_py/test_clips.py`
- Modify: `simplijutsu_comfy/routes.py`

**Interfaces:**
- `probe(path) -> {seconds, width, height, hasAudio, fps, frameCount}` (`fps` the stream's nominal rate, `frameCount` counted by decoding).
- `trim(path, start, seconds, out_dir) -> Path` (h264 `yuv420p` mp4 with AAC sound when the source has sound; cut frame-accurately at `start`; cached by source size, mtime and the window: the same ask answers the same file).
- `strip(path, count, height, out_dir) -> {path, count, tileWidth, tileHeight}` (one PNG, `count` frames spread evenly over the clip side by side, each `height` high at the clip's ratio; cached the same way).
- `copy_to_input(path, dir) -> Path` (copies an output file into an input folder, for cut-outs).
- `delete_take(take_id, roots) -> int` (deletes `output/simplijutsu/<take_id>/` and nothing else; `take_id` must match `^take-[a-z0-9-]{6,64}$`).
- Routes (all `POST`, JSON in and out, handles in and out): `/simplijutsu/api/clip/probe {handle}` -> probe plus `cuts: []` (scene cuts are not detected standalone); `/clip/trim {handle, start, seconds}` -> `{handle}` written under `input/simplijutsu/cache/`; `/clip/strip {handle, count, height}` -> `{handle, count, tileWidth, tileHeight}`; `/file/to-input {handle, dir}`; `/take/delete {takeId}` -> `{deleted}`.

- [ ] **Step 1: Write the failing tests** on the fixture clips: probe of the 3 s clip answers `seconds` within 0.05, `fps == 30`, `frameCount == 90`, `hasAudio` true (false for the silent one); `trim(start=1, seconds=1)` gives a clip with 30 frames whose first frame matches source frame 30 (compare mean pixel values of a frame painted with its index); a second identical `trim` returns the same path without writing; `strip(count=5, height=36)` gives a 320x36 PNG (`tileWidth == 64`); `delete_take('take-abc123', ...)` removes only that folder and `delete_take('../x', ...)` raises `Refused`; a probe of a handle outside the roots via the route answers 400.
- [ ] **Step 2: Run** `python -m pytest tests_py/test_clips.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement** with PyAV (`libx264`, `crf` 18 and the preset SimpliGen's trim uses; read `App/electron/services/ffmpegRunMedia.js` for the encoder settings it uses).
- [ ] **Step 4: Run** `npm run test:py`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(comfy): probe, trim and strip clips with PyAV`.

### Task 6: The scene chain's media steps on the Python side

**Files:**
- Create: `simplijutsu_comfy/run_media.py`, `tests_py/test_run_media.py`
- Modify: `simplijutsu_comfy/routes.py`

**Interfaces:**
- One function per `RunMedia` method of `@simpligen/workflow-core` 0.2.0 (contract: the workflow-core README, section "Long clips: the scene chain", and its `runMedia.ts` types): `probe(src) -> {fps, frameCount, hasAudio}`; `cut_window(src, {startSeconds, durationSeconds, fps}, name, dir) -> Path` (`.mp4`); `cut_sound(src, {startSeconds, durationSeconds, sampleRate, channels}, name, dir) -> Path|None` (`.wav`, s16); `last_frames(src, {frames, fps}, name, dir) -> Path` (`.mp4`); `last_picture(src, name, dir) -> Path` (`.png`); `join(scenes, {fps, parts: [{trimHeadFrames, bodyFrames, sound: {fromSeconds, toSeconds, crossfadeSeconds}}], withSound}, name, dir) -> Path` (`.mp4`).
- `name` must match `^[a-z][a-z0-9_]{0,40}$`; `dir` is a handle folder under `input/simplijutsu/runs/<takeId>/` or, for `join` only, `output/simplijutsu/<takeId>/`.
- Route: `POST /simplijutsu/api/media/{op}` with `op` one of `probe`, `cutWindow`, `cutSound`, `lastFrames`, `lastPicture`, `join`; body `{args: [...], dir}` where every file argument is a handle; answers `{result}` (a handle, null, or the probe object). An unknown op is 404.

- [ ] **Step 1: Write the failing tests** on fixture clips:
  - `cut_window` at `fps=24` of 1 s from the 30 fps clip has 24 frames and lasts 1 s within one frame; `fps=None` keeps 30 frames.
  - A window past the end (`start=2.5, duration=2`) gives 0.5 s, no error, no padding.
  - `cut_sound` gives a WAV at 32000 Hz, 2 channels, 16 bit, of the window's length within 10 ms; on the silent clip it answers None.
  - `last_frames(frames=22, fps=30)` has 22 frames, with sound when the source has sound.
  - `last_picture` answers a PNG equal in size to the clip.
  - `join` of three 1 s scenes with `trimHeadFrames` 0, 6, 6 and `bodyFrames` 30, 24, 24 has 78 frames; with `withSound` and `crossfadeSeconds` 0.4 the sound's RMS across each seam stays within 1.5 dB of the tone's (the equal-power curve: outgoing gain `cos(t*pi/2)`, incoming `sin(t*pi/2)`, ffmpeg's `acrossfade c1=qsin:c2=qsin`); `crossfadeSeconds` 0 is a plain concatenation; without sound the result has no audio stream.
  - The route refuses `join` with a `dir` under `input/` that is not a run folder, and any op with a name like `../x`.
- [ ] **Step 2: Run** `python -m pytest tests_py/test_run_media.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement** with PyAV; resample sound with `av.AudioResampler(format='s16', layout='stereo', rate=32000)` (or the asked rate and layout).
- [ ] **Step 4: Run** `npm run test:py`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(comfy): the scene chain's media steps with PyAV`.

### Task 7: The ComfyUI client, handles and RunMedia in the page

**Files:**
- Create: `src/comfy/handles.mjs`, `src/comfy/comfyApi.mjs`, `src/comfy/promptWatcher.mjs`, `src/comfy/runMedia.mjs`, and a test for each
- Create: `src/comfy/fakeComfy.fixture.mjs` (a fake `fetch` and `WebSocket` the later tasks reuse)

**Interfaces:**
- `handles.mjs`: `uploadNameOf(handle) -> string` (`input/simplijutsu/uploads/a b.mp4` -> `simplijutsu/uploads/a b.mp4`; throws for an `output/` handle); `viewUrlOf(handle) -> string` (`/view?filename=<base>&subfolder=<rest>&type=input|output`, each part URI-encoded); `handleFromComfy({filename, subfolder, type}) -> string`; `takeDirs(takeId) -> {work: 'input/simplijutsu/runs/<takeId>', out: 'output/simplijutsu/<takeId>'}`.
- `comfyApi.mjs`: `createComfyApi({ fetch = globalThis.fetch, base = '' })` with `systemStats()`, `objectInfo() -> Set<string>`, `upload(file: File, subfolder = 'simplijutsu/uploads') -> handle` (ComfyUI's `POST /upload/image`, form fields `image`, `subfolder`, `type=input`), `queuePrompt(graph, clientId) -> promptId`, `interrupt(promptId)`, `deleteQueued(promptIds)`, `history(promptId)`, `queue()`, `api(path, body?)` (our `/simplijutsu/api/...`; a non-2xx answer rejects with `{code, message}` read from the body), and `openSocket(clientId, onMessage) -> close`.
- `promptWatcher.mjs`: `createPromptWatcher({ api, clientId })`: one socket for the page (opened on first use, reopened after a drop with a `/history` check of every followed prompt so an end missed while closed is not lost); `follow(promptId, onEvent) -> unfollow` passes that prompt's socket messages (`execution_start`, `executing`, `progress`, `execution_success`, `execution_error`, `execution_interrupted`); `done(promptId) -> Promise<historyEntry>` resolves on success with `/history/<promptId>`'s entry and rejects `{code, message, exceptionType}` on an error or interruption.
- `runMedia.mjs`: `createComfyRunMedia({ api, takeId }) -> RunMedia` (the workflow-core interface; every method posts to `/simplijutsu/api/media/<op>` with the run's `work` dir, `join` with the `out` dir).

- [ ] **Step 1: Write the failing tests**: `uploadNameOf` and `viewUrlOf` for a name with a space, unicode and `#`; `handleFromComfy({filename: 'scene_0_00001_.mp4', subfolder: 'simplijutsu/take-1', type: 'output'})` is `output/simplijutsu/take-1/scene_0_00001_.mp4`; `queuePrompt` posts `{prompt, client_id}` and answers `prompt_id`; `api` rejects with the body's `code` on a 400; `createComfyRunMedia(...).cutWindow('input/simplijutsu/uploads/a.mp4', {startSeconds: 0, durationSeconds: 5, fps: 24}, 'ref0')` posts `{args: [...], dir: 'input/simplijutsu/runs/take-1'}` to `/simplijutsu/api/media/cutWindow` and answers the returned handle; `join` posts the `output/simplijutsu/take-1` dir; the watcher's `done` resolves with the history entry after `execution_success`, rejects with `exception_type` after `execution_error`, and resolves for a prompt whose success came while the socket was closed (found on reopen).
- [ ] **Step 2: Run** `node --test "src/comfy/*.test.mjs"`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS (the boundary test from Task 1 now also walks `src/comfy/`).
- [ ] **Step 5: Commit**: `feat(comfy): the page's ComfyUI client and RunMedia`.

### Task 8: Recipes, readiness, install and the models area

**Files:**
- Create: `src/comfy/nodePacks.mjs`, `src/comfy/readiness.mjs`, `src/comfy/recipes.mjs`, `src/comfy/installs.mjs`, `src/comfy/slots.jsx`, and a test for each
- Modify: `locales/*.json` (new `comfy.*` keys)

**Interfaces:**
- `nodePacks.mjs`: `NODE_PACKS = { 'Power Lora Loader (rgthree)': 'rgthree-comfy', GetImageSizeAndCount: 'ComfyUI-KJNodes', VRAM_Debug: 'ComfyUI-KJNodes' }`; `requiredClasses(video, workflowText) -> string[]` (the `class_type`s of `parseWorkflowTemplate(workflowText)` from workflow-core, plus `VRAM_Debug` when `video.reclaimVramBeforeSampling` or `video.reclaimVramBeforeDecode` is set).
- `readiness.mjs`: `readinessOf({ video, workflowText, objectInfo: Set<string>, comfyVersion, models: {files, ready} }) -> { ready: boolean, comfyOld: boolean, missingPacks: Array<{name, url}>, missingClasses: string[], missingFiles: Array<{folder, filename, bytes}>, installable: boolean }` (`missingPacks` from `NODE_PACKS` and the preset's `extensions[].url`; a missing class no pack provides is `missingClasses`, which means update ComfyUI; `installable` when files are missing and every missing file has a URL).
- `recipes.mjs`: `createComfyRecipesStore({ api, pack })` with `subscribe`, `getSnapshot() -> { status, recipes }` (from `recipesFromPack(pack, readyById)` in `src/shared/recipes.mjs`, each `checking` until answered), `readinessOf(recipeId)`, `refresh(recipeId?)`.
- `installs.mjs`: `createInstalls({ api, onDone })` with `subscribe`, `getState()` (the Python `state()`), `start(presetId)` (polls `GET /simplijutsu/api/install` every 1 s while active; on the end calls `onDone(presetId)` so the recipe store asks again), `cancel()`.
- `slots.jsx`: `createComfySlots({ host, recipes, installs, translator }) -> { modelsArea }`. The models area for a recipe that is not ready shows, in this order: the ComfyUI update line (`comfyOld` or `missingClasses`), each missing node pack with its link (opens in a new tab), then the missing files with their total size and an Install button (Install starts at once; the size on the button is the decision), progress while it runs (file `done + 1` of `count`, percent), and an error line with Try again. When ready it renders nothing (the editor's own Run button runs). Takes `announce('...installed')` on the end, as the SimpliGen slot does.

- [ ] **Step 1: Write the failing tests**: `requiredClasses` for people includes `Power Lora Loader (rgthree)`, `GetImageSizeAndCount` and `VRAM_Debug`; `readinessOf` with an `objectInfo` lacking `GetImageSizeAndCount` answers `missingPacks: [{name: 'ComfyUI-KJNodes', url: 'https://github.com/kijai/ComfyUI-KJNodes.git'}]` and `ready: false`; lacking `MiniMaxH3AddGuide` answers it in `missingClasses`; `comfyVersion '0.41.0'` answers `comfyOld: true`; the recipes store publishes three `checking` recipes, then each `ready` as its answer arrives; the install store calls `onDone('simplijutsu-people')` when the polled state goes inactive without error; the models area for a not-ready people recipe renders the KJNodes link, `40` (GB) on the Install button and no Install button when a missing file has no URL.
- [ ] **Step 2: Run** `node --test "src/comfy/*.test.mjs"`. Expected: FAIL.
- [ ] **Step 3: Implement.** Sizes in the copy use the same formatting the SimpliGen models area uses (move that formatter to `src/shared/` if it lives in `src/host/`).
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(comfy): readiness, node pack and version checks, model install`.

### Task 9: Background removal on ComfyUI

**Files:**
- Create: `src/comfy/cutOuts.mjs`, `src/comfy/cutOuts.test.mjs`

**Interfaces:**
- `createComfyCutOuts({ api, watcher, objectInfo, installs })` with `subscribe`, `getState() -> {offered, installed, bytes: 444473596, progress}` (`offered` when `objectInfo()` has `LoadBackgroundRemovalModel` and `RemoveBackground`; `installed` from `/simplijutsu/api/models/background-removal`; `progress` from the install store while that file downloads), `startInstallIfNeeded() -> Promise<void>` (rejects `BG_DOWNLOAD_FAILED`), and `prepare(handles: string[]) -> Promise<string[]>` (rejects `BG_FAILED`).
- `cutOutGraph(uploadName, prefix) -> graph`: `LoadImage(image)` -> `GetImageSize` -> `EmptyImage(width, height, batch_size 1, color 15461355)` (0xEBEBEB) -> `LoadBackgroundRemovalModel(bg_removal_name 'birefnet.safetensors')` -> `RemoveBackground(bg_removal_model, image, resolution 1024)` -> `ImageCompositeMasked(destination: EmptyImage, source: LoadImage, x 0, y 0, resize_source false, mask: RemoveBackground)` -> `SaveImage(filename_prefix: prefix)`.
- `prepare` queues one such prompt per picture not cut before (kept by handle and the source's size and mtime, as the SimpliGen host keeps by content), waits with `watcher.done(promptId)`, and copies each result into `input/simplijutsu/cutouts/` with `/simplijutsu/api/file/to-input`, answering those input handles in order.

- [ ] **Step 1: Write the failing tests**: `cutOutGraph` names exactly those seven classes and links (assert the `ImageCompositeMasked` inputs and the colour 15461355); `getState().offered` is false without the two classes; `prepare` of two pictures queues two prompts and answers two `input/simplijutsu/cutouts/` handles; a second `prepare` of the same picture queues nothing; an `execution_error` rejects with `BG_FAILED`; a failed install rejects `startInstallIfNeeded` with `BG_DOWNLOAD_FAILED`.
- [ ] **Step 2: Run** `node --test src/comfy/cutOuts.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(comfy): cut pictures out with ComfyUI's own background removal`.

### Task 10: Runs on ComfyUI, single pass and chained

**Files:**
- Create: `src/comfy/prepare.mjs`, `src/comfy/runs.mjs`, `src/comfy/runRecords.mjs`, and a test for each

**Interfaces:**
- `prepare.mjs`: `jobInputsFor(input: RunInput, recipe, { ownTrack }) -> JobInputs` (`prompt: input.sentence`, `switches: input.switches`, `quality` when the recipe has qualities and `input.quality != null`, `referenceImages: input.pictures.map(p => ({ path: p.path }))`, `referenceVideos: [referenceClipEntry({ path: clip, soundtrackMode: recipe.sound === 'kept' ? 'own' : 'none', durationSeconds: input.clip.seconds }, ownTrack).entry]`, and `sizeStep`, `aspectRatio`, `durationSeconds`, `seed` from `runOptions(input, recipe)`); `withOutputPrefix(graph, prefix) -> graph` (a copy with every `SaveVideo` and `SaveImage` `filename_prefix` set to `prefix`).
- `runRecords.mjs`: `createRunRecords({ storage = localStorage })`: `put(takeId, {promptIds, chained, resultHandle?, status})`, `get(takeId)`, `drop(takeId)` under the key `simplijutsu.runs`.
- `runs.mjs`: `createComfyRunStore({ api, records, watcher })` (`subscribe`, `getRun(takeId) -> RunState|null`, `resume(takeId)`, `dispose()`), and `createComfyRunActions({ api, pack, recipes, runs, media: (takeId) => RunMedia, objectInfo: () => Set<string>, cutOuts, t })` with `startRun(input, where)`, `cancelRun(takeId)`, `deleteTake(takeId)`, `downloadTake(take)`.
- `startRun`: refuses `cloud` (`no_cloud`, as the SimpliGen host does); makes `takeId = 'take-' + <time base36> + '-' + <6 random>`; cuts pictures out when asked (Task 9's `cutOuts`: `startInstallIfNeeded()` is called before any await, then `prepare`, as the SimpliGen host does); trims the clip when its window is shorter (`/clip/trim`, the SimpliGen host's `needsTrim` rule); for a kept sound cuts the clip's own track with `media.cutSound(clip, {startSeconds: 0, durationSeconds: seconds, sampleRate: 32000, channels: 2}, 'own_sound')` (null: the clip is silent, so `ownTrack` is null and the mode falls to none); `jobDataFor({id, mediaType: 'video', config: preset.video}, inputs)`; then, when `objectInfo()` has `SCENE_GUIDE_NODE_CLASS` and `sceneChainSetup(request, mediaConfig)` answers a setup, `runSceneChain` with `runScene` doing `windowReferenceMedia` for the scene's `referenceAudios` only, `prepareRun`, `withOutputPrefix(graph, 'simplijutsu/<takeId>/scene_<i>')`, queue, and wait for it with the watcher's `done(promptId)`, answering the scene's output handle from `/history`; otherwise `windowReferenceMedia` for clips and sounds at `referenceVideoFps`, one `prepareRun`, `withOutputPrefix(graph, 'simplijutsu/<takeId>/scene_0')`, queue. `prepareRun`'s `upload` is `({ path }) => uploadNameOf(path)` and `hasNodeClass` reads `objectInfo()`.
- RunState from ComfyUI's socket: `execution_start`/`executing` for the take's current prompt -> `running`; `progress {value, max}` -> `chunkProgress = value / max * 100` within pass `i + 1` of `passes = recipe.passesFor(seconds)`; `execution_success` of the last prompt -> `done` with `resultPath` (single pass: the SaveVideo output handle; chained: the join's handle); `execution_error` -> `failed` with `code` `OOM` when `exception_type` names an out-of-memory error, else `exception_type`, and `message` `exception_message`; `execution_interrupted` -> `cancelled`. `elapsedMs` counts from the start, on a 1 s tick.
- `cancelRun`: a waiting prompt is deleted from the queue, a running one interrupted (`/interrupt` with its `prompt_id`); a chain's `beforeScene` throws `cancelled` so no later scene queues. Rejects `CANCEL_FAILED` (`cancelFailed` from `src/shared/runProgress.mjs`) when ComfyUI refuses.
- `deleteTake`: leaves an active run; else `POST /simplijutsu/api/take/delete {takeId}`, then `records.drop`.
- `downloadTake(take)`: a hidden `<a download>` on `viewUrlOf(take.path)`.
- `resume(takeId)` (Review Focus 4): no record -> `lost`; a record with `resultHandle` -> `done`; a single-pass record -> `/history/<promptId>` (done or failed from its status) else `/queue` (still waiting or running: follow it) else `lost`; a chained record that is not done -> `lost` (the chain needs the page that ran it).

- [ ] **Step 1: Write the failing tests** against `fakeComfy.fixture.mjs` and the real pack:
  - A 5 s people run queues one prompt whose graph has `ref_video_1` filled with `simplijutsu/cache/...` names, no `{{` left, and every SaveVideo prefix `simplijutsu/<takeId>/scene_0`; socket `progress 4/8` reads `running`, pass 1 of 1, `chunkProgress` 50; `execution_success` reads `done` with the output handle.
  - A 12 s people run with `MiniMaxH3AddGuide` in `objectInfo` queues three prompts in order, one after the other's success, posts the chain's media steps (`cutWindow`, `lastFrames`, `join`) and ends `done` with the `output/simplijutsu/<takeId>/` join handle; without the class in `objectInfo` it queues one prompt.
  - Review Focus 1: a people run on a clip whose `cutSound` answers null builds `referenceVideos[0].soundtrackMode === 'none'`, and a chained one joins with `withSound` false (the fake records the plan).
  - Cancel while waiting deletes from the queue; while running interrupts; during a chain no next prompt queues.
  - `execution_error` with `exception_type: 'torch.OutOfMemoryError'` reads `failed` with code `OOM`.
  - Review Focus 4: `resume` of a single-pass record finds the prompt in `/queue` running and follows it to `done`; `resume` of an unfinished chained record reads `lost` and queues nothing.
  - `deleteTake` of a running take posts nothing.
- [ ] **Step 2: Run** `node --test "src/comfy/*.test.mjs"`. Expected: FAIL.
- [ ] **Step 3: Implement.** Keep `runs.mjs` to the store and actions; the graph work is in `prepare.mjs`.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(comfy): run a take on ComfyUI, single pass or as a scene chain`.

### Task 11: The ComfyUI host, the page and the web build

**Files:**
- Create: `src/comfy/clips.mjs`, `src/comfy/createComfyHost.mjs`, `src/comfy/ComfyPage.jsx`, `src/comfy/start.jsx`, `src/comfy/main.jsx`, `web/index.html` (source copy kept at `src/comfy/index.html`), and tests `src/comfy/clips.test.mjs`, `src/comfy/createComfyHost.test.mjs`
- Create: `scripts/build-web.mjs`, `tests/web.test.mjs`
- Modify: `package.json` (`"build": "node scripts/build-zip.mjs && node scripts/build-web.mjs"`), `tests/page.test.mjs` (the comfy bundle carries both guides and no `simpligen-install-button`)
- Commit: the built `web/` (`index.html`, `main.js`, `style.css`, `build-info.json`)

**Interfaces:**
- `clips.mjs`: `createComfyClips({ api })` with `pickClip()` (a hidden `<input type=file accept="video/*">`, answering the File or null), `probeClip(fileOrHandle) -> ClipInfo` (a File is uploaded first; the probe is `/simplijutsu/api/clip/probe`), `pickPicture()`, `attachPicture(file)` (upload, `{path: handle, name}`), `mediaUrl(handle)` (`viewUrlOf`), `clipStrip(handle, {count, height})` (`/clip/strip`, url from `viewUrlOf`). Drops are accepted (no `DROP_UNSUPPORTED`).
- `createComfyHost({ api, pack, translator, guides, openGuidePanel, storage = localStorage })` -> a Host with `edition: 'free'`, every contract member, plus `clipStrip`, `useBackgroundRemoval`, `copyText` (`navigator.clipboard.writeText`), `useEstimate` answering null, no `useIncomingClip`, `session` = `createSession({ initial: <parsed localStorage 'simplijutsu.session'>, storage: { set: ({value}) => localStorage.setItem('simplijutsu.session', JSON.stringify(value)) } })`, and `dispose()`. `assertHost(host)` is empty.
- `start.jsx`: `startComfyStudio({ container, guides })`: language from `navigator.language` (the translator's nine locales, else English); `systemStats` for the ComfyUI version; builds the host and `createComfySlots`; renders `ComfyPage` (the editor in `PageErrorBoundary`, the guide panel, and `VersionNotice kind="comfyui"` when `versionAtLeast(version, MIN_COMFYUI) === false`).
- `scripts/build-web.mjs`: `sourcesHash(root) -> string` (sha256 over the sorted relative paths and contents, CRLF read as LF, of `src/**` except tests and fixtures, `locales/*.json`, `packs/*.json`, `workflows/*.json`, `guides/*.md` and `package-lock.json`); `buildWeb()` bundles `src/comfy/main.jsx` with `bundle()` from `build-zip.mjs` into `web/`, copies `src/comfy/index.html`, writes `web/build-info.json` `{ "sourcesHash": ... }`.
- `tests/web.test.mjs`: `web/build-info.json`'s hash equals `sourcesHash(root)` (the message says to run `npm run build` and commit `web/`); `web/index.html` has no inline script or handler.

- [ ] **Step 1: Write the failing tests**: `assertHost(createComfyHost(...))` is `[]` and `edition` is `free`; `probeClip(file)` uploads then probes and answers the probe's `seconds` with `path` the upload's handle; `attachPicture` of a dropped File resolves (no refusal); `session.save` writes `simplijutsu.session` after the interval; the web freshness test; the comfy bundle test.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement**, then `npm run build` and commit `web/`.
- [ ] **Step 4: Run** `npm test` and `npm run test:py`. Expected: PASS.
- [ ] **Step 5: Try it on ComfyUI** (no GPU run; the controller does this step, not the implementer): Raynold's standalone ComfyUI is the portable install at `C:\ComfyUI` (ComfyUI v0.45.0, embedded Python 3.13 with PyAV 18.1, serving `http://127.0.0.1:8188`, rgthree-comfy installed, ComfyUI-KJNodes not). Link the worktree into `C:\ComfyUI\ComfyUI\custom_nodes\SimpliJutsu` with a directory junction, ask Raynold before restarting his ComfyUI, then open `http://127.0.0.1:8188/simplijutsu` and check: the page loads, the three modes list, people and things name ComfyUI-KJNodes with its link, a clip uploads, probes and shows its strip. A run that uses the GPU for more than 2 minutes waits for Raynold's go. Remove the junction afterwards unless he wants it kept.
- [ ] **Step 6: Commit**: `feat(comfy): the standalone studio page, served by ComfyUI`.

### Task 12: README, docs and release pieces

**Files:**
- Modify: `README.md`, `CLAUDE.md`, `package.json` and `simpligen-plugin.json` versions stay `0.1.0` (the first release carries both), `tests/build.test.mjs` (pyproject version check, Task 3)
- Create: `docs/release.md` (the release steps, for the builder and Raynold)

- [ ] **Step 1: README.** Intro: SimpliJutsu is an open-source video swap studio (people, things, motion) that runs on your own PC. Then **Option A: Standalone** (ComfyUI v0.42.0 or later; rgthree-comfy and ComfyUI-KJNodes; a GPU that runs MiniMax H3 and LTX 2.3, with the preset requirements: 12 GB VRAM minimum, 48 GB system RAM; install with ComfyUI Manager or `git clone https://github.com/SimpliGen/SimpliJutsu` into `custom_nodes`, restart, open `http://127.0.0.1:8188/simplijutsu`; the studio installs the model files from a click into ComfyUI's own model folders and names anything else it needs). **Option B: Inside SimpliGen** (SimpliGen 1.103.0 or later; Settings, Plugins, paste the repository link; SimpliGen sets up the engine and models). Then the consent note (only swap people who agreed), Build and test (`npm install`, `npm run build`, `npm test`, `pip install -r requirements-dev.txt`, `npm run test:py`), and Licence (Apache 2.0). No em dashes.
- [ ] **Step 2: CLAUDE.md.** Layout gains `src/shared/`, `src/comfy/`, `simplijutsu_comfy/`, `web/` (built and committed; `tests/web.test.mjs` keeps it fresh), `tests_py/`; Rules gain the ComfyUI host boundary and the Python side's limits (Global Constraints); "No cloud" stays, with the model downloads the user starts as the one exception; Testing gains the standalone route.
- [ ] **Step 3: `docs/release.md`**: tag `v0.1.0` from `port` after merge; the GitHub release carries `dist/simpligen-plugin.zip` (Option B) and the same tag is the standalone version; Comfy Registry publish (`comfy node publish`) is a separate step Raynold approves; the repository going public is Raynold's.
- [ ] **Step 4: Run** `npm test`, `npm run test:py`, and the name rule over the whole tree. Expected: PASS.
- [ ] **Step 5: Commit**: `docs: Option A standalone and Option B inside SimpliGen`.

## Left to the builder (decided here)

- Run progress shared between the hosts: `src/shared/runProgress.mjs` (Task 1).
- Python layout: `simplijutsu_comfy/` with `paths`, `catalog`, `installer`, `clips`, `run_media`, `routes`, and `comfy_bindings` as the only ComfyUI import; downloads with the standard library.
- `web/` freshness: a test over a sources hash (Task 11), so a git install always gets the page its sources describe.
- Trims and strips are cached under `input/simplijutsu/cache/` by source size, mtime and the ask.
- Calls made in this plan: scene cuts are not detected standalone (`cuts: []`); a chained run cut off by a page reload is lost, not resumed; a cut-out picture is copied into the input folder rather than read from the output folder.
