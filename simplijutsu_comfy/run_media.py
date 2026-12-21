"""The scene chain's media steps with PyAV: one function per method of `RunMedia` in @simpligen/workflow-core
(probe, cut a window, cut a sound, take the last frames, take the last picture, join scenes). The page's
scene-chain driver calls them through POST /simplijutsu/api/media/{op}; SimpliGen's own host does the same work
with ffmpeg (App/electron/services/ffmpegRunMedia.js) and the results follow the same contract.

Each function takes plain paths and an output folder, writes `<dir>/<name><ext>` under a temporary name and renames
it into place, and answers that path. A window that runs past the end of a clip gives what is there, never an error
and never padding. Every number is checked before any file is opened for writing.
"""
from __future__ import annotations

import math
import re
from fractions import Fraction
from pathlib import Path

import av
import numpy as np

from . import clips
from .media_io import (OUT_TB, X264_OPTIONS, atomic_write, frame_seconds, open_clip, png_bytes,
                       seek_before, shape, time_origin, upright)

NAME = re.compile(r'[a-z][a-z0-9_]{0,40}')
MAX_FPS = 240
MAX_TAIL_FRAMES = 240
MAX_SCENES = 64
MAX_FRAMES = 1_000_000
MAX_SECONDS = 86400
_LAYOUTS = {1: 'mono', 2: 'stereo'}
# SimpliGen ships the tail clip as a guide at a high audio bitrate: a default one muffled every guided scene.
_TAIL_AUDIO_BITRATE = 256_000


# Checks ---------------------------------------------------------------------------------------------------

def _number(v, what, lo, hi, *, lo_open=False) -> float:
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        raise ValueError(f'{what} must be a finite number')
    if v < lo or v > hi or (lo_open and v == lo):
        raise ValueError(f'{what} is out of range')
    return float(v)


def _count(v, what, lo, hi) -> int:
    n = _number(v, what, lo, hi)
    if n != int(n):
        raise ValueError(f'{what} must be a whole number')
    return int(n)


def _fps(v, what='fps') -> float:
    return _number(v, what, 0, MAX_FPS, lo_open=True)


def _name(name) -> str:
    if not isinstance(name, str) or not NAME.fullmatch(name):
        raise ValueError('name must be a short lowercase stem')
    return name


def _dict(v, what) -> dict:
    if not isinstance(v, dict):
        raise ValueError(f'{what} must be an object')
    return v


def _field(d: dict, key: str):
    if key not in d:
        raise ValueError(f'{key} is missing')
    return d[key]


def _window(w):
    w = _dict(w, 'window')
    start = _number(_field(w, 'startSeconds'), 'startSeconds', 0, MAX_SECONDS)
    seconds = _number(_field(w, 'durationSeconds'), 'durationSeconds', 0, MAX_SECONDS, lo_open=True)
    return w, start, seconds


def _target(dir, name, ext) -> Path:
    dir = Path(dir)
    dir.mkdir(parents=True, exist_ok=True)
    return dir / f'{name}{ext}'


# Reading ---------------------------------------------------------------------------------------------------

def _video_stream(c):
    v = next((s for s in c.streams if s.type == 'video'), None)
    if v is None:
        raise ValueError('no video stream')
    return v


def _seconds(c) -> float:
    return float(c.duration) / av.time_base if c.duration else 0.0


def probe(path) -> dict:
    """The nominal frame rate (ffprobe's r_frame_rate, 0 when unknown), the frames counted by decoding, and whether
    there is a sound track."""
    with open_clip(path) as c:
        v = next((s for s in c.streams if s.type == 'video'), None)
        if v is None:
            return {'fps': 0.0, 'frameCount': 0, 'hasAudio': any(s.type == 'audio' for s in c.streams)}
        rate = getattr(v, 'base_rate', None) or v.average_rate or v.guessed_rate
        return {'fps': float(rate) if rate else 0.0, 'frameCount': sum(1 for _ in c.decode(v)),
                'hasAudio': any(s.type == 'audio' for s in c.streams)}


