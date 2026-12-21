"""Where the Python side may read and write, and nothing else.

A file the ComfyUI host holds is named by a handle ("input/simplijutsu/..." or "output/simplijutsu/...").
Anything that is not exactly that shape is refused before the disk is touched.
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Callable

ROOT_FOLDER = 'simplijutsu'


class Refused(ValueError):
    """A handle, name or folder outside what this node is allowed to touch."""


@dataclass(frozen=True)
class Roots:
    input_dir: Path
    output_dir: Path
    model_dirs: Callable[[str], list]

    def __post_init__(self):
        object.__setattr__(self, 'input_dir', Path(self.input_dir))
        object.__setattr__(self, 'output_dir', Path(self.output_dir))


def _check_segment(seg: str) -> None:
    # Windows opens "a.mp4." as "a.mp4" and "a:b" as a stream, so both are refused with the dot segments.
    if seg in ('', '.', '..') or ':' in seg or seg != seg.rstrip(' .'):
        raise Refused('bad path segment')


def _base(kind: str, roots: Roots) -> Path:
    return (roots.input_dir if kind == 'input' else roots.output_dir) / ROOT_FOLDER


def resolve_handle(handle: str, roots: Roots, *, write: bool = False) -> Path:
    if not isinstance(handle, str) or not handle or '\x00' in handle or '\\' in handle:
        raise Refused('bad handle')
    parts = handle.split('/')
    if len(parts) < 3 or parts[0] not in ('input', 'output') or parts[1] != ROOT_FOLDER:
        raise Refused('handle must be input/simplijutsu/... or output/simplijutsu/...')
    for seg in parts[2:]:
        _check_segment(seg)
    base = _base(parts[0], roots).resolve()
    target = base.joinpath(*parts[2:]).resolve()
    if base != target and base not in target.parents:
        raise Refused('handle leaves its root')
    if write:
        target.parent.mkdir(parents=True, exist_ok=True)
    return target


def handle_of(path: Path, roots: Roots) -> str:
    resolved = Path(path).resolve()
    for kind in ('input', 'output'):
        base = _base(kind, roots).resolve()
        if base in resolved.parents:
            return '/'.join([kind, ROOT_FOLDER, *resolved.relative_to(base).parts])
    raise Refused('path is not under a SimpliJutsu folder')


def model_target(folder: str, filename: str, roots: Roots, allowed_folders: set) -> Path:
    if folder not in allowed_folders:
        raise Refused('model folder is not one the pack names')
    if (not isinstance(filename, str) or filename in ('', '.', '..') or '\x00' in filename
            or '/' in filename or '\\' in filename):
        raise Refused('model filename must be a plain name')
    _check_segment(filename)
    dirs = roots.model_dirs(folder)
    if not dirs:
        raise Refused('ComfyUI has no such model folder')
    return (Path(dirs[0]) / filename).resolve()
