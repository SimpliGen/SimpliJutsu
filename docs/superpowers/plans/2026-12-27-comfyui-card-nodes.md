# SimpliJutsu card nodes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship four ComfyUI nodes with SimpliJutsu: Swap a Person, Swap a Thing and Motion Transfer (each takes the user's own CLIP and VAEs and returns MiniMax H3 conditioning) plus Finish Clip (frames + source clip in, finished VIDEO out).

**Architecture:** Two pure modules hold everything that can be tested without torch or ComfyUI: `card_text.py` (the cards' wording, read from the pack) and `card_math.py` (frame, size and resampling math, checked against the workflow files' own expressions). `card_nodes.py` is a thin layer of four node classes that get ComfyUI's own nodes (`MiniMaxH3ReferenceToVideo`, `MiniMaxH3AddGuide`, `ImageScaleToTotalPixels`, `VideoFromComponents`) through one resolver, `core()`, which tests replace with fakes.

**Tech Stack:** Python 3.10+, ComfyUI v0.42.0+ custom node (classic `INPUT_TYPES` style, as `simplijutsu_nodes/h3_handoff.py`), pytest (`npm run test:py`, system Python without torch; numpy is available for stand in arrays).

**Spec:** `docs/superpowers/specs/2026-12-27-comfyui-card-nodes-design.md`

## Global Constraints

- Card wording is read from `packs/simplijutsu-pack.json` at load (`promptPrefix`, `promptSuffix`, `promptDropLeading`, `promptDropTrailing`, `promptSwitches`); no card string is copied into Python.
- Sizes come from the card's `resolutionOptions` (by `label`, with its per aspect `width`/`height`); the default is `defaultResolutionTier`.
- One pass only: at most the card's `sceneChain.maxSinglePassSeconds` (5) of the clip; the clip is brought to `referenceVideoFps` (24).
- The nodes never load, download or name a model file in code. Suggested models appear only in tooltips and the README.
- Conditioning is done by ComfyUI's own `MiniMaxH3ReferenceToVideo` (and `MiniMaxH3AddGuide` for Motion), never a copy of their code.
- ComfyUI v0.42.0 or later. If MiniMax H3's nodes cannot be imported, the card nodes are not registered and one log line says why; the H3 hand-off nodes and the studio keep working.
- Node ids: `SimpliJutsuSwapPerson`, `SimpliJutsuSwapThing`, `SimpliJutsuMotionTransfer`, `SimpliJutsuFinishClip`. Display names: `SimpliJutsu: Swap a Person`, `SimpliJutsu: Swap a Thing`, `SimpliJutsu: Motion Transfer`, `SimpliJutsu: Finish Clip`. Category: `SimpliJutsu`.
- No dashes as asides (no em dash, en dash or ` -- `) in any user facing text: tooltips, errors, README.
- Apache 2.0, like the rest of the repo. The studio page, the SimpliGen plugin zip and `workflows/*.json` are not changed.

## Review Focus

- A clip with no sound: the card nodes pass no audio and Finish Clip returns a silent video, no crash (Task 3 and Task 4 tests).
- A clip at an odd or missing frame rate (29.97, 60, 0 or None): resampled to 24 fps at the right speed; a rate outside 1 to 240 is read as 30, as `simplijutsu_comfy/clips.py` `cut_to` does (Task 2 test).
- A very short clip (1 to 30 frames): length still snaps to 124, Finish Clip cuts back to the clip's own frames (Task 2 and Task 4 tests).
- A portrait, square or ultra wide clip: the nearest aspect of the chosen size, with 21:9 only when the clip is wider than 2:1, as the studio's `nearestAspect` (Task 2 test).
- Words typed as the card's whole sentence ("Replace the man in red with my character.") or left empty: cleaned exactly as the studio cleans them; empty raises a clear error naming the input (Task 1 and Task 3 tests).

---

### Task 1: The cards' wording (`card_text.py`)

