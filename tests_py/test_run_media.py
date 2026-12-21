"""The scene chain's media steps (RunMedia on the Python side): each one on the fixture clips, the limits, and the route."""
import math

import av
import numpy as np
import pytest
from aiohttp import web

from simplijutsu_comfy import run_media
from simplijutsu_comfy.routes import GUARD_HEADER, Deps, add_routes

from media_fixtures import RATE, frame_means, level, make_clip, make_ts_clip, set_rotation, MATRICES  # noqa: F401


@pytest.fixture(scope='module')
def sample(tmp_path_factory):
    return make_clip(tmp_path_factory.mktemp('rm') / 'sample.mp4')


@pytest.fixture(scope='module')
def silent(tmp_path_factory):
    return make_clip(tmp_path_factory.mktemp('rm') / 'silent.mp4', audio=False)


def frames_of(path):
    with av.open(str(path)) as c:
        return sum(1 for _ in c.decode(c.streams.video[0]))


def video_seconds(path):
    """First frame to the end of the last one, from the frame times."""
    with av.open(str(path)) as c:
        times = [float(f.pts * f.time_base) for f in c.decode(c.streams.video[0])]
    return times[-1] + (times[-1] - times[-2])


def audio_of(path, rate=None):
    """(samples as float in [-1, 1], shape (channels, n), stream info)"""
    with av.open(str(path)) as c:
        a = c.streams.audio[0]
        info = {'rate': a.codec_context.sample_rate, 'channels': a.codec_context.channels
                if hasattr(a.codec_context, 'channels') else len(a.layout.channels), 'name': a.codec_context.name,
                'format': a.codec_context.format.name}
        res = av.AudioResampler(format='fltp', layout='stereo', rate=rate or info['rate'])
        parts = []
        for f in c.decode(a):
            for r in res.resample(f):
                parts.append(r.to_ndarray())
        for r in res.resample(None):
            parts.append(r.to_ndarray())
    return np.concatenate(parts, axis=1), info


def rms(x):
    return float(np.sqrt(np.mean(np.square(x))))


def db(a, b):
    return 20 * math.log10(a / b)


def has_audio(path):
    with av.open(str(path)) as c:
        return len(c.streams.audio) > 0


# probe

def test_probe(sample, silent):
    assert run_media.probe(sample) == {'fps': 30.0, 'frameCount': 90, 'hasAudio': True}
    assert run_media.probe(silent)['hasAudio'] is False


# A clip whose timestamps start well above 0 (MPEG-TS from a broadcast or a camera): every window is measured from
# the clip's own start, as ffmpeg's -ss is.

@pytest.fixture(scope='module')
def late_start(tmp_path_factory):
    return make_ts_clip(tmp_path_factory.mktemp('rm') / 'late.ts')


def test_read_sound_of_a_late_start_clip_reads_the_asked_second(late_start):
    x = run_media.read_sound(late_start, 1.0, 1.0, RATE)
    assert abs(x.shape[1] - RATE) < RATE // 40
    # Second 1 of the tone is at 0.2: its rms is 0.2 / sqrt(2).
    assert abs(rms(x) - 0.2 / math.sqrt(2)) < 0.015


def test_cut_window_of_a_late_start_clip(late_start, tmp_path):
    out = run_media.cut_window(late_start, {'startSeconds': 1, 'durationSeconds': 1, 'fps': None}, 'win', tmp_path)
    means = frame_means(out)
    assert len(means) == 30
    assert abs(means[0] - level(30)) < 6
    sound, _ = audio_of(out)
    assert abs(rms(sound) - 0.2 / math.sqrt(2)) < 0.02


def test_last_frames_of_a_late_start_clip_carries_the_sound_of_its_span(late_start, tmp_path):
    out = run_media.last_frames(late_start, {'frames': 15, 'fps': 30}, 'tail', tmp_path)
    assert frames_of(out) == 15
    sound, _ = audio_of(out)
    assert abs(rms(sound) - 0.3 / math.sqrt(2)) < 0.03


# cut_window

def test_cut_window_resamples_to_the_asked_rate(sample, tmp_path):
    out = run_media.cut_window(sample, {'startSeconds': 1, 'durationSeconds': 1, 'fps': 24}, 'ref0', tmp_path)
    assert out == tmp_path / 'ref0.mp4'
    assert frames_of(out) == 24
    assert abs(video_seconds(out) - 1) < 1 / 24 + 1e-6
    p = run_media.probe(out)
    assert p['fps'] == 24 and p['hasAudio'] is True


