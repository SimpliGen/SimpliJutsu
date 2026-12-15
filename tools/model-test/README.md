# SimpliJutsu model test

This is the model test harness from 2026-11-28 that picked the models each SimpliJutsu recipe uses.

The choice was made by Raynold's blind judging. Dev tooling, never shipped. Inputs and outputs live in
`M:/simplijutsu-test/` (D: is nearly full), never in git.

## Steps

1. Start a test ComfyUI on port 8288 from the app's engine with its own folders:
   `M:/SimpliGen/engine/python/python.exe main.py --port 8288 --output-directory M:/simplijutsu-test/comfy-out --input-directory M:/simplijutsu-test/comfy-in --temp-directory M:/simplijutsu-test/comfy-tmp --extra-model-paths-config M:/simplijutsu-test/extra_paths.yaml --disable-auto-launch --disable-cuda-malloc`
   (run from `M:/SimpliGen/engine/ComfyUI`; `extra_paths.yaml` maps `geometry_estimation` for LTX's MoGe, which the
   app's own paths file does not).
2. `node check.mjs`: every candidate's model files present (downloads listed with their URLs otherwise).
3. `node export-api.mjs <template.json> workflows/raw/<name>.api.json ...`: ComfyUI's templates (editor format, with
   subgraphs) to API format, through ComfyUI's own frontend in headless Chromium. Then `node build-workflows.mjs`:
   each candidate's runnable workflow with `{{placeholders}}`, unused nodes pruned.
4. `node make-refs.mjs`: the reference pictures in `refs.json` (Qwen Image 2.1).
5. `node prepare.mjs`: each case's clip cut and normalised to 24 fps CFR, first frames kept; `node make-first-frames.mjs`:
   LTX's edited first frames (Qwen Image 2.1 edit).
6. `node run.mjs [--candidate <id>] [--only <case>] [--round r1]`: every candidate on every case of its modes,
   resumable, logged to `M:/simplijutsu-test/runs-<round>.jsonl`.
7. `node pages.mjs --round r1`: one blind page per mode (`Engine/reference/scripts/ab_page.py --group`).
8. `node tally.mjs --round r1 --mode people --picks <copied picks.json>`: the results table.

Tests: `node --test lib/*.test.mjs`.

## Candidates

See `candidates.json`. Workflows come from ComfyUI's own templates where one exists, and from the_frizzy1's MIT
workflow for the H3 Character Swap LoRA.
