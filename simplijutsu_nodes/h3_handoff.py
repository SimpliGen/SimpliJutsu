# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 SimpliGen
"""SimpliGen: hand a MiniMax H3 take over to the next one as latents.

SimpliJutsu's copy of SimpliGen's hand-off nodes, the four a long run needs, licensed
Apache-2.0 by SimpliGen for SimpliJutsu. SimpliGen's engine carries the same nodes under the
same names; whichever copy ComfyUI loads last answers, and the two run the same code. They
need nothing but ComfyUI itself, and do nothing until a graph uses them.

SimpliJutsu holds each part of a long run from the part before with them, so the run does not
jump where two parts meet (src/comfy/runs.mjs).

A clip that "continues the movement" used to be handed the last frames of the clip before
as PICTURES: cut from the finished video, encoded again, and pinned as keyframes, which the
model then redraws in the new clip's own head and continues from its redraw. Measured on a
locked-off shot that costs a visible pop at every join (the still background changes 2.4
levels per pixel in one frame, against 0.05 between two frames of a take) and a step in
brightness and fine detail that piles up clip after clip.

These nodes hand the frames over as the LATENT the model made:

    SimpliGenH3SaveTake      after the sampler: the take's video+audio latent, as a file
    SimpliGenH3LoadTake      the take before, from ComfyUI's input folder
    SimpliGenH3ContinueFrom  writes a stretch of the take before into the head of this
                             take's latent and locks it with a noise mask of 0, picture
                             and sound. MiniMax H3 reads mask-0 rows clean and leaves
                             them alone, so the new take holds the very frames the old
                             one made, bit for bit, and carries on from them.
    SimpliGenH3Level         after the sampler: keeps the part of the picture that holds
                             still at the level of the frames handed over, so the small
                             step the model takes after every join cannot pile up.

The method is the community's: the masked hold is Roycho's (from seitanism's MultiRef),
dropping a take's last frames is Roycho's Geiru Context, and NikoDemon80's H3 Motion
Context measured both and wrote them up. This file is SimpliGen's own implementation of
the part it needs, with one thing theirs does not have: the stretch handed over can start
at any 17-frame boundary of the take before, not only at its end, so a clip that was
trimmed can still be continued.

How H3 lays a take out, which every number here follows from: a take is 17k+5 frames at
24 fps; its video latent is [1, 24, T, H/16, W/16] with T = 5k+2 steps covering
1, 4, 4, 4, 4 frames in a cycle; its audio latent is [1, 32, 2, A] at 40 steps a second,
so one frame is 5/3 of an audio step.
"""

import hashlib
import json
import logging
import os
import re

import torch

import comfy.nested_tensor
import folder_paths

try:
    from safetensors.torch import load as _load_bytes, save_file as _save_file
except ImportError:  # ComfyUI ships safetensors
    _load_bytes = _save_file = None

LOG = logging.getLogger("simpligen_h3_handoff")

CYCLE = (1, 4, 4, 4, 4)
CYCLE_FRAMES = 17
CYCLE_STEPS = 5
AUDIO_STEPS_PER_FRAME = 5.0 / 3.0
VIDEO_CHANNELS = 24
FORMAT = "simpligen_h3_take_v1"
VERSION = "1"
# SimpliGen's node version this copy matches.
NODE_VERSION = 2

# SimpliGenH3Level. A position of the picture holds still when, over one cycle, it changes
# by less than this share of the take's overall spread. Measured: a locked-off shot reads
# about 0.013 on its quiet half, a tracking shot 0.30.
STILL_CHANGE = 0.06
# Below this share of still picture the shot is a moving one and is left alone.
STILL_SHARE = 0.25
# A shift of the still part larger than this share of the spread is a real change of
# light (a lamp, a cloud), not the model's step after a join (0.015 to 0.05), and is left.
SHIFT_CAP = 0.12
# Spread and fine detail are never scaled by more than this.
GAIN_CAP = 0.06
# The channel mix (match "full") never moves a frame further than this from itself.
MIX_CAP = 0.2
# A shot something crosses (someone walks in) is not still as a whole, yet at each step much
# of it is still the picture that was handed over. A place of the picture counts as that when
# it sits within this share of the spread of the handed-over step at the same place of the
# cycle, once the step the model took everywhere is set aside. Measured on a take in which a
# second person walks in and stays: 0.83 of the picture right after the join, 0.37 two
# seconds on, under 0.2 once he stands in it; a locked-off take reads 0.65 to 0.74 throughout.
PARTLY_CHANGE = 0.08