def test_cut_window_without_a_rate_keeps_the_frames(sample, tmp_path):
    out = run_media.cut_window(sample, {'startSeconds': 1, 'durationSeconds': 1, 'fps': None}, 'ref0', tmp_path)
    means = frame_means(out)
    assert len(means) == 30
    assert abs(means[0] - level(30)) < 6 and abs(means[-1] - level(59)) < 6


def test_cut_window_starts_on_the_exact_frame_at_a_new_rate(sample, tmp_path):
    out = run_media.cut_window(sample, {'startSeconds': 1, 'durationSeconds': 1, 'fps': 15}, 'ref0', tmp_path)
    means = frame_means(out)
    assert len(means) == 15
    assert abs(means[0] - level(30)) < 6
    # Every other source frame: the picture keeps its real-time pace.
    assert abs(means[7] - level(30 + 14)) < 8


def test_a_window_past_the_end_gives_what_is_there(sample, tmp_path):
    out = run_media.cut_window(sample, {'startSeconds': 2.5, 'durationSeconds': 2, 'fps': None}, 'a', tmp_path)
    assert frames_of(out) == 15
    out = run_media.cut_window(sample, {'startSeconds': 2.5, 'durationSeconds': 2, 'fps': 24}, 'b', tmp_path)
    assert frames_of(out) == 12
    assert abs(video_seconds(out) - 0.5) < 1 / 24 + 1e-6


def test_cut_window_on_a_silent_clip_has_no_sound(silent, tmp_path):
    out = run_media.cut_window(silent, {'startSeconds': 0, 'durationSeconds': 1, 'fps': 30}, 'a', tmp_path)
    assert frames_of(out) == 30 and not has_audio(out)


# cut_sound

def test_cut_sound_is_pcm16_at_the_asked_format(sample, tmp_path):
    out = run_media.cut_sound(sample, {'startSeconds': 0.5, 'durationSeconds': 1, 'sampleRate': 32000, 'channels': 2},
                              'ref0', tmp_path)
    assert out == tmp_path / 'ref0.wav'
    with av.open(str(out)) as c:
        a = c.streams.audio[0]
        assert a.codec_context.name == 'pcm_s16le'
        assert a.codec_context.sample_rate == 32000
        assert len(a.layout.channels) == 2
    x, _ = audio_of(out)
    assert abs(x.shape[1] / 32000 - 1) < 0.01
    # The tone is a 0.3 amplitude sine: rms about 0.212.
    assert abs(rms(x) - 0.212) < 0.03


def test_cut_sound_mixes_down_to_one_channel_and_runs_past_the_end(sample, tmp_path):
    out = run_media.cut_sound(sample, {'startSeconds': 2.5, 'durationSeconds': 5, 'sampleRate': 16000, 'channels': 1},
                              'ref0', tmp_path)
    with av.open(str(out)) as c:
        a = c.streams.audio[0]
        assert a.codec_context.sample_rate == 16000 and len(a.layout.channels) == 1
        n = sum(f.samples for f in c.decode(a))
    assert abs(n / 16000 - 0.5) < 0.02


def test_cut_sound_of_a_silent_clip_is_none(silent, tmp_path):
    assert run_media.cut_sound(silent, {'startSeconds': 0, 'durationSeconds': 1, 'sampleRate': 32000, 'channels': 2},
                               'ref0', tmp_path) is None
    assert not (tmp_path / 'ref0.wav').exists()


# last_frames and last_picture

def test_last_frames_keeps_the_tail_with_its_sound(sample, tmp_path):
    out = run_media.last_frames(sample, {'frames': 22, 'fps': 30}, 'tail_0', tmp_path)
    assert out == tmp_path / 'tail_0.mp4'
    means = frame_means(out)
    assert len(means) == 22
    assert abs(means[0] - level(68)) < 6 and abs(means[-1] - level(89)) < 6
    x, _ = audio_of(out)
    assert abs(x.shape[1] / RATE - 22 / 30) < 0.06


def test_last_frames_of_a_silent_clip_and_more_than_it_holds(silent, tmp_path):
    out = run_media.last_frames(silent, {'frames': 22, 'fps': 30}, 'a', tmp_path)
    assert frames_of(out) == 22 and not has_audio(out)
    out = run_media.last_frames(silent, {'frames': 200, 'fps': 30}, 'b', tmp_path)
    assert frames_of(out) == 90