**Files:**
- Create: `simplijutsu_nodes/card_text.py`
- Test: `tests_py/test_card_text.py`

**Interfaces:**
- Produces:
  - `CARDS: dict[str, str]` = `{'people': 'simplijutsu-people', 'things': 'simplijutsu-things', 'motion': 'simplijutsu-motion'}`
  - `card_config(card: str) -> dict`: the preset's `video` object from the pack (pack read once, cached; path = repo root `packs/simplijutsu-pack.json`).
  - `card_prompt(card: str, words: str, switches: dict[str, bool] | None = None) -> str`: `''` when no words remain.
  - `size_labels(card: str) -> list[str]`, `default_size(card: str) -> str`
  - `single_pass_limits() -> tuple[float, int]`: `(max_seconds, reference_fps)` = `(5, 24)`, raising `ValueError` if the three cards disagree.

`card_prompt` is a port of SimpliGen's `SentenceTemplate.render` plus `configWithSwitches` (workflow-core `prompt/templates/sentence.ts` and `runOptions.ts`): trim the words and strip a trailing run of `.` and spaces; drop the longest `promptDropLeading` entry matching at the start (whole word, any case) and the longest `promptDropTrailing` entry matching at the end; drop a first word equal (any case) to the prefix's last word when more words follow; return `''` if nothing is left; else `prefix + words + suffix`, where suffix has the sentence of each switch set to `True` appended in `promptSwitches` key order, unknown switches ignored.

- [ ] **Step 1: Write the failing tests**

```python
from simplijutsu_nodes import card_text as ct

def test_people_prompt_wraps_words_in_the_card_sentence():
    v = ct.card_config('people')
    assert ct.card_prompt('people', 'the woman in the green jacket') == v['promptPrefix'] + 'the woman in the green jacket' + v['promptSuffix']

def test_people_prompt_drops_the_sentence_people_type_themselves():
    assert ct.card_prompt('people', 'Replace the man in red with my character.') == ct.card_prompt('people', 'man in red')

def test_prompt_drops_a_repeated_prefix_word():
    assert ct.card_prompt('things', 'the red mug') == ct.card_prompt('things', 'red mug')

def test_green_screen_switch_appends_its_sentence():
    v = ct.card_config('people')
    assert ct.card_prompt('people', 'man in red', {'greenScreen': True}).endswith(v['promptSuffix'] + v['promptSwitches']['greenScreen'])
    assert ct.card_prompt('people', 'man in red', {'unknown': True}) == ct.card_prompt('people', 'man in red')

def test_empty_words_give_an_empty_prompt():
    assert ct.card_prompt('motion', '  . ') == ''

def test_sizes_come_from_the_pack():
    assert ct.size_labels('people')[:4] == ['480p', '544p', '608p', '672p']
    assert ct.default_size('people') == '480p'

def test_single_pass_limits():
    assert ct.single_pass_limits() == (5, 24)
```

- [ ] **Step 2: Run to verify they fail**

Run: `python -m pytest tests_py/test_card_text.py -q` (from the repo root)
Expected: FAIL, `ModuleNotFoundError` or `ImportError` for `card_text`.

- [ ] **Step 3: Implement `simplijutsu_nodes/card_text.py`** with the interfaces above. It must import nothing from torch or ComfyUI.

- [ ] **Step 4: Run to verify they pass**

