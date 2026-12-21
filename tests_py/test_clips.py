import os

import av
import pytest
from aiohttp import web

from simplijutsu_comfy import clips
from simplijutsu_comfy.paths import Refused
from simplijutsu_comfy.routes import GUARD_HEADER, Deps, add_routes

from media_fixtures import FPS, frame_means, level, make_clip


@pytest.fixture(scope='module')
def sample(tmp_path_factory):
    return make_clip(tmp_path_factory.mktemp('clips') / 'sample.mp4')


@pytest.fixture(scope='module')
def silent(tmp_path_factory):
    return make_clip(tmp_path_factory.mktemp('clips') / 'silent.mp4', audio=False)


def approx_level(value, index):
    # Luma of a grey frame after h264 and the rgb to gray step: close, not exact.
    return abs(value - level(index)) < 6


def test_probe_with_sound(sample):
    p = clips.probe(sample)
    assert abs(p['seconds'] - 3) < 0.05
    assert p['fps'] == 30
    assert p['frameCount'] == 90
    assert p['hasAudio'] is True
    assert (p['width'], p['height']) == (320, 180)


def test_probe_without_sound(silent):
    assert clips.probe(silent)['hasAudio'] is False


def test_trim_cuts_frame_accurately(sample, tmp_path):
    out = clips.trim(sample, 1, 1, tmp_path / 'cache')
    means = frame_means(out)
    assert len(means) == 30
    assert approx_level(means[0], 30)
    assert approx_level(means[-1], 59)
    p = clips.probe(out)
    assert p['hasAudio'] is True
    assert abs(p['seconds'] - 1) < 0.1
    with av.open(str(out)) as c:
        assert c.streams.video[0].codec_context.name == 'h264'
        assert c.streams.video[0].codec_context.pix_fmt == 'yuv420p'
        assert c.streams.audio[0].codec_context.name == 'aac'


def test_trim_from_zero_and_silent(silent, tmp_path):
    out = clips.trim(silent, 0, 1, tmp_path)
    assert len(frame_means(out)) == 30
    assert clips.probe(out)['hasAudio'] is False


def test_trim_sound_is_cut_to_the_window(sample, tmp_path):
    out = clips.trim(sample, 1, 1, tmp_path)
    with av.open(str(out)) as c:
        n = sum(f.samples for f in c.decode(c.streams.audio[0]))
    assert abs(n / 44100 - 1) < 0.1


def test_trim_cache_answers_same_file_without_writing(sample, tmp_path):
    first = clips.trim(sample, 1, 1, tmp_path)
    stamp = first.stat().st_mtime_ns
    second = clips.trim(sample, 1, 1, tmp_path)
    assert second == first
    assert second.stat().st_mtime_ns == stamp
    assert not [p for p in tmp_path.iterdir() if '.part' in p.name]
    assert clips.trim(sample, 1, 0.5, tmp_path) != first


def test_trim_cache_follows_the_source(sample, tmp_path):
    src = tmp_path / 'src.mp4'
    src.write_bytes(sample.read_bytes())
    a = clips.trim(src, 0, 1, tmp_path / 'c')
    os.utime(src, ns=(1, 1))
    assert clips.trim(src, 0, 1, tmp_path / 'c') != a


@pytest.mark.parametrize('start,seconds', [(-1, 1), (0, 0), (float('nan'), 1)])
def test_trim_refuses_bad_window(sample, tmp_path, start, seconds):
    with pytest.raises(ValueError):
        clips.trim(sample, start, seconds, tmp_path)


def test_strip_size_and_cache(sample, tmp_path):
    s = clips.strip(sample, 5, 36, tmp_path)
    assert (s['count'], s['tileWidth'], s['tileHeight']) == (5, 64, 36)
    with av.open(str(s['path'])) as c:
        v = c.streams.video[0]
        assert (v.codec_context.width, v.codec_context.height) == (320, 36)
        img = next(c.decode(v)).to_ndarray(format='gray')
    # Tiles come left to right through the clip, so the grey rises.
    assert img[:, 0:64].mean() < img[:, 256:320].mean()
    stamp = s['path'].stat().st_mtime_ns
    again = clips.strip(sample, 5, 36, tmp_path)
    assert again == s and again['path'].stat().st_mtime_ns == stamp


def test_copy_to_input(sample, tmp_path):
    out = clips.copy_to_input(sample, tmp_path / 'in' / 'cutouts')
    assert out.read_bytes() == sample.read_bytes()
    assert not [p for p in out.parent.iterdir() if '.part' in p.name]


def test_delete_take_only_that_folder(roots):
    base = roots.output_dir / 'simplijutsu'
    for name in ('take-abc123', 'take-other1'):
        (base / name).mkdir(parents=True)
        (base / name / 'scene_0.mp4').write_bytes(b'x')
    assert clips.delete_take('take-abc123', roots) == 1
    assert not (base / 'take-abc123').exists()
    assert (base / 'take-other1' / 'scene_0.mp4').exists()
    assert clips.delete_take('take-abc123', roots) == 0


