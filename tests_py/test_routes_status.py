import pytest
from aiohttp import web

from simplijutsu_comfy.catalog import BACKGROUND_REMOVAL, files_of, load_pack
from simplijutsu_comfy.routes import Deps, add_routes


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
