from fractions import Fraction
from types import SimpleNamespace

import numpy as np
import pytest

from simplijutsu_nodes import card_nodes as cn
from simplijutsu_nodes import card_text as ct


class FakeCore:
    def __init__(self):
        self.calls = []

    def reference_to_video(self, **kw):
        self.calls.append(('ref2v', kw))
        return 'positive', 'latent'

    def add_guide(self, **kw):
        self.calls.append(('guide', kw))
        return 'guided'

    def scale_to_total_pixels(self, image, megapixels):
        self.calls.append(('scale', {'image': image, 'megapixels': megapixels}))
        return ('scaled', image.shape, megapixels)

    def video_from_components(self, images, audio, frame_rate):
        self.calls.append(('video', {'images': images, 'audio': audio, 'frame_rate': frame_rate}))
        return SimpleNamespace(images=images, audio=audio, frame_rate=frame_rate)

    def one(self, name):
        found = [kw for n, kw in self.calls if n == name]
        assert len(found) == 1, (name, len(found))
        return found[0]


@pytest.fixture
def fake_core(monkeypatch):
    core = FakeCore()
    monkeypatch.setattr(cn, 'core', lambda: core)
    return core


class Frames:
    """An IMAGE batch stand in: its shape and which source frame each entry is, without the pixels."""

    def __init__(self, ids, h, w):
        self.ids, self.h, self.w = list(ids), h, w
        self.shape = (len(self.ids), h, w, 3)

    def __getitem__(self, key):
        picked = [self.ids[i] for i in key] if isinstance(key, list) else self.ids[key]
        return Frames(picked, self.h, self.w)


def clip(frames=180, fps=30, w=1920, h=1080, seconds_of_sound=6.0, rate=48000):
    audio = None
    if seconds_of_sound:
        audio = {'waveform': np.ones((1, 2, int(seconds_of_sound * rate)), dtype=np.float32), 'sample_rate': rate}
    components = SimpleNamespace(images=Frames(range(frames), h, w), frame_rate=Fraction(fps), audio=audio)
    return SimpleNamespace(get_components=lambda: components)


def picture(w=1024, h=1536):
    return np.zeros((1, h, w, 3), dtype=np.float32)


def run(node_cls, **kw):
    node = node_cls()
    return getattr(node, node_cls.FUNCTION)(**kw)


def base(**extra):
    kw = dict(clip='CLIP', vae='VAE', audio_vae='AVAE', video=clip(), picture=picture(), size='480p')
    kw.update(extra)
    return kw


def test_swap_person_hands_ref2v_the_card_prompt_sizes_and_clip(fake_core):
    positive, latent, prompt = run(cn.SimpliJutsuSwapPerson, **base(who='the man in red'))
    assert (positive, latent) == ('positive', 'latent')
    assert prompt == ct.card_prompt('people', 'the man in red')
    call = fake_core.one('ref2v')
    assert (call['width'], call['height'], call['length']) == (864, 480, 124)
    assert call['prompt'] == prompt and call['ref_image_size'] == 'match'
    assert (call['clip'], call['vae'], call['audio_vae']) == ('CLIP', 'VAE', 'AVAE')
    assert list(call['ref_images']) == ['ref_image_0']
    # 5 s at 24 fps is 120 frames, held on the last one to the 124 asked for (ComfyUI would cut 120 to 107).
    assert call['ref_videos']['ref_video_0'] == ('scaled', (124, 1080, 1920, 3), 864 * 480 / 1000000)
    assert call['ref_images']['ref_image_0'] == ('scaled', (1, 1536, 1024, 3), 864 * 480 / 1000000)
    sound = call['ref_video_audios']['ref_video_audio_0']
    assert sound['waveform'].shape == (1, 2, 5 * 48000) and sound['sample_rate'] == 48000


def test_swap_person_resamples_the_clip_to_24_fps(fake_core):
    run(cn.SimpliJutsuSwapPerson, **base(who='man in red'))
    frames = [kw['image'] for n, kw in fake_core.calls if n == 'scale' and kw['image'].shape[0] > 1][0]
    assert frames.ids[:5] == [0, 1, 3, 4, 5]


