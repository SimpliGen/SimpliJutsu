import os
import sys

import av
import pytest
from aiohttp import web

from simplijutsu_comfy import clips
from simplijutsu_comfy.paths import Refused
from simplijutsu_comfy.routes import GUARD_HEADER, Deps, add_routes

from media_fixtures import (FPS, corner_of_marker, frame_means, frame_times, level, make_clip, make_ts_clip,
                             make_vfr_clip, set_rotation, stream_seconds)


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


@pytest.mark.parametrize('start,seconds', [(0, 0), (0, -1), (float('nan'), 1), (0, float('inf')), (5, 1)])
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


def test_delete_take_removes_its_working_files_too(roots):
    out = roots.output_dir / 'simplijutsu' / 'take-abc123'
    work = roots.input_dir / 'simplijutsu' / 'runs' / 'take-abc123'
    other = roots.input_dir / 'simplijutsu' / 'runs' / 'take-other1'
    for d in (out, work, other):
        d.mkdir(parents=True)
    (out / 'scene_0.mp4').write_bytes(b'x')
    (work / 'own_sound.wav').write_bytes(b'x')
    (work / 'ref0.mp4').write_bytes(b'x')
    (other / 'own_sound.wav').write_bytes(b'x')
    assert clips.delete_take('take-abc123', roots) == 3
    assert not out.exists() and not work.exists()
    assert (other / 'own_sound.wav').exists()
    # A take with working files but no result folder goes too.
    assert clips.delete_take('take-other1', roots) == 1
    assert not other.exists()


def _link_dir(link, target):
    """A directory link that needs no privilege: a junction on Windows, a symlink elsewhere."""
    if sys.platform == 'win32':
        import _winapi
        _winapi.CreateJunction(str(target), str(link))
    else:
        link.symlink_to(target, target_is_directory=True)


@pytest.mark.parametrize('kind', ['input', 'output'])
def test_delete_take_refuses_a_link_at_either_folder_and_deletes_nothing(roots, tmp_path, kind):
    outside = tmp_path / 'elsewhere'
    outside.mkdir()
    (outside / 'keep.mp4').write_bytes(b'x')
    out = roots.output_dir / 'simplijutsu' / 'take-abc123'
    work = roots.input_dir / 'simplijutsu' / 'runs' / 'take-abc123'
    real, link = (out, work) if kind == 'input' else (work, out)
    real.mkdir(parents=True)
    (real / 'a.mp4').write_bytes(b'x')
    link.parent.mkdir(parents=True, exist_ok=True)
    _link_dir(link, outside)
    with pytest.raises(Refused):
        clips.delete_take('take-abc123', roots)
    assert (outside / 'keep.mp4').exists()
    assert (real / 'a.mp4').exists()


@pytest.mark.parametrize('bad', ['../x', 'take-ab', 'take-ABC123', 'abc123', 'take-abc123/..', '', None,
                                 'take-abc123\n'])
def test_delete_take_refuses_bad_ids(roots, bad):
    with pytest.raises(Refused):
        clips.delete_take(bad, roots)


def test_trim_clamps_negative_start_and_overlong_window(sample, tmp_path):
    assert len(frame_means(clips.trim(sample, -4, 1, tmp_path))) == 30
    out = clips.trim(sample, 2, 99, tmp_path)
    assert len(frame_means(out)) == 30
    assert clips.trim(sample, 2, 1, tmp_path) == out


def test_sound_never_exceeds_the_window(sample, tmp_path):
    out = clips.trim(sample, 1, 0.5, tmp_path)
    with av.open(str(out)) as c:
        n = sum(f.samples for f in c.decode(c.streams.audio[0]))
    assert n <= round(0.5 * 44100) + 1024  # the encoder pads its last block, never more


def test_strip_clamps_count_and_total_width(sample, tmp_path):
    s = clips.strip(sample, 500, 512, tmp_path)
    assert s['count'] == 16384 // s['tileWidth'] and s['count'] * s['tileWidth'] <= 16384
    with av.open(str(s['path'])) as c:
        assert c.streams.video[0].codec_context.width == s['count'] * s['tileWidth']
    assert clips.strip(sample, 500, 36, tmp_path)['count'] == 64
    assert clips.strip(sample, 0, 4, tmp_path)['tileHeight'] == 16
    with pytest.raises(ValueError):
        clips.strip(sample, float('inf'), 36, tmp_path)


def test_strip_keyframe_path(sample, tmp_path, monkeypatch):
    monkeypatch.setattr(clips, '_STRIP_FULL_DECODE_SECONDS', 0)
    s = clips.strip(sample, 5, 36, tmp_path)
    with av.open(str(s['path'])) as c:
        img = next(c.decode(c.streams.video[0])).to_ndarray(format='gray')
    assert img.shape == (36, 320)
    assert img[:, 0:64].mean() < img[:, 256:320].mean()


