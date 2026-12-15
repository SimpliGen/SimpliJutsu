# SimpliJutsu

SimpliJutsu is a SimpliGen plugin for swapping the people, things or motion in a video clip, on your own PC. Pick a clip, mark what to change, choose a replacement, and SimpliGen runs it locally. Nothing is uploaded to a cloud service.

## Install

In SimpliGen 1.99.0 or later, open Settings, Plugins, and add `github.com/SimpliGen/SimpliJutsu`.

## Build and try it

```sh
npm install
npm run build
```

This bundles `src/main.jsx` into `main.js` and `style.css`, and writes `dist/simpligen-plugin.zip` with `simpligen-plugin.json` at the root.

To load it from a folder: in SimpliGen open Settings, Plugins, Load from folder, and pick this folder after building.

## Test

```sh
npm test
```

## Licence

Apache License 2.0, copyright 2026 SimpliGen. See `LICENSE`.