def _audio_rate(path) -> int:
    with open_clip(path) as c:
        a = next((s for s in c.streams if s.type == 'audio'), None)
        return int(a.codec_context.sample_rate) if a is not None and a.codec_context.sample_rate else 0


def read_sound(path, start: float, seconds: float, rate: int, channels: int = 2):
    """The span [start, start + seconds) of a clip's sound as float samples shaped (channels, n), resampled to
    `rate` and mixed to `channels`. None when the clip has no sound. A span past the end is shorter, never padded.
    The span is measured from the clip's own start."""
    with open_clip(path) as c:
        a = next((s for s in c.streams if s.type == 'audio'), None)
        if a is None:
            return None
        origin = time_origin(c)
        lo, hi = round(start * rate), round((start + seconds) * rate)
        if start > 1.0:
            # A little lead lets the sound decoder settle before the span starts.
            seek_before(c, a, start - 0.5, origin)
        resampler = av.AudioResampler(format='fltp', layout=_LAYOUTS[channels], rate=rate)
        pieces, at = [], None

        def take(f):
            nonlocal at
            n = f.samples
            first, at = at, at + n
            a_lo, a_hi = max(first, lo), min(at, hi)
            if a_hi > a_lo:
                pieces.append(f.to_ndarray()[:, a_lo - first:a_hi - first])

        for frame in c.decode(a):
            if at is None:
                t = frame_seconds(frame, Fraction(1, rate), origin)
                at = lo if math.isnan(t) else round(t * rate)
            for f in resampler.resample(frame):
                take(f)
            if at >= hi:
                break
        else:
            for f in resampler.resample(None):
                take(f)
    if not pieces:
        return np.zeros((channels, 0), dtype=np.float32)
    return np.ascontiguousarray(np.concatenate(pieces, axis=1), dtype=np.float32)


# Writing ---------------------------------------------------------------------------------------------------

def _write_wav(path: Path, x: np.ndarray, rate: int) -> None:
    channels = x.shape[0]
    pcm = np.clip(np.rint(x * 32768.0), -32768, 32767).astype('<i2')
    with av.open(str(path), 'w', format='wav') as out:
        st = out.add_stream('pcm_s16le', rate=rate)
        st.layout = _LAYOUTS[channels]
        for s in range(0, pcm.shape[1], 4096):
            f = av.AudioFrame.from_ndarray(np.ascontiguousarray(pcm[:, s:s + 4096].T.reshape(1, -1)), format='s16',
                                           layout=_LAYOUTS[channels])
            f.sample_rate, f.pts, f.time_base = rate, s, Fraction(1, rate)
            for p in st.encode(f):
                out.mux(p)
        for p in st.encode(None):
            out.mux(p)


def _write_mp4(path: Path, size, rate: Fraction, frames, sound=None, sound_rate=0, sound_bitrate=None) -> int:
    """Encode yuv420p `frames` (an iterable) at the constant `rate`, then the stereo float `sound`, as H.264 and
    AAC with the same settings as the clip tools. Answers how many frames it wrote."""
    width, height = size
    count = 0
    with av.open(str(path), 'w', format='mp4') as out:
        ov = out.add_stream('libx264', rate=rate)
        ov.width, ov.height, ov.pix_fmt = width, height, 'yuv420p'
        ov.options = dict(X264_OPTIONS)
        ov.codec_context.time_base = OUT_TB
        oa = None
        if sound is not None:
            oa = out.add_stream('aac', rate=sound_rate)
            oa.layout = 'stereo'
            if sound_bitrate:
                oa.bit_rate = sound_bitrate
        for frame in frames:
            frame.pts, frame.time_base = round(Fraction(count) / rate / OUT_TB), OUT_TB
            count += 1
            for p in ov.encode(frame):
                out.mux(p)
        for p in ov.encode(None):
            out.mux(p)
        if oa is not None:
            for s in range(0, sound.shape[1], 1024):
                f = av.AudioFrame.from_ndarray(np.ascontiguousarray(sound[:, s:s + 1024]), format='fltp', layout='stereo')
                f.sample_rate, f.pts, f.time_base = sound_rate, s, Fraction(1, sound_rate)
                for p in oa.encode(f):
                    out.mux(p)
            for p in oa.encode(None):
                out.mux(p)
    if count == 0:
        raise ValueError('the clip holds no frames')
    return count


