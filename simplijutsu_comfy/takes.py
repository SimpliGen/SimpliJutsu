"""A long run's held takes: the latent a scene saved, put where the next scene's loader reads it.

A long run is made as scenes, and each scene after the first is held from the take before: the
latent it saved (SimpliGenH3SaveTake, in output/simplijutsu/<take>/) is loaded by
SimpliGenH3LoadTake, which reads a plain file name in the input folder's root and nothing deeper.
So the saved take is copied there under a name that says whose it is, and deleting the take
deletes it too (clips.delete_take). What the file holds is answered as its header, read here and
understood by workflow-core (h3TakeFactsFromHeader), which also decides whether it fits.
"""
from __future__ import annotations

import json
import re
import shutil
import struct
from pathlib import Path

from .paths import ROOT_FOLDER, Refused, Roots

TAKE_ID = re.compile(r'take-[a-z0-9-]{6,64}')
_SAVED_NAME = re.compile(r'scene_\d{1,3}_\d{5}_\.safetensors')
_MAX_HEADER = 1024 * 1024


def held_name(take_id: str, filename: str) -> str:
    """The name a held take goes by in the input folder's root."""
    return f'{ROOT_FOLDER}_{take_id}_{filename}'


def held_files(take_id: str, roots: Roots) -> list[Path]:
    """The takes a run held, in the input folder's root."""
    if not TAKE_ID.fullmatch(take_id):
        raise Refused('bad take id')
    return [p for p in roots.input_dir.resolve().glob(held_name(take_id, 'scene_*.safetensors'))
            if p.is_file() and _SAVED_NAME.fullmatch(p.name[len(held_name(take_id, '')):])]


def _header(path: Path) -> dict:
    with path.open('rb') as f:
        head = f.read(8)
        if len(head) != 8:
            raise Refused('not a saved take')
        (size,) = struct.unpack('<Q', head)
        if not 0 < size <= _MAX_HEADER:
            raise Refused('not a saved take')
        raw = f.read(size)
    try:
        header = json.loads(raw.decode('utf-8'))
    except (UnicodeDecodeError, ValueError):
        raise Refused('not a saved take')
    if not isinstance(header, dict) or not isinstance(header.get('video'), dict) or not isinstance(header.get('audio'), dict):
        raise Refused('not a saved take')
    return header


def hold_take(take_id, saved, roots: Roots) -> dict:
    """Copy the take a scene of `take_id` saved (`saved` as ComfyUI's history reports it:
    {filename, subfolder}) into the input folder's root. Answers {file, header}."""
    if not isinstance(take_id, str) or not TAKE_ID.fullmatch(take_id):
        raise Refused('bad take id')
    if not isinstance(saved, dict):
        raise Refused('no saved take')
    filename, subfolder = saved.get('filename'), saved.get('subfolder')
    if not isinstance(filename, str) or not _SAVED_NAME.fullmatch(filename) or subfolder != f'{ROOT_FOLDER}/{take_id}':
        raise Refused('not this take\'s saved take')
    folder = roots.output_dir.resolve() / ROOT_FOLDER / take_id
    source = folder / filename
    if source.is_symlink() or not source.is_file() or source.resolve().parent != folder:
        raise Refused('no saved take there')
    header = _header(source)
    target = roots.input_dir.resolve() / held_name(take_id, filename)
    part = target.with_name(target.name + '.part')
    shutil.copyfile(source, part)
    part.replace(target)
    return {'file': target.name, 'header': header}
