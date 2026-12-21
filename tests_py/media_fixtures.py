"""Small test clips made with PyAV. Each frame is a flat grey whose level is its index, so a cut is checked by
reading one frame back."""
from fractions import Fraction
from pathlib import Path

import av
import numpy as np

SECONDS, FPS, WIDTH, HEIGHT, RATE = 3, 30, 320, 180, 44100


def level(index: int) -> int:
    return 20 + 2 * index


def make_clip(path, audio: bool = True) -> Path:
    path = Path(path)
    with av.open(str(path), 'w', format='mp4') as out:
        v = out.add_stream('libx264', rate=FPS)
        v.width, v.height, v.pix_fmt = WIDTH, HEIGHT, 'yuv420p'
        v.options = {'crf': '8', 'g': '15'}
        a = None
        if audio:
            a = out.add_stream('aac', rate=RATE)
            a.layout = 'stereo'
        for i in range(SECONDS * FPS):
            img = np.full((HEIGHT, WIDTH, 3), level(i), dtype=np.uint8)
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