def test_last_picture_is_a_png_of_the_clips_size(sample, tmp_path):
    out = run_media.last_picture(sample, 'anchor_1', tmp_path)
    assert out == tmp_path / 'anchor_1.png'
    assert out.read_bytes()[:8] == b'\x89PNG\r\n\x1a\n'
    with av.open(str(out)) as c:
        f = next(c.decode(c.streams.video[0]))
        assert (f.width, f.height) == (320, 180)
        assert abs(float(f.to_ndarray(format='gray').mean()) - level(89)) < 6


def test_last_picture_of_a_turned_clip_is_upright(tmp_path):
    clip = set_rotation(make_clip(tmp_path / 'turned.mp4', audio=False), 90)
    out = run_media.last_picture(clip, 'a', tmp_path)
    with av.open(str(out)) as c:
        f = next(c.decode(c.streams.video[0]))
        assert (f.width, f.height) == (180, 320)


# join

def parts(trims, bodies, spans):
    return [{'trimHeadFrames': t, 'bodyFrames': b,
             'sound': {'fromSeconds': s[0], 'toSeconds': s[1], 'crossfadeSeconds': s[2]}}
            for t, b, s in zip(trims, bodies, spans)]


# The seams below overlap two stretches of the same tone. A quarter period of offset between them makes the two
# signals orthogonal, so an equal-power blend keeps the power flat (in phase they would add up to 3 dB louder).
QUARTER = 2.25 / 440
SEAM_SPANS = [(0.0, 1.0, 0.0), (0.6 + QUARTER, 1.6 + QUARTER, 0.4), (1.2 + 2 * QUARTER, 2.2 + 2 * QUARTER, 0.4)]


def test_join_cuts_heads_and_keeps_bodies(sample, tmp_path):
    plan = {'fps': 30, 'withSound': False, 'parts': parts([0, 6, 6], [30, 24, 24], SEAM_SPANS)}
    out = run_media.join([sample, sample, sample], plan, 'chained', tmp_path)
    assert out == tmp_path / 'chained.mp4'
    means = frame_means(out)
    assert len(means) == 78
    assert abs(means[30] - level(6)) < 6 and abs(means[53] - level(29)) < 6
    assert not has_audio(out)
    assert abs(run_media.probe(out)['fps'] - 30) < 1e-6


def test_join_crossfades_the_sound_at_equal_power(sample, tmp_path):
    plan = {'fps': 30, 'withSound': True, 'parts': parts([0, 6, 6], [30, 24, 24], SEAM_SPANS)}
    out = run_media.join([sample, sample, sample], plan, 'chained', tmp_path)
    x, info = audio_of(out)
    assert info['name'] == 'aac'
    assert abs(x.shape[1] / info['rate'] - 2.2) < 0.06
    r = info['rate']
    tone = rms(x[:, int(0.1 * r):int(0.5 * r)])
    for lo, hi in ((0.6, 1.0), (1.2, 1.6)):
        seam = rms(x[:, int(lo * r):int(hi * r)])
        assert abs(db(seam, tone)) < 1.5, (lo, db(seam, tone))
    # And the tone is still there around the seams.
    assert abs(db(rms(x[:, int(1.7 * r):int(2.1 * r)]), tone)) < 1.5


def test_join_without_a_crossfade_is_a_plain_concatenation(sample, tmp_path):
    spans = [(0.0, 1.0, 0.0), (0.0, 1.0, 0.0)]
    plan = {'fps': 30, 'withSound': True, 'parts': parts([0, 0], [30, 30], spans)}
    out = run_media.join([sample, sample], plan, 'c', tmp_path)
    x, info = audio_of(out)
    assert abs(x.shape[1] / info['rate'] - 2.0) < 0.06
    assert frames_of(out) == 60


def test_join_clamps_what_a_scene_does_not_hold(sample, tmp_path):
    plan = {'fps': 30, 'withSound': True, 'parts': parts([80], [500], [(0.0, 99.0, 0.0)])}
    out = run_media.join([sample], plan, 'c', tmp_path)
    assert frames_of(out) == 10
    x, info = audio_of(out)
    assert x.shape[1] / info['rate'] < 3.1


