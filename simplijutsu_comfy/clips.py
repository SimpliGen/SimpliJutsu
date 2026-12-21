"""Clip tools with PyAV: read a clip's shape, cut a window out of it, draw its frame strip, copy a result into
the input folder and delete a take. Each takes plain paths; the routes turn handles into paths first.

Results that are made once (a cut, a strip) are cached by the source's size and modification time plus the ask,
written under a temporary name in the same folder and renamed into place, so a half-written file never answers.
Only PyAV calls that exist from 17.1 on are used, because ComfyUI ships its own PyAV.
"""
from __future__ import annotations

import hashlib
import math
import os
import re
import shutil
import struct
import uuid
import zlib
from fractions import Fraction
from pathlib import Path

import av
import numpy as np

from .paths import ROOT_FOLDER, Refused, Roots, resolve_handle

# Same encode settings as SimpliGen's trim, so a cut looks the same from either host.
_X264_OPTIONS = {'crf': '16', 'preset': 'veryfast'}
# Past this length the strip reads keyframes only: quick on a long clip, exact frames on a short one.
_STRIP_FULL_DECODE_SECONDS = 180
_TAKE_ID = re.compile(r'^take-[a-z0-9-]{6,64}$')
CACHE_HANDLE_DIR = 'input/simplijutsu/cache'
# A fine output time base keeps a variable-frame-rate source's own timing, so the picture stays in step with the sound.
_OUT_TB = Fraction(1, 90000)
_MAX_ASPECT = 8
_STRIP_MAX_COUNT, _STRIP_MAX_WIDTH = 64, 16384


def cache_dir(roots: Roots) -> Path:
    return resolve_handle(f'{CACHE_HANDLE_DIR}/_', roots, write=True).parent


def _open(path):
    path = Path(path)
    if not path.is_file():
        raise FileNotFoundError(str(path))
    return av.open(str(path))


def _frame_seconds(frame, fallback_tb) -> float:
    tb = frame.time_base or fallback_tb
    return float(frame.pts * tb) if frame.pts is not None else math.nan


def _display_turns(frame, stream) -> int:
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


def _upright(frame, turns: int):
    if not turns:
        return frame
    arr = np.ascontiguousarray(np.rot90(frame.to_ndarray(format='rgb24'), turns))
    return av.VideoFrame.from_ndarray(arr, format='rgb24')


def _shape(c, v):
    """(displayed width, displayed height, quarter turns), read from the first frame. Refuses an empty or extreme
    shape, then rewinds the container."""
    w, h, turns = v.codec_context.width, v.codec_context.height, 0
    for fr in c.decode(v):
        w, h, turns = fr.width, fr.height, _display_turns(fr, v)
        break
    c.seek(0)
    if turns % 2:
        w, h = h, w
    if w <= 0 or h <= 0 or max(w, h) > _MAX_ASPECT * min(w, h):
        raise ValueError('the clip is empty or has an extreme shape')
    return w, h, turns


def _key(path: Path, *parts) -> str:
    st = Path(path).stat()
    raw = '|'.join(str(p) for p in (Path(path).resolve(), st.st_size, st.st_mtime_ns, *parts))
    return hashlib.sha1(raw.encode('utf-8')).hexdigest()


def _tmp_name(final: Path) -> Path:
    return final.with_name(f'{final.stem}.{os.getpid()}.{uuid.uuid4().hex[:8]}.part{final.suffix}')


def probe(path) -> dict:
    with _open(path) as c:
        v = next((s for s in c.streams if s.type == 'video'), None)
        if v is None:
            raise ValueError('no video stream')
        seconds = float(c.duration) / av.time_base if c.duration else 0.0
        if not seconds and v.duration and v.time_base:
            seconds = float(v.duration * v.time_base)
        rate = v.average_rate or v.guessed_rate
        width, height, _ = _shape(c, v)
        count = sum(1 for _ in c.decode(v))
        return {
            'seconds': seconds,
            'width': width,
            'height': height,
            'hasAudio': any(s.type == 'audio' for s in c.streams),
            'fps': float(rate) if rate else 0.0,
            'frameCount': count,
        }


def _cut_audio(frame, state, resampler, out_stream, out, lo_s, hi_s):
    """Pass on the part of one decoded sound frame that lies inside [lo_s, hi_s) samples, padding any gap with silence."""
    rate = out_stream.codec_context.sample_rate
    t = _frame_seconds(frame, Fraction(1, rate))
    state['next'] = state['next'] if math.isnan(t) else round(t * rate)
    for f in resampler.resample(frame):
        _take_audio(f, state, out_stream, out, lo_s, hi_s)