# A variable-rate source: 30 fps for 1.5 s, then 10 fps for 1.5 s, sound for all 3 s.
@pytest.fixture(scope='module')
def vfr(tmp_path_factory):
    return make_vfr_clip(tmp_path_factory.mktemp('vfr') / 'vfr.mp4')


@pytest.mark.parametrize('start', [0.5, 2.0])
def test_trim_keeps_source_timing_of_a_variable_rate_clip(vfr, tmp_path, start):
    out = clips.trim(vfr, start, 1, tmp_path)
    times = frame_times(out)
    gaps = [b - a for a, b in zip(times, times[1:])]
    expected = [b - a for a, b in zip(frame_times(vfr), frame_times(vfr)[1:])]
    assert min(gaps) > 0 and times[0] == 0
    # In the sparse part the gap stays 0.1 s, not the average 0.05 s.
    if start == 2.0:
        assert all(abs(g - 0.1) < 0.002 for g in gaps) and len(times) == 10
    video = times[-1] + gaps[-1]
    sound = stream_seconds(out, 'audio')
    one_frame = max(expected)
    assert abs(video - sound) <= one_frame
    assert abs(video - 1) <= one_frame
    assert abs(sound - 1) <= one_frame


# A portrait phone clip: stored 320x180 with the marker top left and a 90 degree turn in the track header.
@pytest.fixture(scope='module')
def portrait(tmp_path_factory):
    d = tmp_path_factory.mktemp('rot')
    return set_rotation(make_clip(d / 'p.mp4', marker=True), 90)


def first_gray(path):
    with av.open(str(path)) as c:
        return next(c.decode(c.streams.video[0])).to_ndarray(format='gray')


def test_probe_reports_displayed_size(portrait):
    p = clips.probe(portrait)
    assert (p['width'], p['height']) == (180, 320)


def test_trim_is_upright_and_carries_no_rotation(portrait, tmp_path):
    out = clips.trim(portrait, 1, 1, tmp_path)
    p = clips.probe(out)
    assert (p['width'], p['height']) == (180, 320)
    gray = first_gray(out)
    assert gray.shape == (320, 180)
    # ffmpeg shows this clip with the marker at the top right.
    assert corner_of_marker(gray) == 'tr'
    with av.open(str(out)) as c:
        assert (c.streams.video[0].codec_context.width, c.streams.video[0].codec_context.height) == (180, 320)
        assert 'DISPLAYMATRIX' not in {getattr(k, 'name', '') for k in next(c.decode(c.streams.video[0])).side_data}


def test_strip_is_upright(portrait, tmp_path):
    s = clips.strip(portrait, 4, 64, tmp_path)
    assert (s['tileWidth'], s['tileHeight']) == (36, 64)
    gray = first_gray(s['path'])
    assert gray.shape == (64, 4 * 36)
    assert corner_of_marker(gray[:, 0:36]) == 'tr'


def test_half_turn(tmp_path):
    p = set_rotation(make_clip(tmp_path / 'h.mp4', audio=False, marker=True), 180)
    assert corner_of_marker(first_gray(clips.trim(p, 0, 1, tmp_path / 'c'))) == 'br'
    assert (clips.probe(p)['width'], clips.probe(p)['height']) == (320, 180)


def test_extreme_shape_is_refused(tmp_path):
    wide = make_clip(tmp_path / 'wide.mp4', audio=False, width=640, height=40)
    for call in (lambda: clips.probe(wide), lambda: clips.trim(wide, 0, 1, tmp_path), lambda: clips.strip(wide, 3, 36, tmp_path)):
        with pytest.raises(ValueError):
            call()
    ok = make_clip(tmp_path / 'ok.mp4', audio=False, width=640, height=80)
    assert clips.probe(ok)['width'] == 640


@pytest.fixture(scope='module')
def late_start(tmp_path_factory):
    return make_ts_clip(tmp_path_factory.mktemp('clips') / 'late.ts')


def test_trim_measures_the_window_from_the_clip_start_not_from_zero(late_start, tmp_path):
    # The clip's timestamps start 600 s in; a window of 1 s from 1 s is its frames 30 to 59.
    out = clips.trim(late_start, 1, 1, tmp_path)
    means = frame_means(out)
    assert len(means) == 30
    assert approx_level(means[0], 30)
    assert approx_level(means[-1], 59)
    assert clips.probe(out)['hasAudio'] is True


def test_strip_of_a_late_start_clip_walks_through_the_clip(late_start, tmp_path):
    s = clips.strip(late_start, 5, 36, tmp_path)
    with av.open(str(s['path'])) as c:
        img = next(c.decode(c.streams.video[0])).to_ndarray(format='gray')
    w = s['tileWidth']
    tiles = [img[:, i * w:(i + 1) * w].mean() for i in range(5)]
    # Tile i shows the frame near (i + 0.5) / 5 of the 3 s clip: frames 9, 27, 45, 63, 81.
    for i, frame in enumerate((9, 27, 45, 63, 81)):
        assert abs(tiles[i] - level(frame)) < 8, (i, tiles)