def frames_of(steps):
    """Frames covered by `steps` latent steps from the start of a cycle."""
    return sum(CYCLE[k % CYCLE_STEPS] for k in range(int(steps)))


def steps_for(frames):
    """Latent steps covering exactly `frames` frames from the start of a cycle, or None."""
    steps = covered = 0
    while covered < frames:
        covered += CYCLE[steps % CYCLE_STEPS]
        steps += 1
    return steps if covered == frames else None


def audio_steps(frames):
    """Audio steps for a frame count, the way H3 sizes them (to the nearest step)."""
    return int(round(AUDIO_STEPS_PER_FRAME * frames))


def streams(latent, what="latent"):
    """The (video, audio) pair of an H3 latent."""
    samples = latent["samples"] if isinstance(latent, dict) else None
    parts = None
    if samples is not None and getattr(samples, "is_nested", False):
        parts = list(samples.tensors)
    elif isinstance(samples, (list, tuple)):
        parts = list(samples)
    if not parts or len(parts) != 2:
        raise ValueError("simpligen_h3_handoff: %s is not a MiniMax H3 video+audio latent" % what)
    video, audio = parts
    if video.ndim != 5 or video.shape[1] != VIDEO_CHANNELS or audio.ndim != 4:
        raise ValueError("simpligen_h3_handoff: %s is not a MiniMax H3 video+audio latent (video %s, audio %s)"
                         % (what, tuple(video.shape), tuple(audio.shape)))
    return video, audio


def nested(video, audio):
    return comfy.nested_tensor.NestedTensor((video, audio))


