# Releasing SimpliJutsu

This file describes the steps. Nothing here runs by itself, and the last two steps are Raynold's decisions.

The first release is `0.1.0`. `package.json`, `simpligen-plugin.json` and `pyproject.toml` all carry it, and `tests/build.test.mjs` keeps `pyproject.toml` equal to `package.json`.

1. Merge the work into `port` and check out `port`.
2. Run `npm install`, `npm run build`, `npm test` and `npm run test:py`. All must pass. If `npm run build` changed `web/`, commit it, because a git install serves the committed `web/`.
3. Tag `v0.1.0` from `port`. The tag is both the plugin version (Option B) and the standalone version (Option A).
4. Create the GitHub release for the tag and attach `dist/simpligen-plugin.zip`. SimpliGen installs the plugin from it.
5. Publish to the Comfy Registry with `comfy node publish`, using the `[tool.comfy]` entry in `pyproject.toml`. This is a separate step that Raynold approves.
6. Making the repository public is Raynold's call.

Before a later release, raise the version in all three files together and keep `MIN_SIMPLIGEN` and `MIN_COMFYUI` in `src/shared/versions.mjs` in step with `requires-comfyui` in `pyproject.toml`.