def test_join_never_lets_a_crossfade_exceed_what_the_sound_holds(sample, tmp_path):
    spans = [(0.0, 0.5, 0.0), (0.0, 0.2, 5.0)]
    plan = {'fps': 30, 'withSound': True, 'parts': parts([0, 0], [15, 6], spans)}
    out = run_media.join([sample, sample], plan, 'c', tmp_path)
    x, info = audio_of(out)
    assert 0.45 < x.shape[1] / info['rate'] < 0.55


def test_join_with_sound_needs_every_scene_to_have_it(sample, silent, tmp_path):
    spans = [(0.0, 1.0, 0.0), (0.0, 1.0, 0.0)]
    plan = {'fps': 30, 'withSound': True, 'parts': parts([0, 0], [30, 30], spans)}
    with pytest.raises(ValueError):
        run_media.join([sample, silent], plan, 'c', tmp_path)
    assert not list(tmp_path.glob('c*'))


def test_the_crossfade_curve():
    n = 4000
    a, b = np.ones((2, 10000), np.float32), np.ones((2, 10000), np.float32)
    out = run_media.crossfade(a, b, n)
    assert out.shape == (2, 10000 + 10000 - n)
    seam = out[0, 10000 - n:10000]
    assert abs(seam[0] - 1) < 0.01 and abs(seam[-1] - 1) < 0.01
    assert abs(seam[n // 2] - math.sqrt(2)) < 0.01
    rng = np.random.default_rng(1)
    a, b = rng.standard_normal((2, 20000)).astype(np.float32), rng.standard_normal((2, 20000)).astype(np.float32)
    out = run_media.crossfade(a, b, 20000)
    assert abs(db(rms(out), 1.0)) < 0.3
    assert np.array_equal(run_media.crossfade(a, b, 0), np.concatenate([a, b], axis=1))


# limits

@pytest.mark.parametrize('window', [
    {'startSeconds': -1, 'durationSeconds': 1, 'fps': 24},
    {'startSeconds': 0, 'durationSeconds': 0, 'fps': 24},
    {'startSeconds': 0, 'durationSeconds': -2, 'fps': 24},
    {'startSeconds': 0, 'durationSeconds': math.inf, 'fps': 24},
    {'startSeconds': math.nan, 'durationSeconds': 1, 'fps': 24},
    {'startSeconds': 0, 'durationSeconds': 1, 'fps': 0},
    {'startSeconds': 0, 'durationSeconds': 1, 'fps': 241},
    {'startSeconds': 0, 'durationSeconds': 1, 'fps': True},
    {'startSeconds': 0, 'durationSeconds': 1},
    {'startSeconds': 5, 'durationSeconds': 1, 'fps': 24},
])
def test_cut_window_refuses_bad_windows(sample, tmp_path, window):
    with pytest.raises(ValueError):
        run_media.cut_window(sample, window, 'a', tmp_path)
    assert not list(tmp_path.iterdir())


@pytest.mark.parametrize('window', [
    {'startSeconds': 0, 'durationSeconds': -1, 'sampleRate': 32000, 'channels': 2},
    {'startSeconds': 0, 'durationSeconds': 1, 'sampleRate': 0, 'channels': 2},
    {'startSeconds': 0, 'durationSeconds': 1, 'sampleRate': 32000, 'channels': 0},
    {'startSeconds': 0, 'durationSeconds': 1, 'sampleRate': 32000, 'channels': 7},
    {'startSeconds': 0, 'durationSeconds': 1, 'sampleRate': 32000.5, 'channels': 2},
    {'startSeconds': math.nan, 'durationSeconds': 1, 'sampleRate': 32000, 'channels': 2},
])
def test_cut_sound_refuses_bad_windows(sample, tmp_path, window):
    with pytest.raises(ValueError):
        run_media.cut_sound(sample, window, 'a', tmp_path)


@pytest.mark.parametrize('frames', [0, -3, 241, 2.5, math.nan, math.inf, True, '22'])
def test_last_frames_refuses_bad_counts(sample, tmp_path, frames):
    with pytest.raises(ValueError):
        run_media.last_frames(sample, {'frames': frames, 'fps': 30}, 'a', tmp_path)


def test_join_refuses_bad_plans(sample, tmp_path):
    good = parts([0], [10], [(0.0, 1.0, 0.0)])
    bad_plans = [
        {'fps': 30, 'withSound': False, 'parts': []},
        {'fps': 30, 'withSound': False, 'parts': good * 2},
        {'fps': 0, 'withSound': False, 'parts': good},
        {'fps': 30, 'withSound': 'yes', 'parts': good},
        {'fps': 30, 'withSound': False, 'parts': parts([-1], [10], [(0.0, 1.0, 0.0)])},
        {'fps': 30, 'withSound': False, 'parts': parts([0], [0], [(0.0, 1.0, 0.0)])},
        {'fps': 30, 'withSound': False, 'parts': parts([0], [math.inf], [(0.0, 1.0, 0.0)])},
        {'fps': 30, 'withSound': True, 'parts': parts([0], [10], [(1.0, 0.5, 0.0)])},
        {'fps': 30, 'withSound': True, 'parts': parts([0], [10], [(0.0, 1.0, -0.1)])},
        {'fps': 30, 'withSound': True, 'parts': parts([0], [10], [(0.0, math.nan, 0.0)])},
    ]
    for plan in bad_plans:
        with pytest.raises(ValueError):
            run_media.join([sample], plan, 'a', tmp_path)
    many = {'fps': 30, 'withSound': False, 'parts': good * 65}
    with pytest.raises(ValueError):
        run_media.join([sample] * 65, many, 'a', tmp_path)
    assert not list(tmp_path.iterdir())


@pytest.mark.parametrize('name', ['../x', 'a/b', 'A', '1a', '', 'a.mp4', 'a' * 42, 'a b', None])
def test_names_are_a_short_lowercase_stem(sample, tmp_path, name):
    with pytest.raises(ValueError):
        run_media.last_picture(sample, name, tmp_path)
    assert not list(tmp_path.iterdir())


def test_a_missing_source_is_file_not_found(tmp_path):
    with pytest.raises(FileNotFoundError):
        run_media.probe(tmp_path / 'nope.mp4')


def test_no_temporary_file_is_left_behind(sample, tmp_path):
    run_media.cut_window(sample, {'startSeconds': 0, 'durationSeconds': 1, 'fps': 24}, 'a', tmp_path)
    run_media.last_frames(sample, {'frames': 5, 'fps': 30}, 'b', tmp_path)
    assert sorted(p.name for p in tmp_path.iterdir()) == ['a.mp4', 'b.mp4']


# routes

HDR = {GUARD_HEADER: '1'}
RUN = 'input/simplijutsu/runs/take-abc123def'
OUT = 'output/simplijutsu/take-abc123def'


@pytest.fixture
async def client(aiohttp_client, repo, roots, tmp_path):
    table = web.RouteTableDef()
    add_routes(table, Deps(repo=repo, roots=roots, web_dir=tmp_path))
    app = web.Application()
    app.add_routes(table)
    return await aiohttp_client(app)


@pytest.fixture
def placed(roots, sample, silent):
    base = roots.input_dir / 'simplijutsu'
    base.mkdir(parents=True)
    (base / 'a.mp4').write_bytes(sample.read_bytes())
    (base / 's.mp4').write_bytes(silent.read_bytes())
    out = roots.output_dir / 'simplijutsu' / 'take-abc123def'
    out.mkdir(parents=True)
    (out / 'scene_0.mp4').write_bytes(sample.read_bytes())
    return 'input/simplijutsu/a.mp4'


async def call(client, op, body, headers=HDR):
    return await client.post(f'/simplijutsu/api/media/{op}', json=body, headers=headers)


async def test_route_probe(client, placed):
    res = await call(client, 'probe', {'args': [placed]})
    assert res.status == 200
    assert await res.json() == {'result': {'fps': 30.0, 'frameCount': 90, 'hasAudio': True}}


async def test_route_cut_window_answers_a_handle(client, placed, roots):
    res = await call(client, 'cutWindow', {'args': [placed, {'startSeconds': 1, 'durationSeconds': 1, 'fps': 24}, 'ref0'],
                                           'dir': RUN})
    assert res.status == 200
    h = (await res.json())['result']
    assert h == f'{RUN}/ref0.mp4'
    assert frames_of(roots.input_dir / h.removeprefix('input/')) == 24


async def test_route_cut_sound_answers_a_handle_or_null(client, placed):
    win = {'startSeconds': 0, 'durationSeconds': 1, 'sampleRate': 32000, 'channels': 2}
    res = await call(client, 'cutSound', {'args': [placed, win, 'ref0'], 'dir': RUN})
    assert (await res.json()) == {'result': f'{RUN}/ref0.wav'}
    res = await call(client, 'cutSound', {'args': ['input/simplijutsu/s.mp4', win, 'ref0'], 'dir': RUN})
    assert (await res.json()) == {'result': None}


async def test_route_last_frames_and_last_picture(client, placed):
    res = await call(client, 'lastFrames', {'args': [placed, {'frames': 22, 'fps': 30}, 'tail_0'], 'dir': RUN})
    assert (await res.json()) == {'result': f'{RUN}/tail_0.mp4'}
    res = await call(client, 'lastPicture', {'args': [placed, 'anchor_1'], 'dir': RUN})
    assert (await res.json()) == {'result': f'{RUN}/anchor_1.png'}


async def test_route_join_into_an_output_take_or_a_run_folder(client, placed, roots):
    plan = {'fps': 30, 'withSound': False, 'parts': parts([0], [30], [(0.0, 1.0, 0.0)])}
    scene = 'output/simplijutsu/take-abc123def/scene_0.mp4'
    res = await call(client, 'join', {'args': [[scene, scene], {**plan, 'parts': plan['parts'] * 2}, 'chained'], 'dir': OUT})
    assert res.status == 200
    h = (await res.json())['result']
    assert h == f'{OUT}/chained.mp4'
    assert frames_of(roots.output_dir / h.removeprefix('output/')) == 60
    res = await call(client, 'join', {'args': [[scene], plan, 'chained'], 'dir': RUN})
    assert res.status == 200


async def test_route_needs_the_page_header(client, placed):
    res = await call(client, 'probe', {'args': [placed]}, headers={})
    assert res.status == 403 and (await res.json())['code'] == 'forbidden'
    res = await call(client, 'lastPicture', {'args': [placed, 'a'], 'dir': RUN}, headers={})
    assert res.status == 403


async def test_route_refuses_dirs_that_are_not_a_run_folder(client, placed, roots):
    plan = {'fps': 30, 'withSound': False, 'parts': parts([0], [30], [(0.0, 1.0, 0.0)])}
    for d in ('input/simplijutsu', 'input/simplijutsu/cache', 'input/simplijutsu/runs', 'input/simplijutsu/runs/x',
              'input/simplijutsu/runs/take-abc123def/sub', 'input/simplijutsu/runs/../a', 'input/other/runs/take-abc123def',
              'output/simplijutsu', 'output/simplijutsu/x', 'output/other/take-abc123def', '/abs', 'C:/x', 'input\\simplijutsu',
              None, 5, ''):
        res = await call(client, 'join', {'args': [[placed], plan, 'c'], 'dir': d})
        assert res.status == 400 and (await res.json())['code'] in ('refused', 'bad_request'), d
    # Only join may write to an output take.
    res = await call(client, 'lastPicture', {'args': [placed, 'a'], 'dir': OUT})
    assert res.status == 400
    assert not (roots.input_dir / 'simplijutsu' / 'runs').exists()
    assert not (roots.input_dir / 'simplijutsu' / 'cache').exists()


async def test_route_refuses_bad_names_handles_and_args(client, placed):
    for name in ('../x', 'a/b', 'A', ''):
        res = await call(client, 'lastPicture', {'args': [placed, name], 'dir': RUN})
        assert res.status == 400, name
    for h in ('input/other/a.mp4', 'a.mp4', 'input/simplijutsu/../a.mp4', 'C:/x.mp4', 5, None):
        res = await call(client, 'probe', {'args': [h]})
        assert res.status == 400, h
        assert (await res.json())['code'] == 'refused', h
    for body in ({}, {'args': 'x'}, {'args': []}, {'args': [placed, 'x', 'n'], 'dir': RUN}, []):
        res = await call(client, 'cutWindow', body)
        assert res.status == 400 and (await res.json())['code'] in ('bad_request', 'bad_clip'), body
    res = await call(client, 'lastFrames', {'args': [placed, {'frames': 9999, 'fps': 30}, 'a'], 'dir': RUN})
    assert res.status == 400


async def test_route_unknown_op_is_404_and_missing_file_404(client, placed):
    res = await call(client, 'nope', {'args': [placed]})
    assert res.status == 404 and (await res.json()) == {'code': 'not_found', 'message': 'unknown media step'}
    assert (await call(client, 'probe', {'args': ['input/simplijutsu/none.mp4']})).status == 404