def test_swap_person_second_view_and_green_screen(fake_core):
    _, _, prompt = run(cn.SimpliJutsuSwapPerson, **base(who='man in red', second_view=picture(512, 512), green_screen=True))
    assert prompt == ct.card_prompt('people', 'man in red', {'greenScreen': True})
    call = fake_core.one('ref2v')
    assert list(call['ref_images']) == ['ref_image_0', 'ref_image_1']
    assert call['ref_images']['ref_image_1'] == ('scaled', (1, 512, 512, 3), 512 * 512 / 1000000)


def test_swap_thing_uses_its_own_card():
    assert 'green_screen' not in cn.SimpliJutsuSwapThing.INPUT_TYPES()['optional']
    assert 'what' in cn.SimpliJutsuSwapThing.INPUT_TYPES()['required']


def test_swap_thing_prompt(fake_core):
    _, _, prompt = run(cn.SimpliJutsuSwapThing, **base(what='red mug'))
    assert prompt == ct.card_prompt('things', 'red mug')


def test_motion_guides_with_the_unscaled_clip_and_no_ref_video(fake_core):
    video = clip()
    positive, latent, prompt = run(cn.SimpliJutsuMotionTransfer, **base(video=video, scene='walks down a street'))
    assert prompt == ct.card_prompt('motion', 'walks down a street')
    call = fake_core.one('ref2v')
    assert not call.get('ref_videos') and not call.get('ref_video_audios')
    guide = fake_core.one('guide')
    assert guide['positive'] == 'positive' and guide['latent'] == 'latent' and guide['frame_idx'] == 0
    assert guide['image'].shape == (124, 1080, 1920, 3)
    held = guide['image'].ids
    assert held[-5:] == [held[119]] * 5, 'the guide holds the clip on its last frame'
    assert guide['audio']['waveform'].shape == (1, 2, 5 * 48000)
    assert (guide['vae'], guide['audio_vae']) == ('VAE', 'AVAE')
    assert (positive, latent) == ('guided', 'latent')


def test_clip_without_sound_passes_no_audio(fake_core):
    run(cn.SimpliJutsuSwapPerson, **base(video=clip(seconds_of_sound=0), who='man in red'))
    assert not fake_core.one('ref2v').get('ref_video_audios')
    run(cn.SimpliJutsuMotionTransfer, **base(video=clip(seconds_of_sound=0), scene='walks'))
    assert fake_core.one('guide')['audio'] is None


def test_portrait_clip_gets_a_portrait_size(fake_core):
    run(cn.SimpliJutsuSwapPerson, **base(video=clip(frames=24, w=1080, h=1920), who='man in red'))
    call = fake_core.one('ref2v')
    assert (call['width'], call['height']) == (480, 864)


def test_empty_words_raise_a_clear_error(fake_core):
    with pytest.raises(ValueError, match='who'):
        run(cn.SimpliJutsuSwapPerson, **base(who='  '))
    with pytest.raises(ValueError, match='what'):
        run(cn.SimpliJutsuSwapThing, **base(what=''))
    with pytest.raises(ValueError, match='scene'):
        run(cn.SimpliJutsuMotionTransfer, **base(scene='.'))


def test_card_nodes_register_with_their_ids_and_names():
    assert cn.NODE_CLASS_MAPPINGS['SimpliJutsuSwapPerson'] is cn.SimpliJutsuSwapPerson
    assert cn.NODE_CLASS_MAPPINGS['SimpliJutsuSwapThing'] is cn.SimpliJutsuSwapThing
    assert cn.NODE_CLASS_MAPPINGS['SimpliJutsuMotionTransfer'] is cn.SimpliJutsuMotionTransfer
    assert cn.NODE_DISPLAY_NAME_MAPPINGS['SimpliJutsuSwapPerson'] == 'SimpliJutsu: Swap a Person'
    assert cn.NODE_DISPLAY_NAME_MAPPINGS['SimpliJutsuSwapThing'] == 'SimpliJutsu: Swap a Thing'
    assert cn.NODE_DISPLAY_NAME_MAPPINGS['SimpliJutsuMotionTransfer'] == 'SimpliJutsu: Motion Transfer'
    for cls in cn.NODE_CLASS_MAPPINGS.values():
        assert cls.CATEGORY == 'SimpliJutsu'


def test_card_nodes_outputs_and_sizes():
    for cls, card in ((cn.SimpliJutsuSwapPerson, 'people'), (cn.SimpliJutsuSwapThing, 'things'),
                      (cn.SimpliJutsuMotionTransfer, 'motion')):
        assert cls.RETURN_TYPES == ('CONDITIONING', 'LATENT', 'STRING')
        assert cls.RETURN_NAMES == ('positive', 'latent', 'prompt')
        options, spec = cls.INPUT_TYPES()['required']['size']
        assert options == ct.size_labels(card) and spec['default'] == ct.default_size(card)


