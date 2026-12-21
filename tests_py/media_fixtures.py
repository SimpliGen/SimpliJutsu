"""Small test clips made with PyAV. Each frame is a flat grey whose level is its index, so a cut is checked by
reading one frame back."""
from fractions import Fraction
from pathlib import Path

import struct

import av
import numpy as np

SECONDS, FPS, WIDTH, HEIGHT, RATE = 3, 30, 320, 180, 44100


def level(index: int) -> int:
    return 20 + 2 * index


MARKER = 60


def make_clip(path, audio: bool = True, width: int = WIDTH, height: int = HEIGHT, marker: bool = False) -> Path:
    """`marker` paints a white square in the top left corner of every stored frame."""
    path = Path(path)
    with av.open(str(path), 'w', format='mp4') as out:
        v = out.add_stream('libx264', rate=FPS)
        v.width, v.height, v.pix_fmt = width, height, 'yuv420p'
        v.options = {'crf': '8', 'g': '15'}
        a = None
        if audio:
            a = out.add_stream('aac', rate=RATE)
            a.layout = 'stereo'
        for i in range(SECONDS * FPS):
            img = np.full((height, width, 3), level(i), dtype=np.uint8)
            if marker:
                img[:MARKER, :MARKER] = 255
            f = av.VideoFrame.from_ndarray(img, format='rgb24').reformat(format='yuv420p')
            f.pts, f.time_base = i, Fraction(1, FPS)
            for p in v.encode(f):
                out.mux(p)
        for p in v.encode(None):
            out.mux(p)
        if a is not None:
            n = SECONDS * RATE
            tone = (0.3 * np.sin(2 * np.pi * 440 * np.arange(n) / RATE)).astype(np.float32)
            step = 1024
            for s in range(0, n, step):
                chunk = tone[s:s + step]
                f = av.AudioFrame.from_ndarray(np.stack([chunk, chunk]), format='fltp', layout='stereo')
                f.sample_rate, f.pts, f.time_base = RATE, s, Fraction(1, RATE)
                for p in a.encode(f):
                    out.mux(p)
            for p in a.encode(None):
                out.mux(p)
    return path


def frame_means(path):
    """Mean pixel value of every frame, in order."""
    with av.open(str(path)) as c:
        return [float(f.to_ndarray(format='gray').mean()) for f in c.decode(c.streams.video[0])]


# Quarter turns as an mp4 track matrix (16.16 fixed point, last cell 2.30), the way a phone writes a portrait clip.
MATRICES = {
    90: (0, 0x10000, 0, -0x10000, 0, 0, 0, 0, 0x40000000),
    270: (0, -0x10000, 0, 0x10000, 0, 0, 0, 0, 0x40000000),
    180: (-0x10000, 0, 0, 0, -0x10000, 0, 0, 0, 0x40000000),
}


def set_rotation(path, degrees: int) -> Path:
    """Write a display matrix into the first track header, in place. Done on the bytes so it works on any PyAV."""
    path = Path(path)
    data = bytearray(path.read_bytes())
    at = data.find(b'tkhd')
    assert at > 0 and data[at + 4] == 0, 'expected a version 0 track header'
    start = at + 4 + 40
    data[start:start + 36] = struct.pack('>9i', *MATRICES[degrees])
    path.write_bytes(bytes(data))
    return path


def make_vfr_clip(path) -> Path:
    """Dense then sparse: 30 fps for 1.5 s, then 10 fps for 1.5 s (average 20 fps), with a 440 Hz tone for all 3 s."""
    path = Path(path)
    tb = Fraction(1, 90000)
    times = [Fraction(k, 30) for k in range(45)] + [Fraction(3, 2) + Fraction(j, 10) for j in range(15)]
    with av.open(str(path), 'w', format='mp4') as out:
        v = out.add_stream('libx264', rate=FPS)
        v.width, v.height, v.pix_fmt = WIDTH, HEIGHT, 'yuv420p'
        v.options = {'crf': '8', 'g': '15'}
        v.codec_context.time_base = tb
        a = out.add_stream('aac', rate=RATE)
        a.layout = 'stereo'
        for i, t in enumerate(times):
            img = np.full((HEIGHT, WIDTH, 3), level(i), dtype=np.uint8)
            f = av.VideoFrame.from_ndarray(img, format='rgb24').reformat(format='yuv420p')
            f.pts, f.time_base = int(t / tb), tb
            for p in v.encode(f):
                out.mux(p)
        for p in v.encode(None):
            out.mux(p)
        n = SECONDS * RATE
        tone = (0.3 * np.sin(2 * np.pi * 440 * np.arange(n) / RATE)).astype(np.float32)
        for s in range(0, n, 1024):
            chunk = tone[s:s + 1024]
            f = av.AudioFrame.from_ndarray(np.stack([chunk, chunk]), format='fltp', layout='stereo')
            f.sample_rate, f.pts, f.time_base = RATE, s, Fraction(1, RATE)
            for p in a.encode(f):
                out.mux(p)
        for p in a.encode(None):
            out.mux(p)
    return path


def frame_times(path):
    with av.open(str(path)) as c:
        s = c.streams.video[0]
        return [float(f.pts * f.time_base) for f in c.decode(s)]


def stream_seconds(path, kind):
    with av.open(str(path)) as c:
        s = next(x for x in c.streams if x.type == kind)
        return float(s.duration * s.time_base)


def corner_of_marker(gray) -> str:
    """Which corner of a gray picture holds the bright square: tl, tr, bl or br."""
    h, w = gray.shape
    q = {'tl': gray[:h // 4, :w // 4], 'tr': gray[:h // 4, -(w // 4):],
         'bl': gray[-(h // 4):, :w // 4], 'br': gray[-(h // 4):, -(w // 4):]}
    return max(q, key=lambda k: q[k].mean())


TS_OFFSET = 600


def make_ts_clip(path, offset: int = TS_OFFSET) -> Path:
    """An MPEG-TS clip whose timestamps start `offset` seconds in, as a cut from a broadcast or a camera stream does.
    The picture is grey by frame index (as make_clip); the sound is a 440 Hz tone whose loudness steps up each
    second (0.1, 0.2, 0.3), so a span of it tells where it was read from."""
    path = Path(path)
    with av.open(str(path), 'w', format='mpegts') as out:
        v = out.add_stream('libx264', rate=FPS)
        v.width, v.height, v.pix_fmt = WIDTH, HEIGHT, 'yuv420p'
        v.options = {'crf': '8', 'g': '15'}
        a = out.add_stream('aac', rate=RATE)
        a.layout = 'stereo'
        for i in range(SECONDS * FPS):
            img = np.full((HEIGHT, WIDTH, 3), level(i), dtype=np.uint8)
            f = av.VideoFrame.from_ndarray(img, format='rgb24').reformat(format='yuv420p')
            f.pts, f.time_base = i + offset * FPS, Fraction(1, FPS)
            for p in v.encode(f):
                out.mux(p)
        for p in v.encode(None):
            out.mux(p)
        n = SECONDS * RATE
        t = np.arange(n)
        tone = ((0.1 + 0.1 * (t // RATE)) * np.sin(2 * np.pi * 440 * t / RATE)).astype(np.float32)
        for s in range(0, n, 1024):
            chunk = tone[s:s + 1024]
            f = av.AudioFrame.from_ndarray(np.stack([chunk, chunk]), format='fltp', layout='stereo')
            f.sample_rate, f.pts, f.time_base = RATE, s + offset * RATE, Fraction(1, RATE)
            for p in a.encode(f):
                out.mux(p)
        for p in a.encode(None):
            out.mux(p)
    return path