Run: `python -m pytest tests_py/test_card_text.py -q`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add simplijutsu_nodes/card_text.py tests_py/test_card_text.py
git commit -m "nodes: the cards' wording, read from the pack"
```

### Task 2: Frame, size and resampling math (`card_math.py`)

**Files:**
- Create: `simplijutsu_nodes/card_math.py`
- Test: `tests_py/test_card_math.py`

**Interfaces:**
- Consumes: `card_text.card_config`, `card_text.single_pass_limits`.
- Produces:
  - `snap_length(frames: int) -> int`: the `h3_length` expression, `min(362, max(124, max(5, a) + (17 - (max(5, a) - 5) % 17) % 17))`.
  - `ref_megapixels(w: int, h: int, out_w: int, out_h: int) -> float`: the `sgopt_ref_*__mp` expression, `max(0.01, min(w * h, out_w * out_h) / 1000000)`.
  - `nearest_aspect(w: int, h: int, keys: list[str]) -> str | None`: port of `src/editor/model/clipMath.mjs` `nearestAspect` (skip `21:9` unless `w / h > 2`; least `abs(log(ratio / key_ratio))`).
  - `output_size(card: str, label: str, clip_w: int, clip_h: int) -> tuple[int, int]`: the size's aspect nearest the clip, fallback `'16:9'`; unknown label raises `ValueError`.
  - `source_rate(fps) -> float`: `fps` as float when `1 <= fps <= 240`, else `30.0`.
  - `resample_indices(count: int, fps, target_fps: int, max_seconds: float) -> list[int]`: `n = max(1, floor(min(count / rate, max_seconds) * target_fps + 1e-9))` ticks, tick `k` takes source frame `min(count - 1, floor(k * rate / target_fps + 0.5))`, with `rate = source_rate(fps)`; `count == 0` raises `ValueError`.

- [ ] **Step 1: Write the failing tests**

```python
import json, re
from pathlib import Path
from simplijutsu_nodes import card_math as cm

REPO = Path(__file__).resolve().parent.parent

def _expression(card, node):
    text = (REPO / 'workflows' / f'video_simplijutsu_{card}.json').read_text(encoding='utf-8')
    block = text[text.index(f'"{node}"'):]
    return re.search(r'"expression": "([^"]*)"', block).group(1)

def test_snap_length_matches_every_cards_workflow():
    for card in ('people', 'things', 'motion'):
        expr = _expression(card, 'h3_length')
        for a in range(0, 400):
            assert cm.snap_length(a) == eval(expr, {'min': min, 'max': max}, {'a': a}), (card, a)

def test_ref_megapixels_matches_the_workflow():
    expr = _expression('people', 'sgopt_ref_video_1__mp')
    for w, h, ow, oh in [(1920, 1080, 864, 480), (320, 240, 864, 480), (1, 1, 640, 640)]:
        assert cm.ref_megapixels(w, h, ow, oh) == eval(expr, {'min': min, 'max': max}, {'a': w, 'b': h, 'c': ow, 'd': oh, 'e': 1})

def test_output_size_picks_the_clips_aspect():
    assert cm.output_size('people', '480p', 1920, 1080) == (864, 480)
    assert cm.output_size('people', '480p', 1080, 1920) == (480, 864)
    assert cm.output_size('people', '480p', 1000, 1000) == (640, 640)
    assert cm.output_size('people', '480p', 2560, 1080) == (992, 416)
    assert cm.output_size('people', '480p', 2000, 1000) == (864, 480)  # exactly 2:1 is not 21:9

def test_resample_to_24_fps():
    assert cm.resample_indices(120, 24, 24, 5) == list(range(120))
    assert cm.resample_indices(300, 30, 24, 5)[:5] == [0, 1, 3, 4, 5] and len(cm.resample_indices(300, 30, 24, 5)) == 120
    assert len(cm.resample_indices(600, 60, 24, 5)) == 120   # a 10 s clip is cut to 5 s
    assert len(cm.resample_indices(10, 24, 24, 5)) == 10      # a very short clip keeps its frames
    assert cm.resample_indices(90, 0, 24, 5) == cm.resample_indices(90, 30, 24, 5)
    assert cm.resample_indices(90, None, 24, 5) == cm.resample_indices(90, 30, 24, 5)
