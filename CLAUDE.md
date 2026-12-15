# CLAUDE.md

SimpliJutsu is a SimpliGen plugin (a video swap studio) in its own repo. Apache 2.0, copyright 2026 SimpliGen.

## Layout

- `src/main.jsx`: the bundle entry (esbuild, React 18, automatic JSX).
- `src/editor/`: the editor. UI and editing logic only.
- `src/host/`: the SimpliGen adapter. The only place that imports `@simpligen/plugin-toolkit`.
- `src/copy/`: the translator for user-facing strings, reading `locales/<lang>.json`.
- `locales/<lang>.json`: translations.
- `packs/`: the preset pack and its workflows.
- `guides/`: prompt guides.
- `scripts/build-zip.mjs`: builds `main.js`, `style.css` and `dist/simpligen-plugin.zip`. `FILES` lists every zip entry; add new shipped files there.
- `tests/`: `node --test`.

## Rules

- Name rule: the old studio this was ported from is never named in any tracked file, path or commit message. `tests/name.test.mjs` enforces it over `git ls-files`. `.superpowers/` is git-ignored scratch.
- Editor boundary: `src/editor/` never imports the toolkit or touches the host. It talks to a host interface that `src/host/` implements, so the editor can be tested and replaced without SimpliGen.
- No cloud: everything runs on the user's PC. No network calls, no cloud presets, no cloud pricing. A plugin page cannot reach the network anyway.
- No inline scripts or inline event handlers in `index.html` (the plugin CSP forbids them).
- No em dashes, en dashes or double-hyphen asides in any user-facing text or docs.
- `main.js` and `style.css` are build outputs and git-ignored.

## Testing against SimpliGen

Build (`npm run build`), then in a SimpliGen checkout or install (1.99.0 or later) use Settings, Plugins, Load from folder and pick this folder. Rebuild and reload after each change.