def hold(video, audio, prev_video, prev_audio, start_frame, frames, sound_frames, sound_release, picture_release=0):
    """This take's latent with a stretch of the take before written into its head.

    Returns (video, audio, video mask, audio mask). Pure tensor work, so it can be tested
    without ComfyUI's sampler.

    start_frame    where the stretch begins in the take before. A multiple of 17, because
                   only there does a run of steps start with the single-frame step the new
                   take's head starts with.
    frames         how many frames are handed over: 5, 22, 39 (17m + 5).
    sound_frames   how many frames of the old take's SOUND are held, from start_frame. More
                   than `frames` when the old take runs on past the hand-over: its sound
                   then carries on unbroken under the new take's first frames. 0 holds the
                   picture only.
    sound_release  over how many audio steps the held sound is let go, at its end and never
                   before the join. A hard switch pops on noisy sound (water, wind).
    picture_release  over how many of the last held latent steps the picture is let go (0
                   locks them all). Locked to the end, the model's first own frames jump
                   away from the held ones; let go over the last two steps (frames 17..21
                   of 22), it settles inside the hand-over, and a film that switches to this
                   take at frame 17 shows no jump (measured on a 10 s Motion Transfer,
                   2026-12-23: the join's change 3.1 against 5.8, a normal frame 2.8). The
                   first held step is always locked.
    """
    if start_frame < 0 or start_frame % CYCLE_FRAMES:
        raise ValueError("simpligen_h3_handoff: the hand-over has to start on a multiple of %d frames, got %d"
                         % (CYCLE_FRAMES, start_frame))
    steps = steps_for(frames)
    if steps is None or frames % CYCLE_FRAMES != 5:
        raise ValueError("simpligen_h3_handoff: %d frames cannot be handed over; use 5, 22, 39 or 56" % frames)
    first = start_frame // CYCLE_FRAMES * CYCLE_STEPS
    if tuple(prev_video.shape[1:2]) != tuple(video.shape[1:2]) or tuple(prev_video.shape[3:]) != tuple(video.shape[3:]):
        raise ValueError("simpligen_h3_handoff: the take before is %dx%d, this one %dx%d. A latent cannot be resized."
                         % (prev_video.shape[4] * 16, prev_video.shape[3] * 16, video.shape[4] * 16, video.shape[3] * 16))
    if first + steps > prev_video.shape[2]:
        raise ValueError("simpligen_h3_handoff: the take before has %d frames, too few to hand over %d from frame %d"
                         % (frames_of(prev_video.shape[2]), frames, start_frame))
    if steps * 2 >= video.shape[2]:
        raise ValueError("simpligen_h3_handoff: a take of %d frames is too short to be handed %d"
                         % (frames_of(video.shape[2]), frames))

    held = video.clone()
    held[:, :, :steps] = prev_video[:1, :, first:first + steps].to(device=video.device, dtype=video.dtype)
    video_mask = torch.ones(tuple(held.shape), dtype=torch.float32)
    video_mask[:, :, :steps] = 0.0
    picture_release = max(0, min(int(picture_release), steps - 1))
    for k in range(picture_release):
        video_mask[:, :, steps - picture_release + k] = (k + 1.0) / (picture_release + 1.0)

    if sound_frames <= 0:
        # the picture only: this take's sound is driven by something else (a track it is lip-synced to)
        return held, audio, video_mask, torch.ones(tuple(audio.shape), dtype=torch.float32), {
            "steps": steps, "first": first, "a_first": 0, "a_steps": 0, "release": 0,
            "picture_release": picture_release}

    # The sound of the same stretch, and on to where the old take's sound is still wanted.
    a_first = audio_steps(start_frame)
    join = audio_steps(frames)
    a_steps = min(audio_steps(max(frames, sound_frames)), int(prev_audio.shape[-1]) - a_first)
    if tuple(prev_audio.shape[1:-1]) != tuple(audio.shape[1:-1]):
        raise ValueError("simpligen_h3_handoff: the take before has sound %s, this one %s"
                         % (tuple(prev_audio.shape), tuple(audio.shape)))
    # H3 sizes a take's sound to the nearest audio step, so the very last frames of a take can
    # come one step short of the join (36 for 22 frames instead of 37). Hold what there is.
    if a_steps < join - 1 or a_steps * 2 >= audio.shape[-1]:
        raise ValueError("simpligen_h3_handoff: the take before has too little sound to hand over (%d steps from %d)"
                         % (a_steps, a_first))
    join = min(join, a_steps)
    sound = audio.clone()
    sound[..., :a_steps] = prev_audio[:1, ..., a_first:a_first + a_steps].to(device=audio.device, dtype=audio.dtype)
    audio_mask = torch.ones(tuple(sound.shape), dtype=torch.float32)
    audio_mask[..., :a_steps] = 0.0
    release = max(0, min(int(sound_release), a_steps - join))
    for k in range(release):
        audio_mask[..., a_steps - release + k] = (k + 1.0) / (release + 1.0)
    return held, sound, video_mask, audio_mask, {"steps": steps, "first": first, "a_first": a_first, "a_steps": a_steps, "release": release,
                                                "picture_release": picture_release}


def _fine(x):
    """What a 3x3 blur takes away: grain, texture, edges. x is [C, H, W]."""
    padded = torch.nn.functional.pad(x.unsqueeze(0), (1, 1, 1, 1), mode="replicate")
    return x - torch.nn.functional.avg_pool2d(padded, 3, stride=1).squeeze(0)


def _sqrt_psd(m, inverse=False):
    values, vectors = torch.linalg.eigh(m)
    values = values.clamp(min=1e-10)
    return (vectors * (values.rsqrt() if inverse else values.sqrt())) @ vectors.T


def _mix(new, ref):
    """The linear map that gives `new` ([C, n], centred) the channel covariance of `ref`, and of all
    such maps the one that moves it least (the transport map between two Gaussians). Equal
    covariances give the identity."""
    n = new.shape[1]
    cov_new = (new @ new.T / (n - 1)).double()
    cov_ref = (ref @ ref.T / (n - 1)).double()
    root = _sqrt_psd(cov_new)
    inv = _sqrt_psd(cov_new, inverse=True)
    return (inv @ _sqrt_psd(root @ cov_ref @ root) @ inv).float()


