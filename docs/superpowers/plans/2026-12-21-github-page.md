# The GitHub Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the SimpliJutsu repository page ready for going public: a README in direction A with demo loops, the community files, and the repository's own metadata.

**Architecture:** Everything is files in the repo plus a few repository settings. Media is made once by one small script (`scripts/media.mjs`, ffmpeg and ImageMagick behind pure argument builders) so a loop can be remade the same way later. A docs test keeps the page honest: links resolve with exact case, numbers match the code, no banned punctuation.

**Tech Stack:** Markdown, Node 20 `node --test`, ffmpeg 8, ImageMagick 7, `gh` CLI, SimpliGen (for the AI-made material and the swaps).

**Spec:** `docs/superpowers/specs/2026-12-21-github-page-design.md`

## Global Constraints

- No em dashes, no en dashes and no ` -- ` asides in any file this plan writes, in commits too.
- Every person, thing and picture in a demo is AI-made with SimpliGen; no real person's likeness anywhere.
- The swaps run in SimpliGen's copy of the plugin; `C:\ComfyUI` is not changed. Raynold starts the People swap; any GPU run over two minutes waits for his go.
- Nothing that oversells: every sentence on the page is backed by code or the current README.
- The badge for ComfyUI reads the version in `src/shared/versions.mjs` `MIN_COMFYUI` (`0.42.0`, shown as `v0.42+`).
- No tracked file may contain the plugin's earlier name or the old studio's name (`tests/name.test.mjs`).
- Work lands on `port`; nothing is pushed or published from the plan.

## Review Focus

- A visitor on GitHub's light theme: the logo is white on transparent, so the README must show `docs/media/logo.png` (the tile), never `icon.png`. Pinned by `readme shows the logo tile, not the bare icon`.
- A link that works on Windows but 404s on GitHub because of letter case. Pinned by `every local link in the README names a tracked file with exact case`.
- A slow page: loops too heavy to start. Pinned by `media stays within budget` (each file at most 6 MB, all of `docs/media` at most 20 MB).
- The page drifting from the code (the ComfyUI floor). Pinned by `the ComfyUI badge matches MIN_COMFYUI`.
- Facts lost in the rewrite (upload flag, working folders, header guard). Pinned by `the README keeps the details it had`.

---

### Task 1: Community files and descriptions

**Files:**
- Create: `CONTRIBUTING.md`, `SECURITY.md`, `.github/ISSUE_TEMPLATE/bug.yml`, `.github/ISSUE_TEMPLATE/idea.yml`, `.github/ISSUE_TEMPLATE/config.yml`
- Modify: `package.json` (`description`), `pyproject.toml` (`description`)
- Test: `tests/docs.test.mjs`

**Interfaces:**
- Produces: `tests/docs.test.mjs` with a helper `DOC_FILES` (array of repo-relative paths the dash rule covers); Task 4 adds `README.md` to it and adds its README tests to the same file.

- [ ] **Step 1: Write the failing tests** in `tests/docs.test.mjs`:
  - `no doc uses em dashes, en dashes or double-dash asides`: for each file in `DOC_FILES = ['CONTRIBUTING.md', 'SECURITY.md', '.github/ISSUE_TEMPLATE/bug.yml', '.github/ISSUE_TEMPLATE/idea.yml']`, assert the text matches none of `/\u2014/`, `/\u2013/`, `/ -- /`.
  - `descriptions say standalone first`: `package.json` description and `pyproject.toml` description both equal `Swap people, things and motion in your videos. Open source, runs locally inside ComfyUI.`
  - `security policy points at private reporting`: `SECURITY.md` contains `https://github.com/SimpliGen/SimpliJutsu/security/advisories/new`.
