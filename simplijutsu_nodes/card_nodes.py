"""SimpliJutsu's cards as ComfyUI nodes: Swap a Person, Swap a Thing and Motion Transfer, and Finish Clip.

Each node does only SimpliJutsu's part of a card: the card's sentence around the user's words, the clip
brought to one pass at the reference frame rate, the sizes and the frame count. The user brings everything
else from ComfyUI's own nodes (the model, text encoder and VAE loaders, LoRAs, guider, sampler and decode),
so they can pick any model they want. The conditioning itself is ComfyUI's own `MiniMaxH3ReferenceToVideo`
(and `MiniMaxH3AddGuide` for Motion Transfer), reached through `core()`, which the tests replace.

This module imports without torch or ComfyUI; everything ComfyUI is inside `core()`.
"""
from dataclasses import dataclass
from fractions import Fraction
import functools

from . import card_math
from . import card_text

MOTION_LORA = 'minimax_h3_motion_transfer_v1.0_ref2va.safetensors'


def _result(output):
    """The outputs of a ComfyUI node call, whether it returns an io.NodeOutput or a tuple."""
    return tuple(output.args) if hasattr(output, 'args') else tuple(output)


class _ComfyCore:
    """ComfyUI's own nodes, the only way the card nodes reach ComfyUI."""

    def __init__(self):
        from comfy_extras import nodes_minimax_h3, nodes_post_processing
        from comfy_api.latest import InputImpl, Types

        self._h3 = nodes_minimax_h3
        self._post = nodes_post_processing
        self._input_impl = InputImpl
        self._types = Types

    def reference_to_video(self, **kw):
        positive, latent = _result(self._h3.MiniMaxH3ReferenceToVideo.execute(**kw))[:2]
        return positive, latent

    def add_guide(self, **kw):
        return _result(self._h3.MiniMaxH3AddGuide.execute(**kw))[0]

    def scale_to_total_pixels(self, image, megapixels):
        return _result(self._post.ImageScaleToTotalPixels.execute(
            image=image, upscale_method='lanczos', megapixels=megapixels, resolution_steps=1))[0]

    def video_from_components(self, images, audio, frame_rate):
        return self._input_impl.VideoFromComponents(
            self._types.VideoComponents(images=images, audio=audio, frame_rate=frame_rate))


@functools.lru_cache(maxsize=1)
def core():
    return _ComfyCore()


def available():
    """True only when this ComfyUI has MiniMax H3's own nodes, which the card nodes condition with."""
    try:
        from comfy_extras import nodes_minimax_h3
    except Exception:
        return False
    return all(hasattr(nodes_minimax_h3, name) for name in ('MiniMaxH3ReferenceToVideo', 'MiniMaxH3AddGuide'))


@dataclass
class PreparedClip:
    frames: object        # IMAGE batch at the reference frame rate
    frame_count: int
    audio: object         # AUDIO trimmed to the frames, or None
    width: int
    height: int


def prepare_clip(video):
    """The clip as one pass sees it: at most the first 5 seconds, at 24 fps, with its own sound cut to match."""
    max_seconds, fps = card_text.single_pass_limits()
    # Cut to one pass before decoding: get_components() holds every frame it decodes in memory, so a
    # long clip decoded whole would need tens of GB. The card workflows trim first the same way.
    trim = getattr(video, 'as_trimmed', None)
    trimmed = trim(start_time=0, duration=max_seconds, strict_duration=False) if trim else None
    components = (trimmed or video).get_components()
    images = components.images
    indices = card_math.resample_indices(int(images.shape[0]), components.frame_rate, fps, max_seconds)
    frames = images[indices]
    audio = components.audio
    if audio is not None:
        rate = int(audio['sample_rate'])
        samples = round(len(indices) / fps * rate)
        audio = {**audio, 'waveform': audio['waveform'][..., :samples]}
    return PreparedClip(frames=frames, frame_count=len(indices), audio=audio,
                        width=int(frames.shape[2]), height=int(frames.shape[1]))


def _held(prepared):
    """The clip's frames held on the last one up to the generated length (card_math.ref_frames)."""
    return prepared.frames[card_math.ref_frames(prepared.frame_count)]


def _scaled(image, out_w, out_h):
    return core().scale_to_total_pixels(
        image, card_math.ref_megapixels(int(image.shape[2]), int(image.shape[1]), out_w, out_h))