def _level_partly(video, x, held_steps, ref, spread, strength, report):
    """The level of a take that does not hold still as a whole, read step by step.

    Someone walking into a locked-off shot makes every place of the picture change at some
    moment, so over the whole take nothing is still, and the take used to be left alone. The
    reference model then sits two to four levels darker by the end of such a clip (measured,
    2026-12-06). But at any one step most of the background is still the background that was
    handed over. There the difference to the handed-over step IS the model's step, so it is
    read there, per channel, and taken out of the whole frame.

    Only the level is corrected, not the spread or the fine detail: a part of the picture is
    too little to judge those by. A step with too little of the handed-over picture left in
    it takes the last step's reading, which is the best there is and never more than a real
    one was. A take with no such steps is a shot that moves, and is left alone.
    """
    out = x.clone()
    last = None
    read, moved = 0, []
    for k in range(held_steps, x.shape[1]):
        d = x[:, k] - x[:, ref(k)]                                       # [C, H, W]
        everywhere = d.flatten(1).median(dim=1).values                   # the step, wherever it is the picture's
        same = (d - everywhere[:, None, None]).abs().mean(0) < PARTLY_CHANGE * spread
        if float(same.float().mean()) >= STILL_SHARE:
            shift = d[:, same].mean(1)
            if float(shift.abs().mean()) > SHIFT_CAP * spread:
                report["why"] = "the light changes"
                return video, report
            last = shift
            read += 1
        if last is not None:
            out[:, k] = x[:, k] - strength * last[:, None, None]
            moved.append(float(last.abs().mean()))
    if read < CYCLE_STEPS:
        report["why"] = "the shot moves"
        return video, report
    report.update({"levelled": True, "partly": True, "steps": read, "shift": round(sum(moved) / len(moved) / spread, 4)})
    result = video.clone()
    result[0] = out.to(dtype=video.dtype, device=video.device)
    return result, report


