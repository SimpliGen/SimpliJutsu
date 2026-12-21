import sys

import pytest

from simplijutsu_comfy.paths import Refused, handle_of, model_target, resolve_handle


@pytest.mark.parametrize('bad', ['', '/etc/passwd', 'C:/x', 'input\\simplijutsu\\a.mp4', 'input/simplijutsu/../a.mp4',
    'input/other/a.mp4', 'output/a.mp4', 'models/vae/x', 'input/simplijutsu/./a', 'input/simplijutsu/a\x00.mp4',
    'input/simplijutsu', 'input/simplijutsu/', 'input/simplijutsu//a.mp4', 'input/simplijutsu/a:b.mp4',
    'input/simplijutsu/a.mp4.', 'output/simplijutsu/NUL', 'output/simplijutsu/con.mp4',
    'input/simplijutsu/COM1', 'input/simplijutsu/a|b.mp4', 'input/simplijutsu/a?.mp4', 'input/simplijutsu/lpt\u00b2.txt',
    'input/simplijutsu/nul .x', 'input/simplijutsu/a\x01.mp4', 'input/simplijutsu/CONIN$'])
def test_resolve_refuses(bad, roots):
    with pytest.raises(Refused):
        resolve_handle(bad, roots)


def test_resolve_accepts_a_users_own_file_name(roots):
    p = resolve_handle('input/simplijutsu/uploads/my clip (1) \u00e9.mp4', roots)
    assert p.name == 'my clip (1) \u00e9.mp4'


def test_resolve_refuses_a_non_string(roots):
    with pytest.raises(Refused):
        resolve_handle(None, roots)


def test_resolve_keeps_a_nested_handle(roots):
    p = resolve_handle('output/simplijutsu/take-1/scene_0_00001_.mp4', roots)
    assert p == (roots.output_dir / 'simplijutsu' / 'take-1' / 'scene_0_00001_.mp4').resolve()


def test_resolve_write_makes_the_folder(roots):
    p = resolve_handle('input/simplijutsu/clips/a.mp4', roots, write=True)
    assert p.parent.is_dir()


def _link_dir(link, target):
    """A directory link that needs no privilege: a junction on Windows, a symlink elsewhere."""
    if sys.platform == 'win32':
        import _winapi
        _winapi.CreateJunction(str(target), str(link))
    else:
        link.symlink_to(target, target_is_directory=True)


def test_resolve_refuses_a_link_that_leaves_the_root(roots, tmp_path):
    outside = tmp_path / 'elsewhere'
    outside.mkdir()
    _link_dir(roots.input_dir / 'simplijutsu', outside)
    with pytest.raises(Refused):
        resolve_handle('input/simplijutsu/a.mp4', roots)
    with pytest.raises(Refused):
        handle_of(outside / 'a.mp4', roots)


def test_handle_of_round_trips(roots):
    handle = 'output/simplijutsu/take-1/a.mp4'
    assert handle_of(resolve_handle(handle, roots), roots) == handle


def test_handle_of_refuses_a_path_outside(roots, tmp_path):
    with pytest.raises(Refused):
        handle_of(tmp_path / 'x.mp4', roots)


def test_model_target_refuses_an_unnamed_folder(roots):
    with pytest.raises(Refused):
        model_target('custom_nodes', 'x.py', roots, {'vae'})


@pytest.mark.parametrize('name', ['', '../x.safetensors', 'a/b.safetensors', 'a\\b.safetensors', '.', '..', 'x\x00', 'NUL', 'con.safetensors', 'a|b'])
def test_model_target_refuses_a_bad_name(name, roots):
    with pytest.raises(Refused):
        model_target('vae', name, roots, {'vae'})


def test_model_target_lands_in_the_first_model_dir(roots, model_root):
    p = model_target('vae', 'x.safetensors', roots, {'vae'})
    assert p == (model_root / 'vae' / 'x.safetensors').resolve()


def test_model_target_prefers_the_folder_named_like_its_key(tmp_path):
    # ComfyUI lists models/unet first for diffusion_models (its legacy name); a new file goes to models/diffusion_models.
    from simplijutsu_comfy.paths import Roots
    models = tmp_path / 'models'
    dirs = {
        'diffusion_models': [str(models / 'unet'), str(models / 'diffusion_models')],
        'text_encoders': [str(models / 'text_encoders'), str(models / 'clip')],
        'odd': [str(models / 'first'), str(models / 'second')],
    }
    roots = Roots(input_dir=tmp_path / 'in', output_dir=tmp_path / 'out', model_dirs=lambda f: dirs[f])
    allowed = set(dirs)
    assert model_target('diffusion_models', 'x.safetensors', roots, allowed) == (models / 'diffusion_models' / 'x.safetensors').resolve()
    assert model_target('text_encoders', 'x.safetensors', roots, allowed) == (models / 'text_encoders' / 'x.safetensors').resolve()
    assert model_target('odd', 'x.safetensors', roots, allowed) == (models / 'first' / 'x.safetensors').resolve()


def _link_dir(link, target):
    import os
    import sys
    if sys.platform == 'win32':
        import _winapi
        _winapi.CreateJunction(str(target), str(link))
    else:
        os.symlink(target, link)


def test_model_target_refuses_a_link_that_leaves_the_folder(roots, model_root, tmp_path):
    outside = tmp_path / 'elsewhere'
    outside.mkdir()
    (model_root / 'vae').mkdir(parents=True)
    _link_dir(model_root / 'vae' / 'x.safetensors', outside)
    with pytest.raises(Refused):
        model_target('vae', 'x.safetensors', roots, {'vae'})


def test_model_target_refuses_a_dangling_link(roots, model_root, tmp_path):
    import os
    import sys
    if sys.platform == 'win32':
        pytest.skip('a dangling file symlink needs privileges on Windows; the junction test covers the rule')
    (model_root / 'vae').mkdir(parents=True)
    os.symlink(tmp_path / 'nowhere' / 'y.safetensors', model_root / 'vae' / 'y.safetensors')
    with pytest.raises(Refused):
        model_target('vae', 'y.safetensors', roots, {'vae'})
