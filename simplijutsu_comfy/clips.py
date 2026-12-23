"""Clip tools with PyAV: read a clip's shape, cut a window out of it, draw its frame strip, copy a result into
the input folder and delete a take. Each takes plain paths; the routes turn handles into paths first.

Results that are made once (a cut, a strip) are cached by the source's size and modification time plus the ask,
written under a temporary name in the same folder and renamed into place, so a half-written file never answers.
Only PyAV calls that exist from 17.0 on are used, because ComfyUI ships its own PyAV.
"""
from __future__ import annotations

import hashlib
import math
import os
import re
import shutil
from fractions import Fraction
from pathlib import Path

import av
import numpy as np

from .media_io import (OUT_TB as _OUT_TB, atomic_write, X264_OPTIONS as _X264_OPTIONS, display_turns as _display_turns,
                       frame_seconds as _frame_seconds, open_clip as _open, png_bytes as _png_bytes,
                       seek_before as _seek_before, shape as _shape, time_origin as _time_origin, upright as _upright)
from .paths import ROOT_FOLDER, Refused, Roots, resolve_handle
from .takes import TAKE_ID, held_files

# Past this length the strip reads keyframes only: quick on a long clip, exact frames on a short one.
_STRIP_FULL_DECODE_SECONDS = 180
RUNS_FOLDER = 'runs'
CACHE_HANDLE_DIR = 'input/simplijutsu/cache'
_STRIP_MAX_COUNT, _STRIP_MAX_WIDTH = 64, 16384


def cache_dir(roots: Roots) -> Path:
    return resolve_handle(f'{CACHE_HANDLE_DIR}/_', roots, write=True).parent


def _key(path: Path, *parts) -> str:
    st = Path(path).stat()
    raw = '|'.join(str(p) for p in (Path(path).resolve(), st.st_size, st.st_mtime_ns, *parts))
    return hashlib.sha1(raw.encode('utf-8')).hexdigest()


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
        # No frame count: nobody reads one from here, and counting decodes the whole clip on every pick.
        # run_media.probe counts for the scene chain, which needs it.
        return {
            'seconds': seconds,
            'width': width,
            'height': height,
            'hasAudio': any(s.type == 'audio' for s in c.streams),
            'fps': float(rate) if rate else 0.0,
        }


def _cut_audio(frame, state, resampler, out_stream, out, lo_s, hi_s):
    """Pass on the part of one decoded sound frame that lies inside [lo_s, hi_s) samples, padding any gap with silence."""
    rate = out_stream.codec_context.sample_rate
    t = _frame_seconds(frame, Fraction(1, rate), state['origin'])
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