```

- [ ] **Step 2: Run to verify they fail**

Run: `python -m pytest tests_py/test_card_math.py -q`
Expected: FAIL, import error for `card_math`.

- [ ] **Step 3: Implement `simplijutsu_nodes/card_math.py`** with the interfaces above, no torch or ComfyUI imports.

- [ ] **Step 4: Run to verify they pass**

Run: `python -m pytest tests_py/test_card_math.py -q`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add simplijutsu_nodes/card_math.py tests_py/test_card_math.py
git commit -m "nodes: frame, size and resampling math, checked against the workflows"
```

### Task 3: The three card nodes and their registration

**Files:**
- Create: `simplijutsu_nodes/card_nodes.py`
- Modify: `__init__.py` (register the card nodes next to the H3 hand-off nodes, in their own `try`), `simplijutsu_nodes/__init__.py` (docstring names the card nodes)
- Test: `tests_py/test_card_nodes.py`

**Interfaces:**
- Consumes: Task 1 and Task 2 functions.
- Produces:
  - `core()`: returns an object with `reference_to_video(**kw) -> (positive, latent)`, `add_guide(**kw) -> positive`, `scale_to_total_pixels(image, megapixels: float) -> image` (calls `ImageScaleToTotalPixels` with `upscale_method='lanczos'`, `resolution_steps=1`), `video_from_components(images, audio, frame_rate: Fraction) -> VIDEO`. It imports `comfy_extras.nodes_minimax_h3`, `comfy_extras.nodes_post_processing` and `comfy_api.latest` (`InputImpl.VideoFromComponents`, `Types.VideoComponents`) lazily on first call and unwraps `io.NodeOutput` results. Tests monkeypatch `card_nodes.core`.
  - `PreparedClip` (dataclass): `frames` (IMAGE batch at 24 fps), `frame_count: int`, `audio: dict | None` (`{'waveform', 'sample_rate'}` trimmed to `frame_count / 24` s, `round(seconds * sample_rate)` samples), `width: int`, `height: int` (of the frames).
  - `prepare_clip(video) -> PreparedClip`: from `video.get_components()`, using `resample_indices(images.shape[0], components.frame_rate, 24, 5)` and `single_pass_limits()`.
  - `available() -> bool`: True only when `comfy_extras.nodes_minimax_h3` imports and has `MiniMaxH3ReferenceToVideo` and `MiniMaxH3AddGuide`.
  - `NODE_CLASS_MAPPINGS`, `NODE_DISPLAY_NAME_MAPPINGS` with the three card nodes (Task 4 adds Finish Clip).

Each card node (classic style, `FUNCTION = 'run'`, `CATEGORY = 'SimpliJutsu'`, `RETURN_TYPES = ('CONDITIONING', 'LATENT', 'STRING')`, `RETURN_NAMES = ('positive', 'latent', 'prompt')`):
- Required inputs: `clip` (CLIP), `vae` (VAE), `audio_vae` (VAE), `video` (VIDEO), `picture` (IMAGE), the words (STRING multiline: `who` for People, `what` for Things, `scene` for Motion), `size` (combo `size_labels(card)`, default `default_size(card)`). Optional: `second_view` (IMAGE) on People and Things; `green_screen` (BOOLEAN, default False) on People only.
- Tooltips must say: `video` uses at most the first 5 seconds, at 24 fps; `picture` is used as given, wire a background removal node before it to cut it out as the studio does; on Motion, load the motion transfer LoRA (`minimax_h3_motion_transfer_v1.0_ref2va.safetensors`) on the model; `clip`, `vae`, `audio_vae` name the suggested files from the pack (`clip`, `vae`, `audio_vae` fields).
- Run: prompt = `card_prompt(card, words, {'greenScreen': green_screen})`; empty raises `ValueError` naming the input, for example `Swap a Person needs who to replace, for example: the woman in the green jacket`. `w, h = output_size(card, size, prepared.width, prepared.height)`; `length = snap_length(prepared.frame_count)`; each picture scaled by `scale_to_total_pixels(img, ref_megapixels(img_w, img_h, w, h))` into `ref_images` as `ref_image_0`, `ref_image_1`.
  - People and Things: clip frames scaled by `scale_to_total_pixels(frames, ref_megapixels(prepared.width, prepared.height, w, h))` into `ref_videos={'ref_video_0': ...}`; `ref_video_audios={'ref_video_audio_0': audio}` only when the clip has sound. `reference_to_video(clip=, prompt=, width=w, height=h, length=length, ref_image_size='match', vae=, audio_vae=, ref_images=, ref_videos=, ref_video_audios=)`.
  - Motion: `reference_to_video` with the pictures only (no `ref_videos`), then `positive = add_guide(positive=, latent=, frame_idx=0, vae=, audio_vae=, image=prepared.frames, audio=prepared.audio)` (unscaled frames, as `h3_motion_guide` in the Motion workflow).

