# SimpliJutsu card nodes for ComfyUI: design

Date: 2026-12-27. Status: draft for Raynold's review.

## Intent

SimpliJutsu reaches people three ways:

1. **SimpliGen plugin.** The easy way: a closed box that picks the models and does everything.
2. **Standalone studio page.** Served by ComfyUI at `/simplijutsu`.
3. **Nodes in ComfyUI's graph (new).** Built in this design.

The new nodes are for people who live in the node editor and want control. Raynold, 2026-12-27:

> "the idea is not to make comfyui easy / approachable. thats the whole point. simpligen is the easy solution, comfyui is difficult. so instead of presetting models. allow the user to change the model etc."

> "the goal is we install something. not give the user a template"

So the nodes are real installed nodes, not shipped graphs. They come with the same `git clone` into `custom_nodes` that already installs the studio page. Each node does only the SimpliJutsu part of a card. The user wires everything else with ComfyUI's own nodes:

- model, text encoder and VAE loaders
- LoRAs
- guider, sampler, scheduler and steps
- decode

We suggest models in tooltips and the README, and that's all.

## Goals

- One node per MiniMax H3 card: **Swap a Person**, **Swap a Thing**, **Motion Transfer**.
- Each card node takes the user's own CLIP, video VAE and audio VAE, plus the clip, the picture and the user's words.
- Each card node returns what MiniMax H3's sampler needs: `positive` (CONDITIONING) and `latent` (LATENT), and also the final `prompt` (STRING) so the user can see and reuse it.
- One shared **SimpliJutsu Finish Clip** node. It takes the decoded frames and the source clip, cuts the frames to the clip's length, sets its frame rate and puts the clip's own sound back. It returns a VIDEO for ComfyUI's Save Video or any other video node.
- Results match the studio's for the same models, settings and seed. The node builds the same prompt, sizes and frame count the card's workflow builds.

## Non-goals

- **Long clips.** One pass only: up to 5 seconds, the cards' `maxSinglePassSeconds`. There is no scene chain in the nodes (Raynold: "short only").
- **Model loading or installing.** The nodes never load or download a model and never pick a file. The studio page still installs models for anyone who wants that.
- **Shipped templates or example graphs** as the deliverable. A short wiring example in the README is fine.
- **Changes to the studio page, the SimpliGen plugin or the card workflows.**
- **A third install way on simplijutsu.com.** That is a later copy change, not part of this build.

## Anti-goals

These would make it a failure even if it works:

- **A closed box.** A node that hides model choice or sampling.
- **A second copy of a card's wording that can drift from the studio's.**
- **Anything that changes what the SimpliGen plugin or the studio does.**

## Constraints

- **Card wording has one source.** It lives in `packs/simplijutsu-pack.json`: `promptPrefix`, `promptSuffix`, `promptDropLeading`, `promptDropTrailing` and `promptSwitches`. The nodes read it from there at load. They never copy the strings into Python.
- **Sizes come from the pack too.** The size list is the card's `resolutionOptions`, by label, with its per-aspect widths and heights.
- **Frame and size math matches the card's workflow**, so results match the studio's:
  - **Frame count:** snapped to MiniMax's 17k+5 grid within 124 to 362 frames. The source is the `h3_length` expression in `workflows/video_simplijutsu_*.json`.
  - **Reference frames:** scaled to the output's pixel budget (the `sgopt_ref_video_1__mp` and `__scale` nodes).
  - **Reference pictures:** capped the same way (the `sgopt_ref_image_1__mp` and `__scale` nodes).
  - **Frame rate:** the clip is brought to the reference frame rate the pack names (`referenceVideoFps`).

  The Python version of this math lives in one module, and a test checks it against the expressions in the workflow files. If a workflow changes, the test fails.
