import errno
import importlib.util
import logging
import sys

import pytest
from aiohttp import web

from simplijutsu_comfy import clips
from simplijutsu_comfy.catalog import BACKGROUND_REMOVAL, files_of, load_pack
from simplijutsu_comfy.routes import GUARD_HEADER, Deps, add_routes


@pytest.fixture
def web_dir(tmp_path):
    d = tmp_path / 'web'
    d.mkdir()
    return d


@pytest.fixture
async def client(aiohttp_client, repo, roots, web_dir):
    table = web.RouteTableDef()
    add_routes(table, Deps(repo=repo, roots=roots, web_dir=web_dir))
    app = web.Application()
    app.add_routes(table)
    return await aiohttp_client(app)


def people_files(repo):
    pack = load_pack(repo)
    return files_of(next(p for p in pack['presets'] if p['id'] == 'simplijutsu-people')['video'])


async def test_models_empty_dir_is_not_ready(client, repo):
    res = await client.get('/simplijutsu/api/models/simplijutsu-people')
    assert res.status == 200
    body = await res.json()
    assert body['ready'] is False
    assert len(body['files']) == len(people_files(repo))
    assert all(f['present'] is False for f in body['files'])
    assert set(body['files'][0]) == {'folder', 'filename', 'url', 'bytes', 'present'}


async def test_models_all_present_is_ready(client, repo, model_root):
    for f in people_files(repo):
        target = model_root / f.folder / f.filename
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b'x')
    body = await (await client.get('/simplijutsu/api/models/simplijutsu-people')).json()
    assert body['ready'] is True
    assert all(f['present'] for f in body['files'])


async def test_models_one_missing_is_not_ready(client, repo, model_root):
    files = people_files(repo)
    for f in files[1:]:
        target = model_root / f.folder / f.filename
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b'x')
    body = await (await client.get('/simplijutsu/api/models/simplijutsu-people')).json()
    assert body['ready'] is False
    assert [f['present'] for f in body['files']].count(False) == 1


async def test_models_for_background_removal(client):
    body = await (await client.get('/simplijutsu/api/models/background-removal')).json()
    assert body['files'] == [{'folder': 'background_removal', 'filename': BACKGROUND_REMOVAL.filename,
                              'url': BACKGROUND_REMOVAL.url, 'bytes': BACKGROUND_REMOVAL.bytes, 'present': False}]


async def test_models_unknown_preset_is_404(client):
    assert (await client.get('/simplijutsu/api/models/nope')).status == 404


async def test_pack_route_serves_the_pack(client):
    body = await (await client.get('/simplijutsu/api/pack')).json()
    assert body['id'] and body['presets']


async def test_workflow_route_serves_text_and_refuses_others(client):
    res = await client.get('/simplijutsu/api/workflow/video_simplijutsu_people.json')
    assert res.status == 200 and res.content_type == 'text/plain'
    assert (await client.get('/simplijutsu/api/workflow/..%2Fpackage.json')).status in (400, 404)
    assert (await client.get('/simplijutsu/api/workflow/nope.json')).status == 400


async def test_page_is_404_until_it_exists_then_served(client, web_dir):
    assert (await client.get('/simplijutsu')).status == 404
    (web_dir / 'index.html').write_text('<h1>hi</h1>', encoding='utf8')
    res = await client.get('/simplijutsu')
    assert res.status == 200 and '<h1>hi</h1>' in await res.text()


async def test_assets_are_served_from_web_only(client, web_dir):
    (web_dir / 'app.js').write_text('1', encoding='utf8')
    assert (await client.get('/simplijutsu/app.js')).status == 200
    assert (await client.get('/simplijutsu/missing.js')).status == 404
    assert (await client.get('/simplijutsu/..%2Fpackage.json')).status in (400, 404)


async def test_page_with_a_trailing_slash_redirects_to_the_page(client, web_dir):
    (web_dir / 'index.html').write_text('<h1>hi</h1>', encoding='utf8')
    res = await client.get('/simplijutsu/', allow_redirects=False)
    assert res.status == 302
    assert res.headers['Location'] == '/simplijutsu'


@pytest.mark.parametrize('error,status,code', [
    (OSError(errno.ENOSPC, 'No space left on device'), 500, 'write_failed'),
    (PermissionError(errno.EACCES, 'Permission denied'), 500, 'write_failed'),
    (OSError(errno.ENAMETOOLONG, 'File name too long'), 400, 'refused'),
])
async def test_a_disk_error_in_media_work_answers_json(client, roots, monkeypatch, error, status, code):
    src = roots.input_dir / 'simplijutsu' / 'a.mp4'
    src.parent.mkdir(parents=True)
    src.write_bytes(b'x')

    def fail(*_args):
        raise error
    monkeypatch.setattr(clips, 'trim', fail)
    res = await client.post('/simplijutsu/api/clip/trim', json={'handle': 'input/simplijutsu/a.mp4', 'start': 0, 'seconds': 1},
                            headers={GUARD_HEADER: '1'})
    assert res.status == status
    assert (await res.json())['code'] == code


def test_a_registration_failure_is_logged_with_its_traceback(repo, caplog):
    # Outside ComfyUI the bindings cannot import folder_paths, so registering fails; ComfyUI must still start, and
    # the log must carry the traceback (an import error deep in a module says nothing without it).
    spec = importlib.util.spec_from_file_location('simplijutsu_root_under_test', repo / '__init__.py',
                                                  submodule_search_locations=[str(repo)])
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    try:
        with caplog.at_level(logging.WARNING):
            spec.loader.exec_module(module)
    finally:
        for name in [n for n in sys.modules if n.startswith(spec.name)]:
            del sys.modules[name]
    assert module.NODE_CLASS_MAPPINGS == {}
    records = [r for r in caplog.records if 'SimpliJutsu could not register its routes' in r.getMessage()]
    assert len(records) == 1
    assert records[0].levelno == logging.ERROR and records[0].exc_info is not None


async def test_a_take_delete_the_disk_refuses_answers_json(client, monkeypatch):
    # On Windows a file still open elsewhere cannot be deleted.
    def fail(*_args):
        raise PermissionError(errno.EACCES, 'The process cannot access the file')
    monkeypatch.setattr(clips, 'delete_take', fail)
    res = await client.post('/simplijutsu/api/take/delete', json={'takeId': 'take-abc123'}, headers={GUARD_HEADER: '1'})
    assert res.status == 500
    assert (await res.json())['code'] == 'write_failed'