def _take_audio(f, state, out_stream, out, lo_s, hi_s):
    n = f.samples
    start = state['next']
    state['next'] = start + n
    lo, hi = max(start, lo_s), min(start + n, hi_s)
    room = (hi_s - lo_s) - state['written']
    if hi <= lo or room <= 0:
        return
    arr = f.to_ndarray()
    piece = arr[:, lo - start:hi - start]
    gap = min(max(0, lo - (lo_s + state['written'])), room)
    if gap:
        piece = np.concatenate([np.zeros((arr.shape[0], gap), dtype=arr.dtype), piece], axis=1)
    # Never write more sound than the window holds, whatever the timestamps say.
    _emit_audio(piece[:, :room], f, state, out_stream, out)


def _emit_audio(piece, like, state, out_stream, out):
    rate = out_stream.codec_context.sample_rate
    nf = av.AudioFrame.from_ndarray(np.ascontiguousarray(piece), format=like.format.name, layout=like.layout.name)
    nf.sample_rate = rate
    nf.pts = state['written']
    nf.time_base = Fraction(1, rate)
    state['written'] += piece.shape[1]
    for p in out_stream.encode(nf):
        out.mux(p)


def _trim_to(src: Path, start: float, seconds: float, dest: Path) -> None:
    end = start + seconds
    with _open(src) as c, av.open(str(dest), 'w', format='mp4') as out:
        v = next((s for s in c.streams if s.type == 'video'), None)
        if v is None:
            raise ValueError('no video stream')
        a = next((s for s in c.streams if s.type == 'audio'), None)
        width, height, turns = _shape(c, v)
        width, height = width & ~1, height & ~1
        rate = v.average_rate or v.guessed_rate
        # A guessed rate such as 1000/1 (webm) would wreck the encoder's rate control; the timing comes from pts anyway.
        rate = rate if rate and 1 <= rate <= 240 else Fraction(30)
        half = 0.5 / float(rate)
        ov = out.add_stream('libx264', rate=rate)
        ov.width, ov.height, ov.pix_fmt = width, height, 'yuv420p'
        ov.options = dict(_X264_OPTIONS)
        ov.codec_context.time_base = _OUT_TB
        oa = resampler = None
        srate = 1
        if a is not None:
            srate = a.codec_context.sample_rate or 44100
            oa = out.add_stream('aac', rate=srate)
            oa.layout = 'stereo'
            resampler = av.AudioResampler(format='fltp', layout='stereo', rate=srate)
        lo_s, hi_s = round(start * srate), round(end * srate)
        astate = {'written': 0, 'next': lo_s}
        if start > 0:
            # Backward to the keyframe at or before start; the frames before start are dropped below.
            c.seek(int(start * av.time_base), backward=True, any_frame=False)
        count, first_t, last_pts, v_done, a_done = 0, None, -1, False, a is None
        streams = [v] + ([a] if a is not None else [])
        for packet in c.demux(*streams):
            for frame in packet.decode():
                if packet.stream is v:
                    t = _frame_seconds(frame, v.time_base)
                    if math.isnan(t) or t < start - half:
                        continue
                    if t >= end - half:
                        v_done = True
                        continue
                    # The source's own timing, relative to the first kept frame: a variable-rate clip keeps its pace.
                    first_t = t if first_t is None else first_t
                    pts = round((t - first_t) / float(_OUT_TB))
                    if pts <= last_pts:
                        continue
                    last_pts = pts
                    nf = _upright(frame, _display_turns(frame, v)).reformat(width=width, height=height, format='yuv420p')
                    nf.pts, nf.time_base = pts, _OUT_TB
                    count += 1
                    for p in ov.encode(nf):
                        out.mux(p)
                elif oa is not None and not a_done:
                    t = _frame_seconds(frame, a.time_base)
                    if not math.isnan(t) and t >= end:
                        a_done = True
                        continue
                    _cut_audio(frame, astate, resampler, oa, out, lo_s, hi_s)
            if v_done and a_done:
                break
        if oa is not None:
            for f in resampler.resample(None):
                _take_audio(f, astate, oa, out, lo_s, hi_s)
            for p in oa.encode(None):
                out.mux(p)
        for p in ov.encode(None):
            out.mux(p)
        if count == 0:
            raise ValueError('the window holds no frames')