def level(video, held_steps, match="full", strength=1.0):
    """Keep the still part of a take at the level of the steps it was handed.

    After every join the model's own frames sit a little off the frames it continues from:
    the channel averages move by 0.015 to 0.05 of the spread, on the Reference model the
    spread and the fine detail grow by 2 to 3 percent. One clip on nobody sees it; five
    clips on the room is darker and crunchier. Nothing done before sampling reaches it,
    so it is taken out of the result, before the take is saved, and the next take then
    continues from the corrected one.

    Where the picture holds still its content is, by definition, the same as in the steps
    handed over, so there any difference IS the step. It is measured there, per channel and
    per step, like with like (each step against the handed-over step at the same place in
    the 1, 4, 4, 4, 4 cycle), and taken out of the whole frame.

    A shot that does not hold still as a whole (someone walks in) is read step by step, on
    what at that step still shows the handed-over picture, and only its level is corrected
    (_level_partly). Left alone: a shot in which nothing does (the camera moves), and a shot
    whose still part changes by more than the model's step ever does (a lamp switched on).

    Returns (video, report). The handed-over steps are never touched.
    """
    report = {"levelled": False}
    total = int(video.shape[2])
    if held_steps < CYCLE_STEPS + 2 or total < held_steps + 2 * CYCLE_STEPS or strength <= 0:
        report["why"] = "nothing handed over" if held_steps <= 0 else "too short"
        return video, report
    x = video[0].to(torch.float32)                      # [C, T, H, W]
    new = list(range(held_steps, total))
    spread = float(x[:, held_steps:].std())
    # where the picture holds still, over the take's own steps
    change = torch.stack([(x[:, k] - x[:, k + CYCLE_STEPS]).abs().mean(0) for k in range(held_steps, total - CYCLE_STEPS)]).mean(0)
    still = change < STILL_CHANGE * spread               # [H, W]
    share = float(still.float().mean())
    report.update({"still": round(share, 3), "spread": round(spread, 4)})
    def ref(k):
        # the last handed-over step at the same place in the cycle
        return held_steps - CYCLE_STEPS + (k - held_steps) % CYCLE_STEPS

    if share < STILL_SHARE:
        return _level_partly(video, x, held_steps, ref, spread, strength, report)

    def on_still(t):                                     # [C, H, W] -> [C, n]
        return t[:, still]

    shifts = torch.stack([on_still(x[:, k]).mean(1) - on_still(x[:, ref(k)]).mean(1) for k in new], dim=1)    # [C, new]
    largest = float(shifts.abs().mean(0).max()) / spread
    report["shift"] = round(float(shifts.abs().mean()) / spread, 4)
    if largest > SHIFT_CAP:
        report["why"] = "the light changes"
        return video, report

    out = x.clone()
    gains, fines, mixes = [], [], []
    for i, k in enumerate(new):
        frame = out[:, k]
        r = x[:, ref(k)]
        if match in ("all", "full"):
            # fine detail first: scaling it moves the spread a little
            f_new, f_ref = _fine(frame), _fine(r)
            g = (on_still(f_ref).std(1) / on_still(f_new).std(1).clamp(min=1e-6)).clamp(1 - GAIN_CAP, 1 + GAIN_CAP)
            g = 1 + strength * (g - 1)
            frame = (frame - f_new) + f_new * g[:, None, None]
            fines.append(float(g.mean()))
        if match in ("all", "spread"):
            m_new = on_still(frame).mean(1)
            g = (on_still(r).std(1) / on_still(frame).std(1).clamp(min=1e-6)).clamp(1 - GAIN_CAP, 1 + GAIN_CAP)
            g = 1 + strength * (g - 1)
            frame = m_new[:, None, None] + (frame - m_new[:, None, None]) * g[:, None, None]
            gains.append(float(g.mean()))
        if match == "full":
            # the whole second-order picture of the still part: how the channels swing together
            a, b = on_still(frame), on_still(r)
            mean_a = a.mean(1, keepdim=True)
            mix = _mix(a - mean_a, b - b.mean(1, keepdim=True))
            eye = torch.eye(mix.shape[0])
            away = float(torch.linalg.matrix_norm(mix - eye, ord=2))
            mix = eye + (mix - eye) * strength * min(1.0, MIX_CAP / max(away, 1e-9))
            mixes.append(away)
            centred = frame - mean_a[:, :, None]
            frame = mean_a[:, :, None] + torch.einsum('ij,jhw->ihw', mix, centred)
        shift = on_still(frame).mean(1) - on_still(r).mean(1)
        out[:, k] = frame - strength * shift[:, None, None]
    report.update({"levelled": True, "spread_gain": round(sum(gains) / len(gains), 4) if gains else None,
                   "fine_gain": round(sum(fines) / len(fines), 4) if fines else None,
                   "mix": round(sum(mixes) / len(mixes), 4) if mixes else None})
    result = video.clone()
    result[0] = out.to(dtype=video.dtype, device=video.device)
    return result, report


class SimpliGenH3SaveTake:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "latent": ("LATENT", {"tooltip": "The sampler's output, the one that is decoded."}),
            "filename_prefix": ("STRING", {"default": "simpligen/h3_take"}),
        }}

    RETURN_TYPES = ()
    FUNCTION = "save"
    OUTPUT_NODE = True
    CATEGORY = "SimpliGen/MiniMax H3"
    DESCRIPTION = "Saves a MiniMax H3 take's video+audio latent, so the next clip can continue from the very frames this one made."

    def save(self, latent, filename_prefix):
        if _save_file is None:
            raise RuntimeError("simpligen_h3_handoff: safetensors is not available")
        video, audio = streams(latent, "the take")
        folder, name, counter, subfolder, _ = folder_paths.get_save_image_path(filename_prefix, folder_paths.get_output_directory())
        file = "%s_%05d_.safetensors" % (name, counter)
        path = os.path.join(folder, file)
        # Half precision: two bytes a value, so a take is half the disk and half the upload
        # (3 MB for 5 s at 480p, 42 for 15 s at 1088p). The rounding is a 2000th of a
        # value, far below what the model, which computes at 8 bits of mantissa, or the
        # decoder can tell; and a value rounded once stays that value, so a stretch held
        # from this file is the file's own bit for bit in every take down the chain.
        _save_file({"video": video.detach().to("cpu", torch.float16).contiguous(),
                    "audio": audio.detach().to("cpu", torch.float16).contiguous()},
                   path + ".tmp", metadata={"format": FORMAT, "version": VERSION, "frames": str(frames_of(video.shape[2])),
                                            "level": json.dumps(latent.get("simpligen_level") or {})})
        os.replace(path + ".tmp", path)
        LOG.info("simpligen_h3_handoff: saved %s (%d frames, video %s, audio %s)", path, frames_of(video.shape[2]),
                 tuple(video.shape), tuple(audio.shape))
        # the shape stock Save Latent reports, so a client finds the file in /history
        return {"ui": {"latents": [{"filename": file, "subfolder": subfolder, "type": "output"}]}}