class _CardNode:
    CARD = ''
    WORDS = ''
    WORDS_TOOLTIP = ''
    NAME = ''
    PICTURE_TOOLTIP = ''
    VIDEO_TOOLTIP = ''
    GREEN_SCREEN = False

    RETURN_TYPES = ('CONDITIONING', 'LATENT', 'STRING')
    RETURN_NAMES = ('positive', 'latent', 'prompt')
    OUTPUT_TOOLTIPS = (
        'Wire into your guider (BasicGuider) with your MiniMax H3 model.',
        'Wire into your sampler as its latent.',
        'The prompt the card built, to see or reuse.',
    )
    FUNCTION = 'run'
    CATEGORY = 'SimpliJutsu'

    @classmethod
    def INPUT_TYPES(cls):
        config = card_text.card_config(cls.CARD)
        required = {
            'clip': ('CLIP', {'tooltip': f"Your MiniMax H3 text encoder from a CLIPLoader (type minimax). "
                                         f"Suggested: {config['clip']}"}),
            'vae': ('VAE', {'tooltip': f"Your MiniMax H3 video VAE. Suggested: {config['vae']}"}),
            'audio_vae': ('VAE', {'tooltip': f"Your MiniMax H3 audio VAE. Suggested: {config['audio_vae']}"}),
            'video': ('VIDEO', {'tooltip': cls.VIDEO_TOOLTIP + ' One pass uses at most the first 5 seconds, '
                                           'brought to 24 fps. Wire the same clip into SimpliJutsu: Finish Clip.'}),
            'picture': ('IMAGE', {'tooltip': cls.PICTURE_TOOLTIP + ' Used as given: the SimpliJutsu studio cuts '
                                             'the background out onto light grey first, so wire a background '
                                             'removal node before this one to do the same.'}),
            cls.WORDS: ('STRING', {'multiline': True, 'default': '', 'tooltip': cls.WORDS_TOOLTIP}),
            'size': (card_text.size_labels(cls.CARD), {
                'default': card_text.default_size(cls.CARD),
                'tooltip': "The output size. The shape (wide, tall or square) follows the clip."}),
        }
        optional = {}
        if card_text.picture_slots(cls.CARD) >= 2:
            optional['second_view'] = ('IMAGE', {'tooltip': 'Optional: a second picture of the same '
                                                            'subject, from another side.'})
        if cls.GREEN_SCREEN:
            optional['green_screen'] = ('BOOLEAN', {'default': False, 'tooltip': 'Keep a plain green '
                                                                                 'background in the result.'})
        return {'required': required, 'optional': optional}

    def run(self, clip, vae, audio_vae, video, picture, size, second_view=None, green_screen=False, **words):
        text = words.get(self.WORDS, '')
        prompt = card_text.card_prompt(self.CARD, text, {'greenScreen': bool(green_screen)})
        if not prompt:
            raise ValueError(f'{self.NAME} needs {self.WORDS_TOOLTIP[0].lower()}{self.WORDS_TOOLTIP[1:]} '
                             f'(the {self.WORDS} input)')
        prepared = prepare_clip(video)
        width, height = card_math.output_size(self.CARD, size, prepared.width, prepared.height)
        ref_images = {'ref_image_0': _scaled(picture, width, height)}
        if second_view is not None:
            ref_images['ref_image_1'] = _scaled(second_view, width, height)
        kw = dict(clip=clip, prompt=prompt, width=width, height=height,
                  length=card_math.snap_length(prepared.frame_count), ref_image_size='match',
                  vae=vae, audio_vae=audio_vae, ref_images=ref_images)
        kw.update(self.clip_inputs(prepared, width, height))
        positive, latent = core().reference_to_video(**kw)
        positive = self.guide(positive, latent, prepared, vae, audio_vae)
        return positive, latent, prompt

    def clip_inputs(self, prepared, width, height):
        """The clip as a reference video, with its own sound (People and Things)."""
        kw = {'ref_videos': {'ref_video_0': _scaled(_held(prepared), width, height)}}
        if prepared.audio is not None:
            kw['ref_video_audios'] = {'ref_video_audio_0': prepared.audio}
        return kw

    def guide(self, positive, latent, prepared, vae, audio_vae):
        return positive


