# Security policy

## Reporting a problem

Please report security problems privately, not in a public issue:
https://github.com/SimpliGen/SimpliJutsu/security/advisories/new

Say what you found, how to reproduce it and what it lets someone do. We reply as soon as we can and keep you posted until it is fixed.

## What is in scope

- The page's routes inside ComfyUI (everything under `/simplijutsu`).
- How SimpliJutsu handles files: uploads, trimmed clips, cut-outs and the folders under `input/simplijutsu/` and `output/simplijutsu/`.
- The model installer: what it downloads, where it writes and how it checks the files.
- The plugin when it runs inside SimpliGen.

Problems in ComfyUI itself, in a node pack or in SimpliGen belong to those projects.

## Supported versions

Only the latest release gets security fixes.
