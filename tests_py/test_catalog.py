import re

import pytest

from simplijutsu_comfy.catalog import BACKGROUND_REMOVAL, allowed_folders, files_of, load_pack, workflow_text
from simplijutsu_comfy.paths import Refused


def preset(pack, preset_id):
    return next(p for p in pack['presets'] if p['id'] == preset_id)


def test_people_lists_its_weights_with_sizes_and_hashes(repo):
    pack = load_pack(repo)
    files = files_of(preset(pack, 'simplijutsu-people')['video'])
    names = {(f.folder, f.filename) for f in files}
    assert ('diffusion_models', 'minimax_h3_ref2va_pruned_int8_convrot.safetensors') in names
    assert ('text_encoders', 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors') in names
    assert ('vae', 'minimax_h3_video_vae_fp16.safetensors') in names
    assert ('vae', 'minimax_h3_audio_vae_fp32.safetensors') in names
    assert any(f.folder == 'loras' and 'turbo' in f.filename for f in files)
    for f in files:
        assert f.url and f.bytes and f.sha256, f


def test_a_field_with_no_url_is_still_listed():
    files = files_of({'unet': 'a.safetensors'})
    assert len(files) == 1 and files[0].url is None and files[0].folder == 'diffusion_models'


def test_legacy_folder_names_are_normalised():
    files = files_of({'extraModels': [{'dir': 'clip', 'filename': 'c.safetensors', 'url': 'u'},
                                      {'dir': 'unet', 'filename': 'd.safetensors', 'url': 'v'}]})
    assert [f.folder for f in files] == ['text_encoders', 'diffusion_models']


def test_background_removal_is_the_pinned_file():
    assert BACKGROUND_REMOVAL.folder == 'background_removal'
    assert BACKGROUND_REMOVAL.filename == 'birefnet.safetensors'
    assert BACKGROUND_REMOVAL.bytes == 444473596
    assert BACKGROUND_REMOVAL.sha256 == '9ab37426bf4de0567af6b5d21b16151357149139362e6e8992021b8ce356a154'
    assert '884af709e9b795d89dafbf97f29c8d6a2386f5c6' in BACKGROUND_REMOVAL.url


def test_allowed_folders_cover_the_pack_and_background_removal(repo):
    folders = allowed_folders(load_pack(repo))
    assert {'diffusion_models', 'text_encoders', 'vae', 'loras', 'background_removal'} <= folders
    assert 'custom_nodes' not in folders


def test_every_model_a_workflow_names_is_declared_by_its_preset(repo):
    pack = load_pack(repo)
    for p in pack['presets']:
        video = p['video']
        text = workflow_text(repo, video['workflow'])
        declared = {f.filename for f in files_of(video)}
        named = set(re.findall(r'[A-Za-z0-9_.\-]+\.safetensors', text))
        assert named - declared == set(), f"{p['id']} names undeclared files {sorted(named - declared)}"


def test_workflow_text_accepts_the_base_name(repo):
    assert workflow_text(repo, 'video_simplijutsu_people.json')


@pytest.mark.parametrize('bad', ['../package.json', 'package.json', 'workflows/../package.json', '', 'nope.json'])
def test_workflow_text_refuses_anything_the_pack_does_not_name(repo, bad):
    with pytest.raises(Refused):
        workflow_text(repo, bad)