- [ ] **Step 1: Write the failing tests** with a fake `core` recording each call, numpy arrays shaped `(frames, h, w, 3)` as IMAGE stand ins, and a fake VIDEO whose `get_components()` returns an object with `images`, `frame_rate`, `audio`:

```python
def test_swap_person_hands_ref2v_the_card_prompt_sizes_and_clip(fake_core): ...
    # 1920x1080 clip at 30 fps, 6 s, with sound; size '480p'
    # asserts: width 864, height 480, length 124, prompt == card_prompt('people', words),
    #          ref_videos['ref_video_0'] is the scaled 120 frame batch, ref_video_audios present,
    #          ref_images has only ref_image_0 when second_view is None
def test_swap_person_second_view_and_green_screen(fake_core): ...
def test_swap_thing_has_no_green_screen_input(): ...   # 'green_screen' not in INPUT_TYPES
def test_motion_guides_with_the_unscaled_clip_and_no_ref_video(fake_core): ...
    # asserts: no 'ref_videos' given to reference_to_video; add_guide got frame_idx=0, all 120 frames, the audio;
    #          returned positive is add_guide's
def test_clip_without_sound_passes_no_audio(fake_core): ...
def test_empty_words_raise_a_clear_error(fake_core): ...   # message names 'who'
def test_card_nodes_register_with_their_ids_and_names(): ...
def test_tooltips_have_no_dashes(): ...   # no '\u2014', '\u2013' or ' -- ' in any tooltip
def test_not_available_without_comfyui(): ...   # system Python has no comfy_extras: available() is False, no exception
```

- [ ] **Step 2: Run to verify they fail**

Run: `python -m pytest tests_py/test_card_nodes.py -q`
Expected: FAIL, import error for `card_nodes`.

- [ ] **Step 3: Implement `simplijutsu_nodes/card_nodes.py`** and register it in `__init__.py` in its own `try` block: register the card nodes only when `available()`, else log `SimpliJutsu card nodes need ComfyUI's MiniMax H3 nodes (ComfyUI v0.42.0 or later)`; any exception logs `SimpliJutsu could not load its card nodes` with the traceback. Either way the other nodes stay registered. `card_nodes.py` must import without torch or ComfyUI present (everything ComfyUI is inside `core()`).

- [ ] **Step 4: Run to verify they pass**

Run: `python -m pytest tests_py/test_card_nodes.py -q`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add simplijutsu_nodes/card_nodes.py simplijutsu_nodes/__init__.py __init__.py tests_py/test_card_nodes.py
git commit -m "nodes: Swap a Person, Swap a Thing and Motion Transfer"
```

### Task 4: Finish Clip

**Files:**
- Modify: `simplijutsu_nodes/card_nodes.py`
- Test: `tests_py/test_card_nodes.py`

**Interfaces:**
- Consumes: `prepare_clip`, `core().video_from_components`.
- Produces: `SimpliJutsuFinishClip` in `NODE_CLASS_MAPPINGS` (display name `SimpliJutsu: Finish Clip`): inputs `images` (IMAGE), `video` (VIDEO), `keep_sound` (BOOLEAN, default True); `RETURN_TYPES = ('VIDEO',)`, `RETURN_NAMES = ('video',)`. Runs `prepare_clip(video)`, cuts `images[:prepared.frame_count]`, returns `video_from_components(cut, prepared.audio if keep_sound else None, Fraction(24))`. Tooltip says the result is 24 fps.

- [ ] **Step 1: Write the failing tests**

```python
def test_finish_cuts_to_the_clip_and_keeps_its_sound(fake_core): ...
    # decoded 124 frames, source 30 fps 6 s clip with sound -> 120 frames, Fraction(24), audio of 5 s
