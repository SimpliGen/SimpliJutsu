# CLAUDE.md

SimpliJutsu is a video swap studio in its own repo. It runs three ways from one code base: as a SimpliGen plugin (Option B), standalone as a ComfyUI custom node serving its page at `/simplijutsu` (Option A), and as card nodes a ComfyUI user wires into their own graph. Apache 2.0, copyright 2026 SimpliGen, the Python side included.

## Layout

- `src/main.jsx`: the bundle entry (esbuild, React 18, automatic JSX). It hands the prompting guides to `src/host/start.jsx`, which reads `app.info` (language, theme), the saved session, builds the host and slots and mounts the page.
- `src/editor/`: the editor. UI and editing logic only.
- `src/host/`: the SimpliGen adapter. The only place that imports `@simpligen/plugin-toolkit` (`tests/page.test.mjs` keeps it so). The host is made once per page; a language change gives the editor a new host object whose `t` reads the moved translator, never a new host (that would drop the runs and the session). Wiring that needs no DOM lives in `pageWiring.mjs`.
- `src/shared/`: what both hosts need and neither owns: the recipes read from a pack (`recipes.mjs`), run progress (`runProgress.mjs`), the session store, and the page parts that touch neither SimpliGen nor ComfyUI (`page/`: guide panel, error boundary, theme, closing). It imports neither the toolkit, `src/host/` nor `src/comfy/` (`src/shared/boundary.test.mjs` keeps it so).
- `src/comfy/`: the ComfyUI adapter, the standalone counterpart of `src/host/`. It talks to ComfyUI over HTTP and its socket and to the Python side's `/simplijutsu/api/` routes. It imports nothing from `src/host/`. What both hosts need lives in `src/shared/` (for example the whole-clip rule in `clipWindow.mjs`).
- `simplijutsu_comfy/`: the Python side, ComfyUI's host process. `paths` (handles and allowed roots), `catalog` (the pack's files and the background removal model), `installer` (model downloads), `uploads`, `clips` and `run_media` (PyAV media work behind the same contract as SimpliGen's `RunMedia`), `routes`, and `comfy_bindings`, the only module that imports ComfyUI. The repo root `__init__.py` registers the routes and the nodes of `simplijutsu_nodes/`.
- `simplijutsu_nodes/`: the ComfyUI nodes. `h3_handoff` (the studio holds a long run together with it) and the card nodes: `card_nodes` (Swap a Person, Swap a Thing, Motion Transfer, Finish Clip), with `card_text` (the card's wording, sizes and limits, read from the pack, never copied) and `card_math` (the workflows' frame, size and resampling math, tested against the workflows' own expressions). A card node does only the card's part; the user brings the loaders, LoRAs, sampler and decode, so any model works. It reaches ComfyUI only through `card_nodes.core()` and imports without torch, so the suite tests it with a fake. The card nodes register only when ComfyUI has MiniMax H3's own nodes.
- `web/`: the built standalone page (`scripts/build-web.mjs`), committed so a git install works without Node. `tests/web.test.mjs` fails when it is older than its sources: run `npm run build` and commit `web/`.
- `tests_py/`: pytest for the Python side (`npm run test:py`).
- `docs/release.md`: the release steps.
- `src/copy/`: the translator for user-facing strings, reading `locales/<lang>.json`.
- `locales/<lang>.json`: translations.
- `packs/`: the preset pack and its workflows.
- `guides/`: prompt guides.
- `scripts/build-zip.mjs`: builds `main.js`, `style.css` and `dist/simpligen-plugin.zip`. `FILES` lists every zip entry; add new shipped files there.
- `tests/`: `node --test`. A `.jsx` module is tested with `tests/support/importJsx.mjs` (esbuild, packages external) and `react-dom/server`.

## Rules

- Name rule: the old studio this was ported from is never named in any tracked file, path or commit message. `tests/name.test.mjs` enforces it over `git ls-files`. `.superpowers/` is git-ignored scratch.
- Editor boundary: `src/editor/` never imports the toolkit or touches the host. It talks to a host interface that `src/host/` implements, so the editor can be tested and replaced without SimpliGen.
- No cloud: everything runs on the user's PC. No cloud presets, no cloud pricing. The one network use is the model download the user starts from the studio (standalone). A plugin page cannot reach the network anyway.
- ComfyUI host boundary: the standalone page reaches files only by handle (`input/simplijutsu/...` or `output/simplijutsu/...`, forward slashes, relative to ComfyUI's input or output folder). Anything else is refused with 400. Every state-changing route needs the `X-SimpliJutsu` header, and ComfyUI's own origin check guards the routes.
- Python side limits: its nodes are the ones in `simplijutsu_nodes/` (a card node never presets a model or hides the graph: SimpliGen is the closed box, the nodes are not), pip installs nothing, runs no shell, imports no user code, and writes only under `input/simplijutsu/`, `output/simplijutsu/` and the model folders the pack (or the background removal entry) names. A model file present under the preset's name is never replaced or deleted; downloads go to `<name>.part` and are renamed after the size and sha256 match. It must run on Python 3.10 to 3.13 and PyAV 17.0 or later.
- Minimum versions live in `src/shared/versions.mjs` (`MIN_SIMPLIGEN`, `MIN_COMFYUI`); `pyproject.toml` carries the ComfyUI minimum and the same version as `package.json`.
- No inline scripts or inline event handlers in `index.html` (the plugin CSP forbids them).
- No em dashes, en dashes or double-hyphen asides in any user-facing text or docs.
- `main.js` and `style.css` in the repo root are build outputs and git-ignored. `web/` is a build output that is committed.

## Testing the standalone route

`npm test` and `npm run test:py` cover it without ComfyUI (the Python side runs against fakes, the page against `src/comfy/fakeComfy.fixture.mjs`). To try it for real, put this folder (or a clone) in ComfyUI's `custom_nodes`, restart ComfyUI and open `http://127.0.0.1:8188/simplijutsu`. Rebuild with `npm run build` after changing page sources.

## Testing against SimpliGen

Build (`npm run build`), then in a SimpliGen checkout or install (1.103.0 or later) use Settings, Plugins, Load from folder and pick this folder. Rebuild and reload after each change.