def cut_to(src: Path, start: float, seconds: float, dest: Path, fps=None) -> None:
    """Write the window [start, start + seconds) of `src` to `dest`, decoded to the exact start frame, with its own
    sound when it has any. `fps` brings the picture to that constant rate (each tick takes the nearest source
    frame, so frames are dropped or repeated and the real-time length stays); None keeps the source's frames and
    timing. A window that runs past the end gives what is there. Times are measured from the clip's own start."""
    end = start + seconds
    with _open(src) as c, av.open(str(dest), 'w', format='mp4') as out:
        v = next((s for s in c.streams if s.type == 'video'), None)
        if v is None:
            raise ValueError('no video stream')
        a = next((s for s in c.streams if s.type == 'audio'), None)
        origin = _time_origin(c)
        width, height, turns = _shape(c, v)
        width, height = width & ~1, height & ~1
        rate = v.average_rate or v.guessed_rate
        # A guessed rate such as 1000/1 (webm) would wreck the encoder's rate control; the timing comes from pts anyway.
        rate = rate if rate and 1 <= rate <= 240 else Fraction(30)
        half = 0.5 / float(rate)
        src_interval = 1 / float(rate)
        if fps is not None:
            rate = Fraction(fps).limit_denominator(1001)
        ticks = {'held': None, 'origin': None, 'next': 0, 'cap': round(seconds * float(rate))}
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
        astate = {'written': 0, 'next': lo_s, 'origin': origin}
        if start > 0:
            # Backward to the keyframe at or before start; the frames before start are dropped below.
            _seek_before(c, v, start - half, origin)
        count, first_t, last_pts, v_done, a_done = 0, None, -1, False, a is None

        def emit(held, k):
            nonlocal count
            held.pts, held.time_base = round(Fraction(k) / rate / _OUT_TB), _OUT_TB
            count += 1
            for p in ov.encode(held):
                out.mux(p)

        def advance(until):
            """Give every output tick that falls before `until` the held frame."""
            t_held, frame = ticks['held']
            while ticks['next'] < ticks['cap'] and ticks['origin'] + ticks['next'] / float(rate) < until:
                emit(frame, ticks['next'])
                ticks['next'] += 1

        streams = [v] + ([a] if a is not None else [])
        for packet in c.demux(*streams):
            for frame in packet.decode():
                if packet.stream is v:
                    t = _frame_seconds(frame, v.time_base, origin)
                    if math.isnan(t) or t < start - half:
                        continue
                    if t >= end - half:
                        v_done = True
                        continue
                    if fps is not None:
                        nf = _upright(frame, _display_turns(frame, v)).reformat(width=width, height=height, format='yuv420p')
                        if ticks['held'] is None:
                            ticks['origin'] = t
                        else:
                            # Ticks closer to the frame before this one than to this one take the earlier frame.
                            advance((ticks['held'][0] + t) / 2)
                            src_interval = t - ticks['held'][0] if t > ticks['held'][0] else src_interval
                        ticks['held'] = (t, nf)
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
                    t = _frame_seconds(frame, a.time_base, origin)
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
        if ticks['held'] is not None:
            # The last source frame lasts until the next one would have started, but never past the window.
            final_end = min(end, ticks['held'][0] + src_interval)
            ticks['cap'] = max(0, min(ticks['cap'], round((final_end - ticks['origin']) * float(rate))))
            advance(math.inf)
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
    atomic_write(final, lambda tmp: cut_to(src, start, seconds, tmp))
    return final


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
        origin = _time_origin(c)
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
            t = _frame_seconds(frame, v.time_base, origin)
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
    atomic_write(final, lambda tmp: tmp.write_bytes(_png_bytes(np.concatenate(tiles, axis=1))))
    return result


def _tile(frame, turns: int, w: int, h: int) -> np.ndarray:
    return _upright(frame, turns).reformat(width=w, height=h, format='rgb24').to_ndarray()


def copy_to_input(path, dir) -> Path:
    src, dest_dir = Path(path), Path(dir)
    if not src.is_file():
        raise FileNotFoundError(str(src))
    dest_dir.mkdir(parents=True, exist_ok=True)
    final = dest_dir / src.name
    return atomic_write(final, lambda tmp: shutil.copyfile(src, tmp))


def delete_take(take_id, roots: Roots) -> int:
    """Delete a take's result folder (output/simplijutsu/<take>) and its working folder
    (input/simplijutsu/runs/<take>: the clip's own sound, the scene windows and tails), and the takes it held in the
    input folder's root. Both folders are checked before either is touched, so a link at one never leaves the other
    half deleted. Answers how many files went."""
    if not isinstance(take_id, str) or not TAKE_ID.fullmatch(take_id):
        raise Refused('bad take id')
    folders = [roots.output_dir.resolve() / ROOT_FOLDER, roots.input_dir.resolve() / ROOT_FOLDER / RUNS_FOLDER]
    targets = []
    for base in folders:
        target = base / take_id
        if not target.exists() and not target.is_symlink():
            continue
        # A link (or junction) at the take folder must never send the delete elsewhere.
        if target.is_symlink() or _is_junction(target) or target.resolve().parent != base:
            raise Refused('take folder leaves its root')
        targets.append(target)
    files = 0
    for target in targets:
        files += sum(1 for p in target.rglob('*') if p.is_file())
        shutil.rmtree(target)
    # The takes its scenes were held from, in the input folder's root (takes.hold_take).
    for held in held_files(take_id, roots):
        held.unlink()
        files += 1
    return files


def _is_junction(path: Path) -> bool:
    # Path.is_junction is new in Python 3.12; os.path.isjunction too. Before that a junction reads as a plain folder,
    # and the resolve() check above still catches one that points out of the root.
    check = getattr(os.path, 'isjunction', None)
    return bool(check and check(path))