def test_finish_without_sound(fake_core): ...         # keep_sound False, or a silent clip -> audio None
def test_finish_short_clip(fake_core): ...           # 10 frame clip, 124 decoded -> 10 frames
```

- [ ] **Step 2: Run to verify they fail**

Run: `python -m pytest tests_py/test_card_nodes.py -q`
Expected: the three new tests FAIL, `SimpliJutsuFinishClip` missing.

- [ ] **Step 3: Implement Finish Clip** in `card_nodes.py`.

- [ ] **Step 4: Run the whole Python suite**

Run: `npm run test:py`
Expected: all pass (258 before this plan, plus the new tests), 1 skipped as before.

- [ ] **Step 5: Commit**

```bash
git add simplijutsu_nodes/card_nodes.py tests_py/test_card_nodes.py
git commit -m "nodes: Finish Clip"
```

### Task 5: README

**Files:**
- Modify: `README.md` (lines 124 and 144, plus a new section), and any test in `tests/docs.test.mjs` that pins the old wording

- [ ] **Step 1: Write the change.** Add a `## Use it as nodes` section after the install section: one paragraph saying the same clone adds four nodes under `SimpliJutsu` in the node list, that you bring your own loaders and sampler, that clips are one pass of up to 5 seconds; the suggested wiring and models from the spec's "Suggested wiring" section (models from the pack's `unet`, `clip`, `vae`, `audio_vae`, `loras`; sampler `res_multistep`, scheduler `simple`, 8 steps); the note on background removal and the Motion LoRA. Replace line 124's answer with: the studio is a page at `/simplijutsu`, and SimpliJutsu also adds nodes: the four card nodes and the four MiniMax H3 hand-off nodes. Replace line 144 with: SimpliJutsu adds the nodes listed above, installs no Python packages and runs no shell commands.

- [ ] **Step 2: Run the JS suite**

Run: `npm test`
Expected: all pass (760 before). If `tests/docs.test.mjs` pins the old sentences, update those assertions to the new wording in the same commit.

- [ ] **Step 3: Check for dashes**

Run: `python -c "t=open('README.md',encoding='utf-8').read(); print([c for c in t if c in '\u2014\u2013'], ' -- ' in t)"`
Expected: `[] False`

- [ ] **Step 4: Commit**

```bash
git add README.md tests/docs.test.mjs
git commit -m "README: the nodes, and the lines that said there were none"
```

### Task 6: Real check in ComfyUI (needs Raynold's go)

Not automated. Stop and ask Raynold before this task: it starts `C:\ComfyUI` and runs the GPU for more than 2 minutes per card.

- [ ] **Step 1:** Start ComfyUI from `C:\ComfyUI` (the SimpliJutsu junction in `custom_nodes` points at this checkout). Expected: the log has no `SimpliJutsu could not load` line, and `GET http://127.0.0.1:8188/object_info/SimpliJutsuSwapPerson` returns the node.
- [ ] **Step 2:** For each card, queue the README wiring through `POST /prompt` at 480p with the clip, picture and seed of one studio run, and save the output under `output/`.
- [ ] **Step 3:** Put each result next to the studio's result for the same inputs and seed, and give Raynold both paths to compare by eye.