def _frames_of(path, size, first: int, last: int):
    """Upright yuv420p frames with decode index in [first, last), scaled to `size`."""
    with open_clip(path) as c:
        v = _video_stream(c)
        _, _, turns = shape(c, v)
        for i, frame in enumerate(c.decode(v)):
            if i >= last:
                break
            if i >= first:
                yield upright(frame, turns).reformat(width=size[0], height=size[1], format='yuv420p')


def _size_of(path):
    with open_clip(path) as c:
        w, h, _ = shape(c, _video_stream(c))
    return w & ~1, h & ~1


def _constant_rate(fps: float) -> Fraction:
    return Fraction(fps).limit_denominator(1001)


# The six steps ---------------------------------------------------------------------------------------------

def cut_window(src, window, name, dir) -> Path:
    """The window as an mp4, cut at the exact start frame, with its own sound. `fps` brings the picture to that
    constant rate; None keeps the source's frames."""
    w, start, seconds = _window(window)
    fps = _field(w, 'fps')
    fps = None if fps is None else _fps(fps)
    name = _name(name)
    with open_clip(src) as c:
        duration = _seconds(c)
    if duration:
        if start >= duration:
            raise ValueError('start is past the end of the clip')
        seconds = min(seconds, duration - start)
    return atomic_write(_target(dir, name, '.mp4'), lambda tmp: clips.cut_to(Path(src), start, seconds, tmp, fps))


def cut_sound(src, window, name, dir):
    """The window's sound as 16-bit PCM WAV at the asked rate and channel count; None when the clip has no sound
    (or the window lies wholly past its end)."""
    w, start, seconds = _window(window)
    rate = _count(_field(w, 'sampleRate'), 'sampleRate', 1000, 384000)
    channels = _count(_field(w, 'channels'), 'channels', 1, 2)
    name = _name(name)
    x = read_sound(src, start, seconds, rate, channels)
    if x is None or x.shape[1] == 0:
        return None
    return atomic_write(_target(dir, name, '.wav'), lambda tmp: _write_wav(tmp, x, rate))


def last_frames(src, tail, name, dir) -> Path:
    """The last `frames` frames as an mp4 at `fps`, with the sound of the same span when the clip has sound."""
    t = _dict(tail, 'tail')
    frames = _count(_field(t, 'frames'), 'frames', 1, MAX_TAIL_FRAMES)
    fps = _fps(_field(t, 'fps'))
    name = _name(name)
    times = []
    with open_clip(src) as c:
        v = _video_stream(c)
        # Measured from the clip's start, as read_sound measures the span it is handed.
        origin = time_origin(c)
        for f in c.decode(v):
            times.append(frame_seconds(f, v.time_base, origin))
    if not times:
        raise ValueError('the clip holds no frames')
    first = max(0, len(times) - frames)
    size, rate = _size_of(src), _constant_rate(fps)
    kept = len(times) - first
    sound, srate = None, _audio_rate(src)
    if srate:
        start = times[first]
        sound = read_sound(src, 0.0 if math.isnan(start) else max(0.0, start), kept / fps, srate)
    return atomic_write(_target(dir, name, '.mp4'), lambda tmp: _write_mp4(
        tmp, size, rate, _frames_of(src, size, first, len(times)), sound, srate, _TAIL_AUDIO_BITRATE))


def last_picture(src, name, dir) -> Path:
    """The last frame as a PNG of the clip's displayed size."""
    name = _name(name)
    last = None
    with open_clip(src) as c:
        v = _video_stream(c)
        _, _, turns = shape(c, v)
        for last in c.decode(v):
            pass
    if last is None:
        raise ValueError('the clip holds no frames')
    rgb = np.ascontiguousarray(upright(last, turns).to_ndarray(format='rgb24'))
    return atomic_write(_target(dir, name, '.png'), lambda tmp: tmp.write_bytes(png_bytes(rgb)))


