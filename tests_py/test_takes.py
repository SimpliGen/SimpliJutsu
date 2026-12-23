import json
import struct

import pytest

from simplijutsu_comfy import clips, takes
from simplijutsu_comfy.paths import Refused

HEADER = {'video': {'dtype': 'F16', 'shape': [1, 24, 27, 54, 30], 'data_offsets': [0, 8]},
          'audio': {'dtype': 'F16', 'shape': [1, 32, 2, 207], 'data_offsets': [8, 16]},
          '__metadata__': {'format': 'simpligen_h3_take_v1'}}


def _take_file(path, header=HEADER):
    raw = json.dumps(header).encode('utf-8')
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(struct.pack('<Q', len(raw)) + raw + b'\0' * 16)
    return path


def test_hold_take_puts_the_saved_take_where_the_loader_reads_it(roots):
    saved = _take_file(roots.output_dir / 'simplijutsu' / 'take-abc123' / 'scene_0_00001_.safetensors')
    held = takes.hold_take('take-abc123', {'filename': 'scene_0_00001_.safetensors', 'subfolder': 'simplijutsu/take-abc123'}, roots)
    assert held['file'] == 'simplijutsu_take-abc123_scene_0_00001_.safetensors'
    # The loader takes a plain name in the input folder's root, nothing deeper.
    assert (roots.input_dir / held['file']).read_bytes() == saved.read_bytes()
    assert held['header']['video']['shape'] == [1, 24, 27, 54, 30]
    assert held['header']['audio']['shape'] == [1, 32, 2, 207]


@pytest.mark.parametrize('saved', [
    {'filename': 'scene_0_00001_.safetensors', 'subfolder': 'simplijutsu/take-other1'},
    {'filename': 'scene_0_00001_.safetensors', 'subfolder': 'simplijutsu/take-abc123/..'},
    {'filename': '../scene_0_00001_.safetensors', 'subfolder': 'simplijutsu/take-abc123'},
    {'filename': 'scene_0.mp4', 'subfolder': 'simplijutsu/take-abc123'},
    {'filename': 'scene_0_00001_.safetensors'},
    None,
])
def test_hold_take_refuses_anything_but_its_own_saved_take(roots, saved):
    _take_file(roots.output_dir / 'simplijutsu' / 'take-abc123' / 'scene_0_00001_.safetensors')
    _take_file(roots.output_dir / 'simplijutsu' / 'take-other1' / 'scene_0_00001_.safetensors')
    with pytest.raises(Refused):
        takes.hold_take('take-abc123', saved, roots)
    assert list(roots.input_dir.glob('*.safetensors')) == []


def test_hold_take_refuses_a_file_that_is_not_a_take(roots):
    bad = roots.output_dir / 'simplijutsu' / 'take-abc123' / 'scene_0_00001_.safetensors'
    bad.parent.mkdir(parents=True)
    bad.write_bytes(b'\xff' * 64)
    with pytest.raises(Refused):
        takes.hold_take('take-abc123', {'filename': bad.name, 'subfolder': 'simplijutsu/take-abc123'}, roots)
    assert list(roots.input_dir.glob('*.safetensors')) == []


def test_hold_take_refuses_a_bad_take_id(roots):
    with pytest.raises(Refused):
        takes.hold_take('../x', {'filename': 'scene_0_00001_.safetensors', 'subfolder': 'simplijutsu/../x'}, roots)


def test_delete_take_also_removes_the_takes_it_held(roots):
    for take in ('take-abc123', 'take-other1'):
        _take_file(roots.output_dir / 'simplijutsu' / take / 'scene_0_00001_.safetensors')
        takes.hold_take(take, {'filename': 'scene_0_00001_.safetensors', 'subfolder': f'simplijutsu/{take}'}, roots)
    assert clips.delete_take('take-abc123', roots) == 2
    assert not (roots.input_dir / 'simplijutsu_take-abc123_scene_0_00001_.safetensors').exists()
    assert (roots.input_dir / 'simplijutsu_take-other1_scene_0_00001_.safetensors').exists()
