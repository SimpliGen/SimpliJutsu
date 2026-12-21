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


_RESERVED = {'CON', 'PRN', 'AUX', 'NUL', 'CONIN$', 'CONOUT$'}
_RESERVED.update(f'COM{i}' for i in range(10))
_RESERVED.update(f'LPT{i}' for i in range(10))
_RESERVED.update(f'{p}{d}' for p in ('COM', 'LPT') for d in '\u00b9\u00b2\u00b3')
_BAD_CHARS = set('<>:"|?*')


def _check_segment(seg: str) -> None:
    # Windows opens "a.mp4." as "a.mp4", reads "a:b" as a stream and treats device names (NUL, CON, COM1...)
    # as devices even with an extension, so all of them are refused. Other names stay as the user wrote them.
    if seg in ('', '.', '..') or seg != seg.rstrip(' .'):
        raise Refused('bad path segment')
    if any(c in _BAD_CHARS or ord(c) < 0x20 for c in seg):
        raise Refused('bad character in path segment')
    stem = seg.split('.', 1)[0].rstrip(' .')
    if stem.upper() in _RESERVED:
        raise Refused('reserved device name')


# A name's limit is in bytes on ext4 and APFS (255 UTF-8 bytes) and in UTF-16 units on NTFS (255). A UTF-8 byte
# count is never below the UTF-16 unit count, so 200 bytes fits all three and leaves room for ' (n)' and '.part'.
MAX_NAME_BYTES = 200


def _utf8_len(text: str) -> int:
    return len(text.encode('utf-8'))


def _bad_char(c: str) -> bool:
    # A lone surrogate cannot be written to a file name at all (it has no UTF-8 form).
    return c in _BAD_CHARS or ord(c) < 0x20 or 0xD800 <= ord(c) <= 0xDFFF


def safe_file_name(name, fallback: str = 'upload') -> str:
    """A name a user gave a file, made into one segment `_check_segment` takes. A path in it is dropped (only the
    last part is kept), a character Windows refuses becomes '_', trailing dots and spaces go, a device name gets a
    leading '_' and a name past MAX_NAME_BYTES is shortened, whole characters at a time, keeping its extension.
    Spaces and unicode stay as the user wrote them."""
    if not isinstance(name, str):
        raise Refused('a file name must be text')
    name = name.replace('\\', '/').split('/')[-1]
    name = ''.join('_' if _bad_char(c) else c for c in name).rstrip(' .')
    if not name:
        return fallback
    if name.split('.', 1)[0].rstrip(' .').upper() in _RESERVED:
        name = f'_{name}'
    if _utf8_len(name) > MAX_NAME_BYTES:
        stem, dot, ext = name.rpartition('.')
        if dot and stem and len(ext) <= 16:
            ext = f'.{ext}'
        else:
            stem, ext = name, ''
        budget = MAX_NAME_BYTES - _utf8_len(ext)
        while _utf8_len(stem) > budget:
            stem = stem[:-1]
        name = (stem.rstrip(' .') + ext) or fallback
    _check_segment(name)
    return name


def _base(kind: str, roots: Roots) -> Path:
    # Only the root is resolved: a link at <root>/simplijutsu that leaves the root must not move the base with it.
    return (roots.input_dir if kind == 'input' else roots.output_dir).resolve() / ROOT_FOLDER


def resolve_handle(handle: str, roots: Roots, *, write: bool = False) -> Path:
    if not isinstance(handle, str) or not handle or '\x00' in handle or '\\' in handle:
        raise Refused('bad handle')
    parts = handle.split('/')
    if len(parts) < 3 or parts[0] not in ('input', 'output') or parts[1] != ROOT_FOLDER:
        raise Refused('handle must be input/simplijutsu/... or output/simplijutsu/...')
    for seg in parts[2:]:
        _check_segment(seg)
    base = _base(parts[0], roots)
    target = base.joinpath(*parts[2:]).resolve()
    if base != target and base not in target.parents:
        raise Refused('handle leaves its root')
    if write:
        target.parent.mkdir(parents=True, exist_ok=True)
    return target


def handle_of(path: Path, roots: Roots) -> str:
    resolved = Path(path).resolve()
    for kind in ('input', 'output'):
        base = _base(kind, roots)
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
    # ComfyUI lists some folders under a legacy name first (diffusion_models starts with models/unet), so the path
    # named like the folder key wins; else the first one, ComfyUI's default.
    chosen = next((d for d in dirs if Path(d).name == folder), dirs[0])
    # Only the folder is resolved. The filename is joined as given, and the result must still sit in that folder
    # once any link at the name is followed, so a symlink or junction named like a model cannot send a write out.
    folder_path = Path(chosen).resolve()
    target = folder_path / filename
    if target.resolve().parent != folder_path:
        raise Refused('model file leaves its folder')
    return target
