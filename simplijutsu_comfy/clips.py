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
        count = sum(1 for _ in c.decode(v))
        return {
            'seconds': seconds,
            'width': v.codec_context.width,
            'height': v.codec_context.height,
            'hasAudio': any(s.type == 'audio' for s in c.streams),
            'fps': float(rate) if rate else 0.0,
            'frameCount': count,
        }


def _cut_audio(frame, state, resampler, out_stream, out, lo_s, hi_s):
    """Pass on the part of one decoded sound frame that lies inside [lo_s, hi_s) samples, padding any gap with silence."""
    rate = out_stream.codec_context.sample_rate
    t = _frame_seconds(frame, Fraction(1, rate))
    start = state['next'] if math.isnan(t) else round(t * rate)
    for f in resampler.resample(frame):
        n = f.samples
        lo, hi = max(start, lo_s), min(start + n, hi_s)
        if hi > lo:
            arr = f.to_ndarray()
            piece = arr[:, lo - start:hi - start]
            gap = lo - (lo_s + state['written'])
            if gap > 0:
                piece = np.concatenate([np.zeros((arr.shape[0], gap), dtype=arr.dtype), piece], axis=1)
            _emit_audio(piece, f, state, out_stream, out)
        start += n
        state['next'] = start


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
        fps = v.average_rate or v.guessed_rate or Fraction(30)
        half = 0.5 / float(fps)
        width, height = v.codec_context.width & ~1, v.codec_context.height & ~1
        ov = out.add_stream('libx264', rate=fps)
        ov.width, ov.height, ov.pix_fmt = width, height, 'yuv420p'
        ov.options = dict(_X264_OPTIONS)
        oa = resampler = None
        if a is not None:
            rate = a.codec_context.sample_rate or 44100
            oa = out.add_stream('aac', rate=rate)
            oa.layout = 'stereo'
            resampler = av.AudioResampler(format='fltp', layout='stereo', rate=rate)
        lo_s, hi_s = round(start * (oa.codec_context.sample_rate if oa else 1)), round(end * (oa.codec_context.sample_rate if oa else 1))
        astate = {'written': 0, 'next': lo_s}
        if start > 0:
            # Backward to the keyframe at or before start; the frames before start are dropped below.
            c.seek(int(start * av.time_base), backward=True, any_frame=False)
        count, v_done, a_done = 0, False, a is None
        streams = [v] + ([a] if a is not None else [])
        for packet in c.demux(*streams):
            for frame in packet.decode():
                if packet.stream is v:
                    t = _frame_seconds(frame, v.time_base)
                    if t >= end - half:
                        v_done = True
                        continue
                    if t < start - half:
                        continue
                    nf = frame.reformat(width=width, height=height, format='yuv420p')
                    nf.pts, nf.time_base = count, Fraction(1, 1) / fps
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
                _cut_audio_tail(f, astate, oa, out, lo_s, hi_s)
            for p in oa.encode(None):
                out.mux(p)
        for p in ov.encode(None):
            out.mux(p)
        if count == 0:
            raise ValueError('the window holds no frames')


def _cut_audio_tail(f, state, out_stream, out, lo_s, hi_s):
    n = f.samples
    start = state['next']
    lo, hi = max(start, lo_s), min(start + n, hi_s)
    if hi > lo:
        _emit_audio(f.to_ndarray()[:, lo - start:hi - start], f, state, out_stream, out)


def trim(path, start, seconds, out_dir) -> Path:
    start, seconds = float(start), float(seconds)
    if not math.isfinite(start) or start < 0:
        raise ValueError('start must be 0 or more')
    if not math.isfinite(seconds) or seconds <= 0:
        raise ValueError('seconds must be above 0')
    src, out_dir = Path(path), Path(out_dir)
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
    n = max(1, min(240, round(count)))
    h = max(16, min(512, round(height / 2) * 2))
    out_dir.mkdir(parents=True, exist_ok=True)
    final = out_dir / f'strip-{_key(src, "strip", n, h)}.png'
    with _open(src) as c:
        v = next((s for s in c.streams if s.type == 'video'), None)
        if v is None:
            raise ValueError('no video stream')
        tile_w = 2 * math.ceil(h * v.codec_context.width / v.codec_context.height / 2)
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
                tiles.append(_tile(frame, tile_w, h))
                i += 1
            if i >= n:
                break
        if last is None:
            raise ValueError('the clip holds no frames')
        while len(tiles) < n:
            tiles.append(_tile(last, tile_w, h))
    tmp = _tmp_name(final)
    try:
        tmp.write_bytes(_png_bytes(np.concatenate(tiles, axis=1)))
        os.replace(tmp, final)
    finally:
        tmp.unlink(missing_ok=True)
    return result


def _tile(frame, w: int, h: int) -> np.ndarray:
    return frame.reformat(width=w, height=h, format='rgb24').to_ndarray()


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