- [ ] **Step 2: Run** `node --test tests/docs.test.mjs`. Expected: FAIL (files missing, descriptions differ).
- [ ] **Step 3: Write the files.**
  - `CONTRIBUTING.md`: how to build and test (the five commands from the README's Build and test section), that a pull request goes against `port`, that UI copy follows the no-dash rule, and that the consent note applies to examples in issues too (no real people's likeness in attached clips).
  - `SECURITY.md`: report privately through the advisory link above, not in a public issue; what is in scope (the page's routes, file handling, the model installer); supported version is the latest release.
  - Issue forms: `bug.yml` (fields: what happened, steps, mode, ComfyUI version, GPU and VRAM, standalone or SimpliGen), `idea.yml` (what you want to do, why). `config.yml`: `blank_issues_enabled: false`.
  - Both descriptions: the exact string from Step 1.
- [ ] **Step 4: Run** `npm test`. Expected: all pass, including `tests/name.test.mjs`.
- [ ] **Step 5: Commit** `docs: contributing, security policy, issue forms, standalone-first descriptions`.

### Task 2: Media script and the logo tile

**Files:**
- Create: `scripts/media.mjs`, `docs/media/logo.png`
- Test: `tests/media.test.mjs`

**Interfaces:**
- Produces, all pure, each returning `{ tool: 'ffmpeg' | 'magick', args: string[] }`:
  - `loopArgs({ input, output, start, seconds, width, fps = 12 })`: one clip to a looping GIF.
  - `pairArgs({ left, right, output, start, seconds, width, fps = 12 })`: two clips side by side (each scaled to `width / 2`, same height), one looping GIF.
  - `tileArgs({ icon, output, size = 128 })`: the icon centred at 70% on a rounded tile with a violet `#7c3aed` to cyan `#0e7490` diagonal gradient.
  - `cardArgs({ tile, frame, output })`: a 1280x640 PNG, the frame filling the right half, the tile and the name `SimpliJutsu` and the line `Swap people, things and motion in your videos.` on a dark `#0d1117` left half.
  - CLI: `node scripts/media.mjs <loop|pair|tile|card> --key value ...` runs the tool and exits non-zero on failure.

- [ ] **Step 1: Write the failing tests** in `tests/media.test.mjs`:
  - `loopArgs cuts, scales and loops`: args include `-ss` `start`, `-t` `seconds`, a filter containing `fps=12`, `scale=<width>:-2`, `palettegen` and `paletteuse`, and `-loop` `0`; tool is `ffmpeg`.
  - `pairArgs puts two clips side by side`: filter contains `hstack=inputs=2` and `scale=<width/2>:-2` for both inputs.
  - `tileArgs and cardArgs size their output`: tile args contain `128x128`; card args contain `1280x640`; both tools are `magick`.
  - `every builder refuses a missing input`: each throws on an empty `input`/`left`/`icon`/`frame`.
- [ ] **Step 2: Run** `node --test tests/media.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `scripts/media.mjs` with the four builders and the CLI (`execFileSync` on the returned tool and args).
- [ ] **Step 4: Run** `node --test tests/media.test.mjs`. Expected: PASS.
- [ ] **Step 5: Make the tile:** `node scripts/media.mjs tile --icon icon.png --output docs/media/logo.png`. Check it by eye on a white and a dark background.
- [ ] **Step 6: Commit** `build: media script for the README loops, and the logo tile`.

### Task 3: Demo material, swaps, loops, screenshot and card (controller, with Raynold)

Not a subagent task: it uses SimpliGen and Raynold's GPU.

**Files:**
- Create: `docs/media/people.gif`, `docs/media/things.gif`, `docs/media/motion.gif`, `docs/media/studio.png`, `docs/media/social.png`
- Scratch only (never committed): the raw clips and pictures, in the session scratchpad under `demo/`.

**Interfaces:**
- Consumes: `scripts/media.mjs` from Task 2.
- Produces: the five files above, at exactly these names (Task 4 links them).

- [ ] **Step 1: Make the material with SimpliGen** (its MCP tools, local runs, each under two minutes or with Raynold's go): a 16:9 clip of about 5 s of an AI-made adult person moving clearly (walking toward the camera or turning); a portrait of a second AI-made adult person; a clip with a clear object in it and a picture of a replacement object; a picture for Motion (for example a painted character). Record each jobId.
- [ ] **Step 2: Raynold runs the three swaps** in SimpliGen's SimpliJutsu with that material (People, Things, Motion). Copy each take into scratch.
- [ ] **Step 3: Make the loops:** `pair` for People (source left, result right, `width 960`), `pair` for Things (`width 640`), `pair` for Motion (picture held as a still on the left, result right, `width 640`). Pick the best 3 to 4 s of each. Check each plays smoothly and fits the budget in the Review Focus.
- [ ] **Step 4: Screenshot** the standalone page at `http://127.0.0.1:8188/simplijutsu` with the People clip loaded and the mode picked, at a 1440x900 window, saved as `docs/media/studio.png` (PNG, under 1 MB after `magick -strip -quality 90`).
- [ ] **Step 5: Card:** `card` with the tile and the best People result frame, to `docs/media/social.png`.
- [ ] **Step 6: Commit** `docs: demo loops, studio screenshot and social card` (only `docs/media/`).

### Task 4: The README

**Files:**
- Modify: `README.md` (rewrite)
- Create: `docs/details.md` (only if the detail sections make the README too long; otherwise they stay in the README below the FAQ)
- Test: `tests/docs.test.mjs` (extend)

**Interfaces:**
- Consumes: `docs/media/logo.png`, `people.gif`, `things.gif`, `motion.gif`, `studio.png` (Tasks 2 and 3); `MIN_COMFYUI` from `src/shared/versions.mjs`.

- [ ] **Step 1: Extend the tests** in `tests/docs.test.mjs` (add `README.md` to `DOC_FILES`):
  - `every local link in the README names a tracked file with exact case`: collect `src="..."` and `](...)` targets that are not `http`, `#` or `mailto`; each must appear verbatim in `git ls-files`.
  - `readme shows the logo tile, not the bare icon`: contains `docs/media/logo.png`, not `icon.png`.
  - `media stays within budget`: each file in `docs/media` at most 6 MB, all together at most 20 MB.
  - `the ComfyUI badge matches MIN_COMFYUI`: the badge text is `v` plus the major.minor of `MIN_COMFYUI` plus `+`.
  - `the sections come in order`: headings `## Install`, `## What you need`, `## How it works`, `## Inside SimpliGen`, `## Only swap people who agreed`, `## FAQ` appear in that order.
  - `the README keeps the details it had`: contains `--max-upload-size`, `output/simplijutsu/`, `input/simplijutsu/`, `X-SimpliJutsu`, `git clone https://github.com/SimpliGen/SimpliJutsu`, `https://github.com/SimpliGen/SimpliJutsu` after `Settings, Plugins`.
- [ ] **Step 2: Run** `node --test tests/docs.test.mjs`. Expected: FAIL on the new tests.
- [ ] **Step 3: Rewrite `README.md`** in the spec's order (sections 1 to 10), with HTML `<p align="center">` for the top block and the loops. Badges from shields.io: licence `Apache 2.0`, `ComfyUI v0.42+`, `runs 100% local`, and the GitHub release badge for `SimpliGen/SimpliJutsu`. Captions as in the mockup; the People caption says both people are AI-made. FAQ entries as `<details>`: Does it work on my card? (12 GB minimum, 16 GB recommended, 48 GB RAM); Where do my results go? (`output/simplijutsu/`, one folder per take); Why does it not show up as a node? (it is a page, defines no nodes); Can I run it without a GPU? (no); Is anything uploaded? (no, only the model download you start). The current README's remaining detail goes below the FAQ under `## More details`.
- [ ] **Step 4: Run** `npm test`. Expected: all pass.
- [ ] **Step 5: Look at it rendered:** render with `gh api markdown -f mode=gfm -F text=@README.md` into a scratch HTML page wrapped in GitHub's markdown stylesheet, with `<base>` pointing at the repo folder so the media loads, and check it in the browser in the light and the dark theme.
- [ ] **Step 6: Commit** `docs: the README shows the three modes first`.

### Task 5: Repository settings (controller)

- [ ] **Step 1:** `gh repo edit SimpliGen/SimpliJutsu --description "Swap people, things and motion in your videos. Open source, runs locally inside ComfyUI." --add-topic comfyui,comfyui-custom-nodes,video-to-video,video-editing,ai-video,generative-ai,open-source`.
- [ ] **Step 2:** turn on private vulnerability reporting: `gh api -X PUT repos/SimpliGen/SimpliJutsu/private-vulnerability-reporting`.
- [ ] **Step 3:** Raynold uploads `docs/media/social.png` under Settings, General, Social preview (GitHub has no API for it).
- [ ] **Step 4:** check: `gh repo view SimpliGen/SimpliJutsu --json description,repositoryTopics` shows both.
