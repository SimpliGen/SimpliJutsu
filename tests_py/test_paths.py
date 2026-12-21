import pytest

from simplijutsu_comfy.paths import Refused, handle_of, model_target, resolve_handle


@pytest.mark.parametrize('bad', ['', '/etc/passwd', 'C:/x', 'input\\simplijutsu\\a.mp4', 'input/simplijutsu/../a.mp4',
    'input/other/a.mp4', 'output/a.mp4', 'models/vae/x', 'input/simplijutsu/./a', 'input/simplijutsu/a\x00.mp4',
    'input/simplijutsu', 'input/simplijutsu/', 'input/simplijutsu//a.mp4', 'input/simplijutsu/a:b.mp4',
    'input/simplijutsu/a.mp4.'])
def test_resolve_refuses(bad, roots):
    with pytest.raises(Refused):
        resolve_handle(bad, roots)


def test_resolve_refuses_a_non_string(roots):
    with pytest.raises(Refused):
        resolve_handle(None, roots)


def test_resolve_keeps_a_nested_handle(roots):
    p = resolve_handle('output/simplijutsu/take-1/scene_0_00001_.mp4', roots)
    assert p == (roots.output_dir / 'simplijutsu' / 'take-1' / 'scene_0_00001_.mp4').resolve()


def test_resolve_write_makes_the_folder(roots):
    p = resolve_handle('input/simplijutsu/clips/a.mp4', roots, write=True)
    assert p.parent.is_dir()


def test_resolve_refuses_a_link_that_leaves_the_root(roots, tmp_path):
    outside = tmp_path / 'elsewhere'
    outside.mkdir()
    link = roots.input_dir / 'simplijutsu'
    try:
        link.symlink_to(outside, target_is_directory=True)
    except (OSError, NotImplementedError):
        pytest.skip('symlinks not available')
    with pytest.raises(Refused):
        resolve_handle('input/simplijutsu/a.mp4', roots)


def test_handle_of_round_trips(roots):
    handle = 'output/simplijutsu/take-1/a.mp4'
    assert handle_of(resolve_handle(handle, roots), roots) == handle


def test_handle_of_refuses_a_path_outside(roots, tmp_path):
    with pytest.raises(Refused):
        handle_of(tmp_path / 'x.mp4', roots)


def test_model_target_refuses_an_unnamed_folder(roots):
    with pytest.raises(Refused):
        model_target('custom_nodes', 'x.py', roots, {'vae'})


@pytest.mark.parametrize('name', ['', '../x.safetensors', 'a/b.safetensors', 'a\\b.safetensors', '.', '..', 'x\x00'])
def test_model_target_refuses_a_bad_name(name, roots):
    with pytest.raises(Refused):
        model_target('vae', name, roots, {'vae'})


def test_model_target_lands_in_the_first_model_dir(roots, model_root):
    p = model_target('vae', 'x.safetensors', roots, {'vae'})
    assert p == (model_root / 'vae' / 'x.safetensors').resolve()
