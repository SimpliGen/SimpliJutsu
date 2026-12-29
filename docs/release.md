# Releasing SimpliJutsu

This file describes the steps. Nothing here runs by itself, and the last two steps are Raynold's decisions.

The first release is `0.1.0`. `package.json`, `simpligen-plugin.json` and `pyproject.toml` all carry it, and `tests/build.test.mjs` keeps `pyproject.toml` equal to `package.json`.

1. Merge the work into `port` and check out `port`.
2. Run `npm install`, `npm run build`, `npm test` and `npm run test:py`. All must pass. If `npm run build` changed `web/`, commit it, because a git install serves the committed `web/`.
3. Tag `v0.1.0` from `port`. The tag is both the plugin version (Option B) and the standalone version (Option A).
4. Create the GitHub release for the tag and attach `dist/simpligen-plugin.zip`. SimpliGen installs the plugin from it.
5. The Comfy Registry: `.github/workflows/publish-registry.yml` publishes the version in `pyproject.toml` when a change to it lands on `main`, with the repo secret `REGISTRY_ACCESS_TOKEN` (the `simpligen` publisher's key). To publish by hand, use Run workflow on the Actions tab. A new version waits for the registry's review before ComfyUI Manager lists it.
6. Making the repository public is Raynold's call.

Before a later release, raise the version in all three files together and keep `MIN_SIMPLIGEN` and `MIN_COMFYUI` in `src/shared/versions.mjs` in step with `requires-comfyui` in `pyproject.toml`.
