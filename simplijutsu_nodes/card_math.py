"""Frame, size and frame rate math for the card nodes.

Each function is the Python form of what the card's workflow computes (`workflows/video_simplijutsu_*.json`),
so a node run sizes and times its clip exactly as a studio run does. `tests_py/test_card_math.py` evaluates
the workflows' own expressions against these, so a changed workflow fails the tests. No torch, no ComfyUI.
"""
import math

from .card_text import card_config

FALLBACK_ASPECT = '16:9'


def snap_length(frames):
    """The frame count MiniMax H3 is asked for: the `h3_length` expression (17k + 5 grid, 124 to 362)."""
    a = max(5, int(frames))
    return min(362, max(124, a + (17 - (a - 5) % 17) % 17))


def ref_frames(count):
    """Which of the clip's frames the reference (or the motion guide) holds: every frame, then the last one
    again up to the length H3 is asked for. The `sgopt_ref_video_1__pad_*` nodes build the same.

    ComfyUI cuts a reference DOWN to the 17k + 5 grid below its length, so a 5 second clip (120 frames)
    reached the model as 107 against a take of 124: the moves ran late and the last ones were made up. Held
    on its last frame, the clip reaches the model whole; the result is cut back to the clip's frames.
    """
    n = max(1, int(count))
    return list(range(n)) + [n - 1] * max(0, snap_length(n) - n)


def ref_megapixels(w, h, out_w, out_h):
    """The pixel budget a reference is scaled to: the `sgopt_ref_*__mp` expression."""
    return max(0.01, min(w * h, out_w * out_h) / 1000000)


def nearest_aspect(w, h, keys):
    """The studio's `nearestAspect` (src/editor/model/clipMath.mjs): 21:9 only for clips wider than 2:1."""
    ratio = w / h
    best, best_dist = None, math.inf
    for key in keys:
        if key == '21:9' and not ratio > 2:
            continue
        try:
            kw, kh = (float(part) for part in key.split(':'))
        except ValueError:
            continue
        if not (kw > 0 and kh > 0):
            continue
        dist = abs(math.log(ratio / (kw / kh)))
        if dist < best_dist:
            best, best_dist = key, dist
    return best


def output_size(card, label, clip_w, clip_h):
    """(width, height) of the card's size `label`, in the aspect nearest the clip."""
    for option in card_config(card).get('resolutionOptions', []):
        if option.get('label') == label:
            aspects = option.get('aspects') or {}
            key = nearest_aspect(clip_w, clip_h, list(aspects)) or FALLBACK_ASPECT
            size = aspects.get(key) or aspects[FALLBACK_ASPECT]
            return int(size['width']), int(size['height'])
    raise ValueError(f'{label!r} is not a size of this card')


def source_rate(fps):
    """The clip's frame rate, read as 30 when missing or outside 1 to 240 (as clips.cut_to does).

    A rate of exactly 1 counts as missing too: ComfyUI reports Fraction(1) for a file that carries none."""
    try:
        rate = float(fps)
    except (TypeError, ValueError):
        return 30.0
    return rate if 1 < rate <= 240 else 30.0


def resample_indices(count, fps, target_fps, max_seconds):
    """Which source frame each tick of `target_fps` takes: the nearest, over at most `max_seconds`."""
    if count <= 0:
        raise ValueError('The clip has no frames')
    rate = source_rate(fps)
    ticks = max(1, math.floor(min(count / rate, max_seconds) * target_fps + 1e-9))
    return [min(count - 1, math.floor(k * rate / target_fps + 0.5)) for k in range(ticks)]