@pytest.mark.parametrize('bad', ['../x', 'take-ab', 'take-ABC123', 'abc123', 'take-abc123/..', '', None])
def test_delete_take_refuses_bad_ids(roots, bad):
    with pytest.raises(Refused):
        clips.delete_take(bad, roots)


HDR = {GUARD_HEADER: '1'}


@pytest.fixture
async def client(aiohttp_client, repo, roots, tmp_path):
    table = web.RouteTableDef()
    add_routes(table, Deps(repo=repo, roots=roots, web_dir=tmp_path))
    app = web.Application()
    app.add_routes(table)
    return await aiohttp_client(app)


@pytest.fixture
def placed(roots, sample):
    dest = roots.input_dir / 'simplijutsu' / 'a.mp4'
    dest.parent.mkdir(parents=True)
    dest.write_bytes(sample.read_bytes())
    return 'input/simplijutsu/a.mp4'


async def test_route_probe(client, placed):
    res = await client.post('/simplijutsu/api/clip/probe', json={'handle': placed}, headers=HDR)
    assert res.status == 200
    body = await res.json()
    assert body['frameCount'] == 90 and body['cuts'] == []


async def test_route_probe_outside_roots_is_400(client):
    for h in ('input/other/a.mp4', 'output/a.mp4', 'input/simplijutsu/../a.mp4', 'C:/x.mp4'):
        res = await client.post('/simplijutsu/api/clip/probe', json={'handle': h}, headers=HDR)
        assert res.status == 400, h


async def test_route_without_header_is_403(client, placed):
    res = await client.post('/simplijutsu/api/clip/probe', json={'handle': placed})
    assert res.status == 403


async def test_route_missing_file_is_404_and_bad_body_400(client):
    res = await client.post('/simplijutsu/api/clip/probe', json={'handle': 'input/simplijutsu/none.mp4'}, headers=HDR)
    assert res.status == 404
    res = await client.post('/simplijutsu/api/clip/trim', json={'handle': 'input/simplijutsu/none.mp4', 'start': 'x', 'seconds': 1}, headers=HDR)
    assert res.status == 400


async def test_route_trim_and_strip_write_handles_under_cache(client, placed, roots):
    res = await client.post('/simplijutsu/api/clip/trim', json={'handle': placed, 'start': 1, 'seconds': 1}, headers=HDR)
    assert res.status == 200
    h = (await res.json())['handle']
    assert h.startswith('input/simplijutsu/cache/')
    assert (roots.input_dir / h.removeprefix('input/')).is_file()
    res = await client.post('/simplijutsu/api/clip/strip', json={'handle': placed, 'count': 5, 'height': 36}, headers=HDR)
    body = await res.json()
    assert res.status == 200 and body['tileWidth'] == 64 and body['handle'].startswith('input/simplijutsu/cache/')


async def test_route_to_input(client, roots, sample):
    out = roots.output_dir / 'simplijutsu' / 'take-abc123' / 'cut.png'
    out.parent.mkdir(parents=True)
    out.write_bytes(b'png')
    res = await client.post('/simplijutsu/api/file/to-input',
                            json={'handle': 'output/simplijutsu/take-abc123/cut.png', 'dir': 'input/simplijutsu/cutouts'}, headers=HDR)
    assert res.status == 200
    assert (await res.json())['handle'] == 'input/simplijutsu/cutouts/cut.png'
    assert (roots.input_dir / 'simplijutsu' / 'cutouts' / 'cut.png').read_bytes() == b'png'


async def test_route_to_input_refuses_wrong_sides(client, placed, roots):
    for body in ({'handle': placed, 'dir': 'input/simplijutsu/x'},
                 {'handle': 'output/simplijutsu/take-abc123/cut.png', 'dir': 'output/simplijutsu/x'},
                 {'handle': 'output/simplijutsu/take-abc123/cut.png', 'dir': 'input/elsewhere'}):
        res = await client.post('/simplijutsu/api/file/to-input', json=body, headers=HDR)
        assert res.status == 400, body


async def test_route_take_delete(client, roots):
    d = roots.output_dir / 'simplijutsu' / 'take-abc123'
    d.mkdir(parents=True)
    (d / 'a.mp4').write_bytes(b'x')
    res = await client.post('/simplijutsu/api/take/delete', json={'takeId': 'take-abc123'}, headers=HDR)
    assert res.status == 200 and (await res.json()) == {'deleted': 1}
    res = await client.post('/simplijutsu/api/take/delete', json={'takeId': '../x'}, headers=HDR)
    assert res.status == 400
