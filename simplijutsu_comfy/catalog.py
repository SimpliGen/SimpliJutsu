"""The pack: which workflows exist and which model files each preset needs."""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

from .paths import Refused

PACK_PATH = 'packs/simplijutsu-pack.json'

# ComfyUI keeps "unet" and "clip" as legacy names for these folders.
_LEGACY = {'unet': 'diffusion_models', 'clip': 'text_encoders'}
_FIELDS = (('unet', 'diffusion_models'), ('clip', 'text_encoders'), ('vae', 'vae'), ('checkpoint', 'checkpoints'))


@dataclass(frozen=True)
class ModelFile:
    folder: str
    filename: str
    url: Optional[str]
    bytes: Optional[int]
    sha256: Optional[str]


BACKGROUND_REMOVAL = ModelFile(
    'background_removal',
    'birefnet.safetensors',
    'https://huggingface.co/Comfy-Org/BiRefNet/resolve/884af709e9b795d89dafbf97f29c8d6a2386f5c6/background_removal/birefnet.safetensors',
    444473596,
    '9ab37426bf4de0567af6b5d21b16151357149139362e6e8992021b8ce356a154',
)


def load_pack(repo: Path) -> dict:
    return json.loads((Path(repo) / PACK_PATH).read_text(encoding='utf8'))


def _videos(pack: dict) -> list:
    return [p['video'] for p in pack.get('presets', []) if p.get('video')]


def workflow_text(repo: Path, name: str) -> str:
    """The text of a workflow the pack names, by its pack path or its file name. Templates are not valid JSON."""
    if not isinstance(name, str) or not name:
        raise Refused('unknown workflow')
    for video in _videos(load_pack(repo)):
        ref = video.get('workflow')
        if ref and name in (ref, ref.rsplit('/', 1)[-1]):
            return (Path(repo) / ref).read_text(encoding='utf8')
    raise Refused('unknown workflow')


def _file(video: dict, folder: str, filename: str, url: Optional[str]) -> ModelFile:
    size = (video.get('sizes') or {}).get(url) if url else None
    digest = (video.get('checksums') or {}).get(url) if url else None
    return ModelFile(_LEGACY.get(folder, folder), filename, url or None, size, digest)


def files_of(video: dict) -> list:
    out = []
    for field, folder in _FIELDS:
        if video.get(field):
            out.append(_file(video, folder, video[field], video.get(field + 'Url')))
    for lora in video.get('loras') or []:
        out.append(_file(video, 'loras', lora['filename'], lora.get('url')))
    for extra in video.get('extraModels') or []:
        out.append(_file(video, extra['dir'], extra['filename'], extra.get('url')))
    return out


def preset_files(pack: dict, preset_id: str) -> Optional[list]:
    """The files of a preset, of the background removal model, or None for an unknown id."""
    if preset_id == 'background-removal':
        return [BACKGROUND_REMOVAL]
    for p in pack.get('presets', []):
        if p.get('id') == preset_id and p.get('video'):
            return files_of(p['video'])
    return None


def allowed_folders(pack: dict) -> set:
    folders = {BACKGROUND_REMOVAL.folder}
    for video in _videos(pack):
        folders.update(f.folder for f in files_of(video))
    return folders