def crossfade(a: np.ndarray, b: np.ndarray, n: int) -> np.ndarray:
    """`a` then `b`, the last `n` samples of `a` blended with the first `n` of `b` at equal power (outgoing gain
    cos, incoming gain sin, a quarter wave: ffmpeg's acrossfade with c1=qsin and c2=qsin). The result is n samples
    shorter than the two laid end to end. n is never more than either holds."""
    n = max(0, min(int(n), a.shape[1], b.shape[1]))
    if n == 0:
        return np.concatenate([a, b], axis=1)
    t = np.full(1, 0.5) if n == 1 else np.arange(n) / (n - 1)
    out_gain = np.cos(t * math.pi / 2).astype(np.float32)
    in_gain = np.sin(t * math.pi / 2).astype(np.float32)
    seam = a[:, a.shape[1] - n:] * out_gain + b[:, :n] * in_gain
    return np.concatenate([a[:, :a.shape[1] - n], seam, b[:, n:]], axis=1)


def _plan(scenes, plan):
    if not isinstance(scenes, (list, tuple)) or not 1 <= len(scenes) <= MAX_SCENES:
        raise ValueError(f'a join takes 1 to {MAX_SCENES} scenes')
    p = _dict(plan, 'plan')
    fps = _fps(_field(p, 'fps'))
    with_sound = _field(p, 'withSound')
    if not isinstance(with_sound, bool):
        raise ValueError('withSound must be true or false')
    parts = _field(p, 'parts')
    if not isinstance(parts, (list, tuple)) or len(parts) != len(scenes):
        raise ValueError('there must be one part for each scene')
    checked = []
    for part in parts:
        part = _dict(part, 'part')
        trim = _count(_field(part, 'trimHeadFrames'), 'trimHeadFrames', 0, MAX_FRAMES)
        body = _count(_field(part, 'bodyFrames'), 'bodyFrames', 1, MAX_FRAMES)
        sound = _dict(_field(part, 'sound'), 'sound')
        lo = _number(_field(sound, 'fromSeconds'), 'fromSeconds', 0, MAX_SECONDS)
        hi = _number(_field(sound, 'toSeconds'), 'toSeconds', 0, MAX_SECONDS)
        fade = _number(_field(sound, 'crossfadeSeconds'), 'crossfadeSeconds', 0, MAX_SECONDS)
        if hi <= lo:
            raise ValueError('toSeconds must come after fromSeconds')
        checked.append((trim, body, lo, hi, fade))
    return fps, with_sound, checked


def _joined_sound(scenes, parts, rate):
    acc = None
    for i, (scene, (_, _, lo, hi, fade)) in enumerate(zip(scenes, parts)):
        x = read_sound(scene, lo, hi - lo, rate)
        if x is None:
            raise ValueError(f'scene {i} has no sound')
        # Each span starts `fade` seconds before its body: the blend eats that lead, so the length is unchanged.
        acc = x if acc is None else crossfade(acc, x, round(fade * rate))
    return acc


def join(scenes, plan, name, dir) -> Path:
    """The scenes as one mp4: from each scene drop `trimHeadFrames` frames and keep `bodyFrames` (what the scene
    holds, when that is fewer). With `withSound`, each part's span of sound is laid back, blended into the one
    before at equal power, and encoded to AAC once. Without it the picture is shipped alone."""
    fps, with_sound, parts = _plan(scenes, plan)
    name = _name(name)
    scenes = [Path(s) for s in scenes]
    rate = _constant_rate(fps)
    size = _size_of(scenes[0])
    sound, srate = None, 0
    if with_sound:
        srate = _audio_rate(scenes[0])
        if not srate:
            raise ValueError('scene 0 has no sound')
        sound = _joined_sound(scenes, parts, srate)

    def frames():
        for scene, (trim, body, *_rest) in zip(scenes, parts):
            yield from _frames_of(scene, size, trim, trim + body)

    return atomic_write(_target(dir, name, '.mp4'), lambda tmp: _write_mp4(tmp, size, rate, frames(), sound, srate))
