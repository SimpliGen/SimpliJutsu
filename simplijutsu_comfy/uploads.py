"""A file the page sends, streamed to input/simplijutsu/uploads under the user's own name.

ComfyUI's own /upload/image reads the whole body at once and refuses one past --max-upload-size (100 MB by default),
which most phone clips are. This module reads the body as it arrives instead, so only its own cap applies.
"""
from __future__ import annotations

import asyncio
import itertools
import os
from pathlib import Path

from .paths import Refused

UPLOADS_HANDLE_DIR = 'input/simplijutsu/uploads'
MAX_UPLOAD_BYTES = 8 * 1024 ** 3
CHUNK_BYTES = 1 << 20
PART = '.part'
_MAX_TRIES = 10000


class TooLarge(Exception):
    """The body passed the cap; nothing of it is kept."""


class Empty(Exception):
    """The body had no bytes; nothing is kept."""


def _reserve(dest_dir: Path, name: str):
    """The first free name, `a.mp4`, then `a (1).mp4` and on. It is held by creating its `.part` exclusively, so two
    uploads of one name at once never share a file; a `.part` left by a cut off upload keeps its name taken."""
    dest_dir.mkdir(parents=True, exist_ok=True)
    stem, ext = os.path.splitext(name)
    for n in itertools.islice(itertools.count(), _MAX_TRIES):
        candidate = name if n == 0 else f'{stem} ({n}){ext}'
        final, part = dest_dir / candidate, dest_dir / f'{candidate}{PART}'
        if final.exists():
            continue
        try:
            handle = open(part, 'xb')
        except FileExistsError:
            continue
        return final, part, handle
    raise Refused('no free name for the upload')


async def receive(chunks, dest_dir: Path, name: str, cap: int) -> Path:
    """Write the chunks to `<name>.part`, then rename it into place. Past `cap` bytes, an empty body or a dropped
    connection: the part file is removed and nothing appears under the name."""
    final, part, handle = await asyncio.to_thread(_reserve, Path(dest_dir), name)
    size = 0
    try:
        with handle:
            async for chunk in chunks:
                size += len(chunk)
                if size > cap:
                    raise TooLarge()
                await asyncio.to_thread(handle.write, chunk)
        if size == 0:
            raise Empty()
        await asyncio.to_thread(os.replace, part, final)
    except BaseException:
        part.unlink(missing_ok=True)
        raise
    return final