class SimpliGenH3LoadTake:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "file": ("STRING", {"default": "", "tooltip": "A saved take in ComfyUI's input folder."}),
        }, "optional": {
            "sha256": ("STRING", {"default": "", "tooltip": "When given, the file is read only if its SHA-256 is this one."}),
        }}

    RETURN_TYPES = ("LATENT",)
    FUNCTION = "load"
    CATEGORY = "SimpliGen/MiniMax H3"
    DESCRIPTION = "Loads a saved MiniMax H3 take from ComfyUI's input folder."

    @staticmethod
    def _path(file):
        name = (file or "").strip()
        if not name or os.path.basename(name) != name or name.startswith("."):
            raise ValueError("simpligen_h3_handoff: %r is not a file name in the input folder" % file)
        path = os.path.join(folder_paths.get_input_directory(), name)
        if not os.path.isfile(path):
            raise FileNotFoundError("simpligen_h3_handoff: no saved take %r in the input folder" % name)
        return path

    @classmethod
    def IS_CHANGED(cls, file, sha256=""):
        try:
            stat = os.stat(cls._path(file))
            return "%s:%d:%d:%s" % (file, stat.st_mtime_ns, stat.st_size, (sha256 or "").strip().lower())
        except Exception:
            return float("NaN")

    def load(self, file, sha256=""):
        """The take in `file`. With `sha256` named, only that very file: SimpliGen's cloud hands
        back takes it made itself and names the hash of the one it signed, so a latent that
        was changed on the way (it becomes 22 frames of the output, unseen by the picture
        screen) is never read. The bytes that are hashed are the bytes that are loaded."""
        if _load_bytes is None:
            raise RuntimeError("simpligen_h3_handoff: safetensors is not available")
        want = (sha256 or "").strip().lower()
        if want and not re.fullmatch(r"[0-9a-f]{64}", want):
            raise ValueError("simpligen_h3_handoff: %r is not a SHA-256" % sha256)
        with open(self._path(file), "rb") as handle:
            raw = handle.read()
        if want and hashlib.sha256(raw).hexdigest() != want:
            raise ValueError("simpligen_h3_handoff: %r is not the take it was signed as" % file)
        data = _load_bytes(raw)
        if "video" not in data or "audio" not in data:
            raise ValueError("simpligen_h3_handoff: %r is not a saved MiniMax H3 take" % file)
        video = data["video"].to(torch.float32).contiguous().clone()
        audio = data["audio"].to(torch.float32).contiguous().clone()
        return ({"samples": nested(video, audio)},)


