# Contributing to SimpliJutsu

Thanks for helping. Bug reports, ideas and pull requests are all welcome.

## Reporting a bug or asking for something

Open an issue with one of the forms. For a bug, say which mode you used, whether you run SimpliJutsu standalone in ComfyUI or inside SimpliGen, your ComfyUI version, and your GPU and its VRAM.

If you attach a clip or a picture, only use people who agreed to it, or AI-made people. The same rule as the studio's consent note applies here.

Found a security problem? Do not open an issue: see [SECURITY.md](SECURITY.md).

## Building and testing

```sh
npm install
npm run build
npm test
pip install -r requirements-dev.txt
npm run test:py
```

`npm run build` writes the plugin zip `dist/simpligen-plugin.zip` and the standalone page in `web/`. If your change touches the page, commit the rebuilt `web/` too, because a git install serves the committed files.

## Pull requests

- Open pull requests against the `port` branch.
- Keep a pull request to one change, with tests for what it changes.
- Words people read in the studio or in the docs use no em dashes, en dashes or double-dash asides. Use a comma, a colon, a full stop or brackets instead.
- By opening a pull request you agree that your contribution is licensed under the Apache License 2.0, like the rest of the project.