class SimpliJutsuSwapPerson(_CardNode):
    CARD = 'people'
    NAME = 'Swap a Person'
    WORDS = 'who'
    WORDS_TOOLTIP = 'Who to replace, for example: the woman in the green jacket'
    VIDEO_TOOLTIP = 'The clip with the person to replace.'
    PICTURE_TOOLTIP = 'The character to put in.'
    GREEN_SCREEN = True
    DESCRIPTION = ('Puts the character in the picture into the clip, in place of the person you name. '
                   'Bring your own MiniMax H3 loaders, LoRAs and sampler; then decode and wire the frames '
                   'into SimpliJutsu: Finish Clip.')


class SimpliJutsuSwapThing(_CardNode):
    CARD = 'things'
    NAME = 'Swap a Thing'
    WORDS = 'what'
    WORDS_TOOLTIP = 'What to replace, for example: the white mug on the table'
    VIDEO_TOOLTIP = 'The clip with the thing to replace.'
    PICTURE_TOOLTIP = 'The new thing.'
    DESCRIPTION = ('Turns the thing you name in the clip into the thing in the picture, with the same motion. '
                   'Bring your own MiniMax H3 loaders, LoRAs and sampler; then decode and wire the frames '
                   'into SimpliJutsu: Finish Clip.')


class SimpliJutsuMotionTransfer(_CardNode):
    CARD = 'motion'
    NAME = 'Motion Transfer'
    WORDS = 'scene'
    WORDS_TOOLTIP = 'Where they are and what it looks like, for example: walks down an old cobbled street'
    VIDEO_TOOLTIP = 'The guide clip whose moves are copied.'
    PICTURE_TOOLTIP = 'The character who moves.'
    DESCRIPTION = ('Brings the character in the picture to life with the moves of the guide clip. Load the '
                   f'motion transfer LoRA ({MOTION_LORA}) on your MiniMax H3 model; then decode and wire the '
                   'frames into SimpliJutsu: Finish Clip.')

    def clip_inputs(self, prepared, width, height):
        return {}

    def guide(self, positive, latent, prepared, vae, audio_vae):
        # The guide clip anchors the moves frame by frame, unscaled, as h3_motion_guide does in the card.
        return core().add_guide(positive=positive, latent=latent, frame_idx=0, vae=vae, audio_vae=audio_vae,
                                image=_held(prepared), audio=prepared.audio)


class SimpliJutsuFinishClip:
    """The decoded frames as the finished clip: cut to the source's length, at 24 fps, with its own sound."""

    @classmethod
    def INPUT_TYPES(cls):
        return {'required': {
            'images': ('IMAGE', {'tooltip': 'The decoded frames (VAE Decode after your sampler).'}),
            'video': ('VIDEO', {'tooltip': 'The same clip you gave the card node.'}),
            'keep_sound': ('BOOLEAN', {'default': True, 'tooltip': "Put the clip's own sound back on the result."}),
        }}

    RETURN_TYPES = ('VIDEO',)
    RETURN_NAMES = ('video',)
    OUTPUT_TOOLTIPS = ('The finished clip at 24 fps, for Save Video or any other video node.',)
    FUNCTION = 'run'
    CATEGORY = 'SimpliJutsu'
    DESCRIPTION = ("Cuts a card's decoded frames back to the clip's own length (the model makes a few frames "
                   "more), at 24 fps, and puts the clip's sound back.")

    def run(self, images, video, keep_sound=True):
        prepared = prepare_clip(video)
        fps = card_text.single_pass_limits()[1]
        audio = prepared.audio if keep_sound else None
        return (core().video_from_components(images[:prepared.frame_count], audio, Fraction(fps)),)


NODE_CLASS_MAPPINGS = {
    'SimpliJutsuSwapPerson': SimpliJutsuSwapPerson,
    'SimpliJutsuSwapThing': SimpliJutsuSwapThing,
    'SimpliJutsuMotionTransfer': SimpliJutsuMotionTransfer,
    'SimpliJutsuFinishClip': SimpliJutsuFinishClip,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    'SimpliJutsuSwapPerson': 'SimpliJutsu: Swap a Person',
    'SimpliJutsuSwapThing': 'SimpliJutsu: Swap a Thing',
    'SimpliJutsuMotionTransfer': 'SimpliJutsu: Motion Transfer',
    'SimpliJutsuFinishClip': 'SimpliJutsu: Finish Clip',
}

__all__ = ['NODE_CLASS_MAPPINGS', 'NODE_DISPLAY_NAME_MAPPINGS', 'available', 'core', 'prepare_clip']