def _texts(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for v in value.values():
            yield from _texts(v)
    elif isinstance(value, (list, tuple)):
        for v in value:
            yield from _texts(v)


def test_tooltips_have_no_dashes():
    for cls in cn.NODE_CLASS_MAPPINGS.values():
        for text in list(_texts(cls.INPUT_TYPES())) + [cls.DESCRIPTION]:
            assert '\u2014' not in text and '\u2013' not in text and ' -- ' not in text, text


def test_tooltips_say_what_the_user_wires():
    person = cn.SimpliJutsuSwapPerson.INPUT_TYPES()
    assert '5 seconds' in person['required']['video'][1]['tooltip']
    assert 'background' in person['required']['picture'][1]['tooltip']
    assert ct.card_config('people')['clip'] in person['required']['clip'][1]['tooltip']
    motion = cn.SimpliJutsuMotionTransfer.INPUT_TYPES()
    assert 'minimax_h3_motion_transfer_v1.0_ref2va.safetensors' in cn.SimpliJutsuMotionTransfer.DESCRIPTION + str(motion)


def test_not_available_without_comfyui():
    assert cn.available() is False


def finish(images, video, keep_sound=True):
    return run(cn.SimpliJutsuFinishClip, images=images, video=video, keep_sound=keep_sound)


def test_finish_cuts_to_the_clip_and_keeps_its_sound(fake_core):
    (result,) = finish(Frames(range(124), 480, 864), clip(frames=180, fps=30))
    assert result.images.shape == (120, 480, 864, 3) and result.images.ids == list(range(120))
    assert result.frame_rate == Fraction(24)
    assert result.audio['waveform'].shape == (1, 2, 5 * 48000) and result.audio['sample_rate'] == 48000


def test_finish_without_sound(fake_core):
    (result,) = finish(Frames(range(124), 480, 864), clip(), keep_sound=False)
    assert result.audio is None
    (result,) = finish(Frames(range(124), 480, 864), clip(seconds_of_sound=0))
    assert result.audio is None


def test_finish_short_clip(fake_core):
    (result,) = finish(Frames(range(124), 480, 864), clip(frames=10, fps=24, seconds_of_sound=1))
    assert result.images.shape[0] == 10
    assert result.audio['waveform'].shape[-1] == round(10 / 24 * 48000)


def test_finish_clip_registers():
    assert cn.NODE_CLASS_MAPPINGS['SimpliJutsuFinishClip'] is cn.SimpliJutsuFinishClip
    assert cn.NODE_DISPLAY_NAME_MAPPINGS['SimpliJutsuFinishClip'] == 'SimpliJutsu: Finish Clip'
    assert cn.SimpliJutsuFinishClip.RETURN_TYPES == ('VIDEO',) and cn.SimpliJutsuFinishClip.RETURN_NAMES == ('video',)
    assert cn.SimpliJutsuFinishClip.INPUT_TYPES()['required']['keep_sound'][1]['default'] is True


def test_prepare_clip_trims_to_one_pass_before_decoding():
    whole = clip(frames=900, fps=30)  # 30 s: decoding all of it would hold every frame in memory
    asked = []

    def as_trimmed(start_time=None, duration=None, strict_duration=True):
        asked.append((start_time, duration, strict_duration))
        return clip(frames=150, fps=30)

    whole.as_trimmed = as_trimmed
    whole.get_components = lambda: pytest.fail('decoded the whole clip')
    prepared = cn.prepare_clip(whole)
    assert asked == [(0, 5, False)]
    assert prepared.frame_count == 120


def test_prepare_clip_uses_the_clip_when_it_cannot_be_trimmed():
    short = clip(frames=48, fps=24)
    short.as_trimmed = lambda **kw: None  # ComfyUI answers None for a clip shorter than the cut
    assert cn.prepare_clip(short).frame_count == 48


def test_second_view_only_on_cards_that_take_two_pictures():
    assert 'second_view' in cn.SimpliJutsuSwapPerson.INPUT_TYPES()['optional']
    assert 'second_view' in cn.SimpliJutsuSwapThing.INPUT_TYPES()['optional']
    assert 'second_view' not in cn.SimpliJutsuMotionTransfer.INPUT_TYPES()['optional']
