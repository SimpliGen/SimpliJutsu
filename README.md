# SimpliJutsu

SimpliJutsu is an open-source video swap studio for your own PC. Pick a clip, mark what to change, choose a replacement, and it runs locally. It has four modes:

- **People**: swap a person in a clip for someone else (MiniMax H3).
- **Things**: swap an object or a character in a clip (MiniMax H3).
- **Restyle**: restyle a clip from a picture: the clip's movement and layout stay, the look comes from the picture (LTX 2.3, with Qwen Image 2.1 for the first frame).
- **Motion**: bring a picture to life with the moves of a clip: the picture's character, place and style stay, the motion and its timing come from the clip, and the clip's sound is kept (MiniMax H3, with the Motion Transfer LoRA).

Nothing is uploaded to a cloud service. The one network use is the model download you start yourself from the studio.

It runs two ways: standalone as a ComfyUI custom node (Option A), or as a SimpliGen plugin (Option B).

## Option A: Standalone, inside ComfyUI

You need:

- ComfyUI v0.42.0 or later.
- The node pack rgthree-comfy for every mode, and ComfyUI-KJNodes for People, Things and Motion. The studio shows what is missing, with a link to each. Install them with ComfyUI Manager.
- A GPU that runs MiniMax H3 and LTX 2.3. Each mode asks for at least 12 GB of VRAM (16 GB recommended) and 48 GB of system RAM, and downloads 40 to 58 GB of model files.

Install:

1. Run `git clone https://github.com/SimpliGen/SimpliJutsu` inside ComfyUI's `custom_nodes` folder (or use ComfyUI Manager's install from a git URL). ComfyUI Manager lists it by name only once it is published on the Comfy Registry.
2. Restart ComfyUI.
3. Open `http://127.0.0.1:8188/simplijutsu` (use your own address and port if they differ).

The studio checks each mode and names anything it still needs. One click installs the model files into ComfyUI's own model folders. Downloads run one at a time, resume after an interruption, and never replace a file you already have. SimpliJutsu defines no ComfyUI nodes, installs no Python packages and runs no shell commands.

Things worth knowing:

- Clips of any size upload through SimpliJutsu's own streamed upload (up to 8 GB), so you do not need ComfyUI's `--max-upload-size` flag.
- Background removal is optional. It uses ComfyUI's own RemoveBackground node and a model (BiRefNet, MIT) that the studio offers to install.
- Long clips run as a chain of scenes when ComfyUI has the MiniMax H3 guide node. Without that node, a long clip runs as one pass. If you reload the page while a chain runs, the page loses track of it. A single-pass run is picked up again.
- Results are saved under `output/simplijutsu/` in ComfyUI, one folder per take.
- The studio's working files live under `input/simplijutsu/` in ComfyUI: `uploads/` (your clips and pictures), `cache/` (trimmed clips and frame strips), `cutouts/` (pictures with the background removed; ComfyUI also keeps its own copy in `output/simplijutsu/cutouts/`) and `runs/` (each take's sound and scene pieces). Deleting a take removes its folder in `output/simplijutsu/` and in `runs/`. Uploads, the cache and cut-outs are not cleaned up yet: delete them by hand when you need the space.
- Every change the page makes carries an `X-SimpliJutsu` header, and ComfyUI's own origin check guards the routes. The page is therefore meant for the PC ComfyUI runs on. If you start ComfyUI with its own CORS or listen flags, you take on what those allow.

## Option B: Inside SimpliGen

You need SimpliGen 1.103.0 or later. Open Settings, Plugins, and paste the repository link `https://github.com/SimpliGen/SimpliJutsu`. SimpliGen sets up the engine and the models.

To load a build from a folder instead: run `npm install` and `npm run build`, then in SimpliGen open Settings, Plugins, Load from folder, and pick this folder.

## Only swap people who agreed

SimpliJutsu can put one person's likeness in place of another's in a video. Only swap people who agreed to it, and only share results that respect that agreement.

## Build and test

```sh
npm install
npm run build
npm test
pip install -r requirements-dev.txt
npm run test:py
```

`npm run build` writes the plugin zip `dist/simpligen-plugin.zip` and the standalone page in `web/`. The release steps are in `docs/release.md`.

## Licence

Apache License 2.0, copyright 2026 SimpliGen. See `LICENSE`.

The model files the studio downloads are not part of SimpliJutsu and keep their own licences. Motion uses the [Motion Transfer LoRA for MiniMax H3](https://huggingface.co/Alissonerdx/Minimax-H3-ComfyUI) by Alissonerdx, under the BFS Motion Transfer Community License 1.0: the videos you make may be used personally and commercially, but the LoRA may not be run as a hosted service. Motion therefore runs only on your own PC.