- **The card nodes call ComfyUI's own `MiniMaxH3ReferenceToVideo`** (in `comfy_extras/nodes_minimax_h3.py`) for the actual conditioning, with the same inputs the card's workflow gives it. They never copy its code.
- **Supported ComfyUI version:** v0.42.0 or later (the README's existing floor). If MiniMax H3's nodes are missing, the card nodes fail to load with a clear log line, and nothing else breaks. The H3 hand-off nodes already work this way (`__init__.py`).
- **Licence:** Apache 2.0, like the rest of SimpliJutsu.
- **Writing rule:** no dashes as asides in any text a user sees (tooltips, errors, README).

## Approaches considered

1. **Ready-made graphs plus small helper nodes:** example graphs in ComfyUI's Templates list, and helper nodes for the wording, fitting the clip and finishing. Rejected: Raynold wants an installed node, "not give the user a template".
2. **Ready-made graphs only.** Rejected for the same reason. The graphs would also be cluttered (85 nodes for People).
3. **One node per card that takes the user's own loaders and hands the sampler its conditioning. Chosen** (Raynold: "i would do the node one"). It's open where ComfyUI users want control (models, LoRAs, sampler, steps), and SimpliJutsu's wording and clip fitting stay correct inside the node.

## The nodes

All nodes live in the `SimpliJutsu` category, in a new module next to `simplijutsu_nodes/h3_handoff.py`, registered by the existing `__init__.py`.

### Swap a Person (`SimpliJutsuSwapPerson`)

Inputs:

- `clip` (CLIP): the MiniMax H3 text encoder from the user's loader, with any LoRA loader in between.
- `vae` (VAE): the video VAE.
- `audio_vae` (VAE): the audio VAE.
- `video` (VIDEO): the source clip. Anything past the first 5 seconds is cut, and the tooltip says so.
- `picture` (IMAGE): the character to put in, used as given. The studio cuts a picture's background out onto a light grey (`#EBEBEB`, BiRefNet) because the backdrop leaks into a swap. The node does not: the user wires a background removal node before it if they want that, and the tooltip and README say so (my call, from "not a black box").
- `second_view` (IMAGE, optional): a second picture of the same character, as the card's "Second view" slot (`acceptsReferenceImages.max: 2`). Capped and passed the same way as `picture` (my call).
- `who` (STRING, multiline): who to replace, for example "the woman in the green jacket". The node applies the card's drop rules and wraps the words in the card's prefix and suffix.
- `size` (combo from the pack, default the card's default tier). The aspect is picked from the clip the way the studio picks it.
- `green_screen` (BOOLEAN, default false): adds the card's green screen switch text.

Outputs: `positive`, `latent`, `prompt`.

### Swap a Thing (`SimpliJutsuSwapThing`)

The same as Swap a Person, with `what` in place of `who`, and no green screen switch (the card has none).

### Motion Transfer (`SimpliJutsuMotionTransfer`)

The same inputs as Swap a Person, minus `green_screen`. `picture` is the character, and the clip is the guide whose moves are copied. The words input is `scene` ("say where they are and what it looks like"), wrapped in the card's prefix and suffix.

Tooltip suggestion: load the motion transfer LoRA (`minimax_h3_motion_transfer_v1.0_ref2va.safetensors`) on the model. The node itself never loads it.

### Finish Clip (`SimpliJutsuFinishClip`)

Inputs:

- `images` (IMAGE): the decoded frames.
- `video` (VIDEO): the same source clip the card node got.
- `keep_sound` (BOOLEAN, default true).

Output: `video` (VIDEO) at the reference frame rate (24 fps, the pack's `referenceVideoFps`), because the card node resampled the clip to it and the model made frames at that rate. The frames are cut to `min(clip length, 5 s) × 24`, and the clip's own sound is trimmed to that length when `keep_sound` is on. A 30 or 60 fps source therefore comes out at 24 fps, at the right speed (my call; resampling back to the source rate is left out).

### Suggested wiring (for the README)

```
UNETLoader (minimax_h3) -> LoraLoaderModelOnly (turbo 4 step) -> BasicGuider
CLIPLoader (type minimax) --clip--> SimpliJutsu Swap a Person
VAELoader (video), VAELoader (audio) --> SimpliJutsu Swap a Person
LoadVideo --video--> Swap a Person and Finish Clip
LoadImage --picture--> Swap a Person
Swap a Person --positive--> BasicGuider, --latent--> SamplerCustomAdvanced
RandomNoise, KSamplerSelect (res_multistep), BasicScheduler (simple, 8 steps) --> SamplerCustomAdvanced
SamplerCustomAdvanced --> VAEDecode --> SimpliJutsu Finish Clip --> SaveVideo
```

The suggested models, LoRAs, sampler and steps are the ones the cards use today (the pack's `unet`, `clip`, `vae`, `audio_vae` and `loras`, with `res_multistep`, `simple`, 8 steps).

## Restyle a Clip: open

Restyle works differently from the other three. It chains two models:

1. **Qwen Image 2.1 redraws the first frame in the new look.** Its instruction is built from two TextGenerate descriptions.
2. **LTX 2.3 animates that frame,** with an IC-LoRA and a MoGe depth guide.

One conditioning node can't cover it. Proposed (my call, pending Raynold): ship the three MiniMax H3 card nodes and Finish Clip first. Restyle follows in a design of its own, probably as two nodes, one per stage.

## Testing and verification

- **Unit tests with pytest, in the existing Python suite (`npm run test:py`).** They cover:
  - Prompt assembly against the pack, including the drop rules and the green screen switch.
  - The frame math against the expressions in the workflow files.
  - Size and aspect picking.
  - The 5 second cut.
  - Finish Clip's frame cut, frame rate and sound trim, on small tensors.
  - The fallback when MiniMax H3's nodes are missing.

  Calls into `MiniMaxH3ReferenceToVideo` are checked for the inputs they receive, not run.
- **One real run per card in ComfyUI at 480p,** wired as in the README, compared by eye with the studio's result for the same clip, picture and seed. These are GPU runs over 2 minutes, so Raynold gives the go first.
- **The SimpliGen plugin zip and the studio page behave as before.** Their existing tests still pass.

## Docs

- **README:** a new "Use it as nodes" section with the wiring above and the suggested models.
- **README fixes:** the two lines that say SimpliJutsu "defines no ComfyUI nodes" (lines 124 and 144) are already wrong, because of the H3 hand-off nodes. They are corrected to name all the nodes it adds.

## Left to the builder

- The node API style. The existing `h3_handoff.py` uses the classic `INPUT_TYPES` style, and ComfyUI's own MiniMax nodes use `comfy_api` `io.ComfyNode`. Match what calling `MiniMaxH3ReferenceToVideo` needs.
- How the clip is resampled to the reference frame rate. Use ComfyUI's own video and image utilities where they exist.
- Module and test file names. Tooltip wording, within the writing rule.