def test_probe_reads_no_frame_count(sample):
    # The page never reads one, and counting meant decoding the whole clip on every pick.
    assert 'frameCount' not in clips.probe(sample)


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
    assert body['cuts'] == [] and body['width'] == 320 and 'frameCount' not in body


async def test_route_probe_outside_roots_is_400(client):
    for h in ('input/other/a.mp4', 'output/a.mp4', 'input/simplijutsu/../a.mp4', 'C:/x.mp4'):
        res = await client.post('/simplijutsu/api/clip/probe', json={'handle': h}, headers=HDR)
        assert res.status == 400, h
        assert (await res.json())['code'] == 'refused', h


async def test_route_without_header_is_403(client, placed):
    res = await client.post('/simplijutsu/api/clip/probe', json={'handle': placed})
    assert res.status == 403
    assert (await res.json())['code'] == 'forbidden'


async def test_route_missing_file_is_404_and_bad_body_400(client):
    res = await client.post('/simplijutsu/api/clip/probe', json={'handle': 'input/simplijutsu/none.mp4'}, headers=HDR)
    assert res.status == 404
    assert (await res.json())['code'] == 'not_found'
    res = await client.post('/simplijutsu/api/clip/trim', json={'handle': 'input/simplijutsu/none.mp4', 'start': 'x', 'seconds': 1}, headers=HDR)
    assert res.status == 400
    assert (await res.json())['code'] == 'bad_request'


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


async def test_take_hold_route(client, roots):
    import json as _json, struct as _struct
    header = _json.dumps({'video': {'shape': [1, 24, 27, 54, 30]}, 'audio': {'shape': [1, 32, 2, 207]}}).encode()
    saved = roots.output_dir / 'simplijutsu' / 'take-abc123' / 'scene_0_00001_.safetensors'
    saved.parent.mkdir(parents=True)
    saved.write_bytes(_struct.pack('<Q', len(header)) + header)
    body = {'takeId': 'take-abc123', 'saved': {'filename': saved.name, 'subfolder': 'simplijutsu/take-abc123', 'type': 'output'}}
    res = await client.post('/simplijutsu/api/take/hold', json=body, headers=HDR)
    assert res.status == 200
    answer = await res.json()
    assert answer['file'] == 'simplijutsu_take-abc123_scene_0_00001_.safetensors'
    assert answer['header']['video']['shape'] == [1, 24, 27, 54, 30]
    res = await client.post('/simplijutsu/api/take/hold', json={**body, 'takeId': 'take-other1'}, headers=HDR)
    assert res.status == 400


async def test_route_refuses_non_finite_numbers(client, placed):
    for body in ('{"handle": "%s", "start": Infinity, "seconds": 1}', '{"handle": "%s", "start": 0, "seconds": NaN}'):
        res = await client.post('/simplijutsu/api/clip/trim', data=body % placed,
                                headers={**HDR, 'Content-Type': 'application/json'})
        assert res.status == 400
    res = await client.post('/simplijutsu/api/clip/strip', data='{"handle": "%s", "count": 5, "height": Infinity}' % placed,
                            headers={**HDR, 'Content-Type': 'application/json'})
    assert res.status == 400


async def test_route_extreme_shape_is_400(client, roots, tmp_path):
    dest = roots.input_dir / 'simplijutsu' / 'wide.mp4'
    dest.parent.mkdir(parents=True)
    dest.write_bytes(make_clip(tmp_path / 'w.mp4', audio=False, width=640, height=40).read_bytes())
    res = await client.post('/simplijutsu/api/clip/probe', json={'handle': 'input/simplijutsu/wide.mp4'}, headers=HDR)
    assert res.status == 400


def test_display_turns_fallbacks():
    class Frame:  # no `rotation`, side data as SideData objects holding the matrix, as PyAV 18 hands it out
        class Kind:
            name = 'DISPLAYMATRIX'

        class Data(bytes):
            buffer_size = 36
            type = None

        def __init__(self, matrix):
            import struct
            data = self.Data(struct.pack('<9i', *matrix))
            data.type = self.Kind
            self.side_data = [data]

    from media_fixtures import MATRICES
    assert clips._display_turns(Frame(MATRICES[90]), None) == 3
    assert clips._display_turns(Frame(MATRICES[270]), None) == 1
    assert clips._display_turns(Frame(MATRICES[180]), None) == 2

    class Stream:
        metadata = {'rotate': '90'}

    class Bare:
        side_data = []

    assert clips._display_turns(Bare(), Stream()) == 3
    assert clips._display_turns(Bare(), None) == 0