def trim(path, start, seconds, out_dir) -> Path:
    start, seconds = float(start), float(seconds)
    if not math.isfinite(start) or not math.isfinite(seconds) or seconds <= 0:
        raise ValueError('start and seconds must be finite, seconds above 0')
    start = max(0.0, start)
    src, out_dir = Path(path), Path(out_dir)
    with _open(src) as c:
        duration = float(c.duration) / av.time_base if c.duration else 0.0
    if duration:
        # The window never reaches past the clip, so the same ask on any overlong window is one cache entry.
        if start >= duration:
            raise ValueError('start is past the end of the clip')
        seconds = min(seconds, duration - start)
    out_dir.mkdir(parents=True, exist_ok=True)
    final = out_dir / f'trim-{_key(src, "trim", start, seconds)}.mp4'
    if final.is_file() and final.stat().st_size > 0:
        return final
    tmp = _tmp_name(final)
    try:
        _trim_to(src, start, seconds, tmp)
        os.replace(tmp, final)
    finally:
        tmp.unlink(missing_ok=True)
    return final


def _png_bytes(rgb: np.ndarray) -> bytes:
    h, w, _ = rgb.shape
    raw = b''.join(b'\x00' + rgb[y].tobytes() for y in range(h))

    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack('>I', len(data)) + body + struct.pack('>I', zlib.crc32(body) & 0xFFFFFFFF)

    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(raw, 6)) + chunk(b'IEND', b''))


def strip(path, count, height, out_dir) -> dict:
    src, out_dir = Path(path), Path(out_dir)
    if not math.isfinite(count) or not math.isfinite(height):
        raise ValueError('count and height must be finite')
    n = max(1, min(_STRIP_MAX_COUNT, round(count)))
    h = max(16, min(512, round(height / 2) * 2))
    out_dir.mkdir(parents=True, exist_ok=True)
    with _open(src) as c:
        v = next((s for s in c.streams if s.type == 'video'), None)
        if v is None:
            raise ValueError('no video stream')
        width, height, turns = _shape(c, v)
        tile_w = 2 * math.ceil(h * width / height / 2)
        n = max(1, min(n, _STRIP_MAX_WIDTH // tile_w))
        final = out_dir / f'strip-{_key(src, "strip", n, h)}.png'
        result = {'path': final, 'count': n, 'tileWidth': tile_w, 'tileHeight': h}
        if final.is_file() and final.stat().st_size > 0:
            return result
        seconds = float(c.duration) / av.time_base if c.duration else 0.0
        if seconds > _STRIP_FULL_DECODE_SECONDS:
            v.codec_context.skip_frame = 'NONKEY'
        targets = [(i + 0.5) * seconds / n for i in range(n)]
        tiles, last, i = [], None, 0
        for frame in c.decode(v):
            t = _frame_seconds(frame, v.time_base)
            if math.isnan(t):
                continue
            last = frame
            while i < n and t >= targets[i]:
                tiles.append(_tile(frame, turns, tile_w, h))
                i += 1
            if i >= n:
                break
        if last is None:
            raise ValueError('the clip holds no frames')
        while len(tiles) < n:
            tiles.append(_tile(last, turns, tile_w, h))
    tmp = _tmp_name(final)
    try:
        tmp.write_bytes(_png_bytes(np.concatenate(tiles, axis=1)))
        os.replace(tmp, final)
    finally:
        tmp.unlink(missing_ok=True)
    return result


def _tile(frame, turns: int, w: int, h: int) -> np.ndarray:
    return _upright(frame, turns).reformat(width=w, height=h, format='rgb24').to_ndarray()


def copy_to_input(path, dir) -> Path:
    src, dest_dir = Path(path), Path(dir)
    if not src.is_file():
        raise FileNotFoundError(str(src))
    dest_dir.mkdir(parents=True, exist_ok=True)
    final = dest_dir / src.name
    tmp = _tmp_name(final)
    try:
        shutil.copyfile(src, tmp)
        os.replace(tmp, final)
    finally:
        tmp.unlink(missing_ok=True)
    return final


def delete_take(take_id, roots: Roots) -> int:
    if not isinstance(take_id, str) or not _TAKE_ID.match(take_id):
        raise Refused('bad take id')
    base = roots.output_dir.resolve() / ROOT_FOLDER
    target = base / take_id
    if not target.exists():
        return 0
    # A link at the take folder must never send the delete elsewhere.
    if target.resolve().parent != base or target.is_symlink():
        raise Refused('take folder leaves its root')
    files = sum(1 for p in target.rglob('*') if p.is_file())
    shutil.rmtree(target)
    return files