class SimpliGenH3ContinueFrom:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "latent": ("LATENT", {"tooltip": "This take's empty latent, from the H3 conditioning node."}),
            "previous": ("LATENT", {"tooltip": "The take before, from Load."}),
            "start_frame": ("INT", {"default": 0, "min": 0, "max": 100000, "step": CYCLE_FRAMES,
                                    "tooltip": "Where the handed-over frames begin in the take before. A multiple of 17."}),
            "frames": ("INT", {"default": 22, "min": 5, "max": 56, "step": CYCLE_FRAMES,
                               "tooltip": "How many frames are handed over: 5, 22, 39 or 56."}),
            "sound_frames": ("INT", {"default": 22, "min": 0, "max": 100000,
                                     "tooltip": "How many frames of the old take's sound are held, from start_frame. 0 holds the picture only."}),
            "sound_release": ("INT", {"default": 12, "min": 0, "max": 64,
                                      "tooltip": "Audio steps over which the held sound is let go, never before the join."}),
        }, "optional": {
            # Optional, so a graph written before it renders as it did.
            "picture_release": ("INT", {"default": 0, "min": 0, "max": 16,
                                        "tooltip": "The last this many held latent steps are only partly locked, so the model "
                                                   "settles inside the hand-over. 0 locks them all."}),
        }}

    RETURN_TYPES = ("LATENT",)
    FUNCTION = "continue_from"
    CATEGORY = "SimpliGen/MiniMax H3"
    DESCRIPTION = ("Writes a stretch of the take before into the head of this take and locks it, picture and sound, "
                   "so this take continues from the very frames the old one made. Wire the result into the sampler's latent_image.")

    def continue_from(self, latent, previous, start_frame, frames=22, sound_frames=22, sound_release=12, picture_release=0):
        video, audio = streams(latent, "this take")
        prev_video, prev_audio = streams(previous, "the take before")
        held, sound, video_mask, audio_mask, info = hold(video, audio, prev_video, prev_audio, int(start_frame), int(frames),
                                                         int(sound_frames), int(sound_release), int(picture_release))
        out = dict(latent)
        out["samples"] = nested(held, sound)
        # the sampler unpacks a nested mask the way it unpacks the nested latent, video first
        out["noise_mask"] = nested(video_mask, audio_mask)
        LOG.info("simpligen_h3_handoff: frames 0..%d held from frames %d..%d of the take before (steps %d..%d); "
                 "picture let go over the last %d steps; sound steps 0..%d held from step %d, let go over the last %d",
                 frames - 1, start_frame, start_frame + frames - 1, info["first"], info["first"] + info["steps"] - 1,
                 info["picture_release"], info["a_steps"] - 1, info["a_first"], info["release"])
        return (out,)


class SimpliGenH3Level:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "samples": ("LATENT", {"tooltip": "The sampler's output."}),
            "held_frames": ("INT", {"default": 22, "min": 0, "max": 56,
                                    "tooltip": "How many frames this take was handed. 0 passes the take through."}),
            "match": (["full", "all", "spread", "level", "off"], {"default": "full",
                      "tooltip": "full: level, fine detail and how the channels swing together. all: level, spread and fine detail. spread: level and spread. level: the level only."}),
            "strength": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 1.0, "step": 0.05}),
        }}

    RETURN_TYPES = ("LATENT",)
    FUNCTION = "apply"
    CATEGORY = "SimpliGen/MiniMax H3"
    DESCRIPTION = ("Keeps the part of the picture that holds still at the level of the frames this take was handed, "
                   "so the small step the model takes after a join cannot pile up. A shot something crosses is levelled "
                   "on what still shows those frames; a shot in which nothing does is left alone.")

    def apply(self, samples, held_frames=22, match="full", strength=1.0):
        steps = steps_for(int(held_frames)) if held_frames else 0
        if not steps or match == "off":
            return (samples,)
        video, audio = streams(samples, "the take")
        levelled, report = level(video, steps, match, float(strength))
        LOG.info("simpligen_h3_handoff: level %s", report)
        print("[simpligen_h3_handoff] level %s" % report, flush=True)
        out = dict(samples)
        out["simpligen_level"] = report
        if report.get("levelled"):
            out["samples"] = nested(levelled, audio)
        return (out,)


NODE_CLASS_MAPPINGS = {
    "SimpliGenH3SaveTake": SimpliGenH3SaveTake,
    "SimpliGenH3LoadTake": SimpliGenH3LoadTake,
    "SimpliGenH3ContinueFrom": SimpliGenH3ContinueFrom,
    "SimpliGenH3Level": SimpliGenH3Level,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    "SimpliGenH3SaveTake": "SimpliGen H3: Save Take",
    "SimpliGenH3LoadTake": "SimpliGen H3: Load Take",
    "SimpliGenH3ContinueFrom": "SimpliGen H3: Continue From",
    "SimpliGenH3Level": "SimpliGen H3: Level",
}

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS"]
