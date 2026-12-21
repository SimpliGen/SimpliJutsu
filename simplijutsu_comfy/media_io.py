"""What the clip tools and the scene chain's media steps share: opening a clip, reading its timing, rotation and
shape, the encoder settings, a PNG writer and the temporary name an atomic write goes through. Only PyAV calls
that exist from 17.0 on are used, because ComfyUI ships its own PyAV.
"""
from __future__ import annotations

import math
import os
import struct
import uuid
import zlib
from fractions import Fraction
from pathlib import Path

import av
import numpy as np

# Same encode settings as SimpliGen's trim, so a cut looks the same from either host.
X264_OPTIONS = {'crf': '16', 'preset': 'veryfast'}
# A fine output time base keeps a variable-frame-rate source's own timing, so the picture stays in step with the sound.
OUT_TB = Fraction(1, 90000)
MAX_ASPECT = 8


def open_clip(path):
    path = Path(path)
    if not path.is_file():
        raise FileNotFoundError(str(path))
    return av.open(str(path))


def time_origin(c) -> float:
    """Where the clip's own time starts, in seconds of its timestamps. An MPEG-TS cut from a broadcast or a camera can
    start hundreds of seconds in; every window is measured from here, as ffmpeg's -ss is. The container's start time,
    else the first video frame's time (the container is rewound after), else 0."""
    if c.start_time is not None:
        return c.start_time / av.time_base
    v = next((s for s in c.streams if s.type == 'video'), None)
    t = math.nan
    if v is not None:
        for frame in c.decode(v):
            t = frame_seconds(frame, v.time_base)
            break
        c.seek(0)
    return t if math.isfinite(t) else 0.0


def seek_before(c, stream, seconds: float, origin: float) -> None:
    """Seek so that decoding `stream` starts at or before `seconds` into the clip (measured from `origin`). In an mp4 a
    seek lands on the keyframe at or before its target, but in an MPEG-TS it goes by the stream clock and can land
    after it, losing the frames between. So the landing is checked on the first decoded frame, and the seek goes
    further back (1 s, 2 s, 4 s, ...) until it lands in time, or rewinds to the start."""
    lead = 0.0
    while seconds - lead > 0:
        target = int((origin + seconds - lead) * av.time_base)
        c.seek(target, backward=True, any_frame=False)
        first = math.nan
        for frame in c.decode(stream):
            first = frame_seconds(frame, stream.time_base, origin)
            break
        if first <= seconds:
            c.seek(target, backward=True, any_frame=False)
            return
        lead = 1.0 if lead == 0 else lead * 2
    c.seek(0)


def frame_seconds(frame, fallback_tb, origin: float = 0.0) -> float:
    """The frame's time in seconds from `origin` (time_origin of its container), NaN when it carries none."""
    tb = frame.time_base or fallback_tb
    return float(frame.pts * tb) - origin if frame.pts is not None else math.nan


def display_turns(frame, stream) -> int:
    """Quarter turns (np.rot90 steps) that make a decoded frame upright. ffmpeg autorotates the same way, so
    SimpliGen's tools agree. `frame.rotation` (PyAV 16 and later) is the first choice; then the display matrix
    side data (PyAV hands out either enum keys or SideData objects, depending on its version); then the old
    `rotate` tag."""
    try:
        return round(frame.rotation / 90) % 4
    except (AttributeError, TypeError, ValueError):
        pass
    try:
        for key in frame.side_data:
            kind = getattr(key, 'type', key)
            if getattr(kind, 'name', '') == 'DISPLAYMATRIX':
                data = key if hasattr(key, 'buffer_size') else frame.side_data[key]
                m = np.frombuffer(bytes(data), dtype='<i4')
                if len(m) >= 9:
                    s0, s1 = math.hypot(m[0], m[3]), math.hypot(m[1], m[4])
                    if s0 and s1:
                        return round(-math.degrees(math.atan2(m[1] / s1, m[0] / s0)) / 90) % 4
                return 0
    except (AttributeError, TypeError, ValueError):
        pass
    try:
        return (-round(float(stream.metadata.get('rotate', 0)) / 90)) % 4
    except (AttributeError, TypeError, ValueError):
        return 0


def upright(frame, turns: int):
    if not turns:
        return frame
    arr = np.ascontiguousarray(np.rot90(frame.to_ndarray(format='rgb24'), turns))
    return av.VideoFrame.from_ndarray(arr, format='rgb24')


def shape(c, v):
    """(displayed width, displayed height, quarter turns), read from the first frame. Refuses an empty or extreme
    shape, then rewinds the container."""
    w, h, turns = v.codec_context.width, v.codec_context.height, 0
    for fr in c.decode(v):
        w, h, turns = fr.width, fr.height, display_turns(fr, v)
        break
    c.seek(0)
    if turns % 2:
        w, h = h, w
    if w <= 0 or h <= 0 or max(w, h) > MAX_ASPECT * min(w, h):
        raise ValueError('the clip is empty or has an extreme shape')
    return w, h, turns


def tmp_name(final: Path) -> Path:
    return final.with_name(f'{final.stem}.{os.getpid()}.{uuid.uuid4().hex[:8]}.part{final.suffix}')


def atomic_write(final, writer) -> Path:
    """Run `writer(temporary_path)` and rename the result into place, so a half-written file never answers."""
    final = Path(final)
    tmp = tmp_name(final)
    try:
        writer(tmp)
        os.replace(tmp, final)
    finally:
        tmp.unlink(missing_ok=True)
    return final


def png_bytes(rgb: np.ndarray) -> bytes:
    h, w, _ = rgb.shape
    raw = b''.join(b'\x00' + rgb[y].tobytes() for y in range(h))

    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack('>I', len(data)) + body + struct.pack('>I', zlib.crc32(body) & 0xFFFFFFFF)

    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(raw, 6)) + chunk(b'IEND', b''))
