"""The cards' wording, read from the pack, for the card nodes.

The pack (`packs/simplijutsu-pack.json`) is the one place a card's sentence lives: the studio, the SimpliGen
plugin and these nodes all read it there. `card_prompt` fills the card's blank the way SimpliGen's
`SentenceTemplate` does (workflow-core `prompt/templates/sentence.ts`, with the switches of `runOptions.ts`),
so the same words give the same prompt in the node and in the studio. No torch, no ComfyUI.
"""
import functools
import json
import re
from pathlib import Path

PACK = Path(__file__).resolve().parent.parent / 'packs' / 'simplijutsu-pack.json'

CARDS = {'people': 'simplijutsu-people', 'things': 'simplijutsu-things', 'motion': 'simplijutsu-motion'}


@functools.lru_cache(maxsize=1)
def _pack():
    return json.loads(PACK.read_text(encoding='utf-8'))


def card_config(card):
    """The card's `video` settings from the pack."""
    preset_id = CARDS.get(card)
    if preset_id is None:
        raise ValueError(f'No SimpliJutsu card node for {card!r}')
    for preset in _pack().get('presets', []):
        if preset.get('id') == preset_id:
            return preset['video']
    raise ValueError(f'The pack has no preset {preset_id!r}')


def _longest_match(words, matches):
    found = [w.strip() for w in (words if isinstance(words, list) else []) if isinstance(w, str) and w.strip()]
    for word in sorted(found, key=len, reverse=True):
        if matches(word):
            return word
    return None


def _fill_blank(raw, drop_leading, drop_trailing, prefix):
    text = re.sub(r'[.\s]+$', '', str(raw or '').strip())
    lead = _longest_match(drop_leading, lambda w: re.match(rf'{re.escape(w)}\b', text, re.IGNORECASE))
    if lead:
        text = text[len(lead):].strip()
    tail = _longest_match(drop_trailing, lambda w: re.search(rf'\b{re.escape(w)}$', text, re.IGNORECASE))
    if tail:
        text = text[:len(text) - len(tail)].strip()
    prefix_words = prefix.strip().split()
    prefix_last = prefix_words[-1].lower() if prefix_words else ''
    words = text.split()
    if prefix_last and len(words) > 1 and words[0].lower() == prefix_last:
        text = ' '.join(words[1:])
    return text


def card_prompt(card, words, switches=None):
    """The card's sentence around the user's words, or '' when no words remain."""
    config = card_config(card)
    prefix = config.get('promptPrefix') if isinstance(config.get('promptPrefix'), str) else ''
    suffix = config.get('promptSuffix') if isinstance(config.get('promptSuffix'), str) else ''
    for switch_id, sentence in (config.get('promptSwitches') or {}).items():
        if (switches or {}).get(switch_id) is True and isinstance(sentence, str):
            suffix += sentence
    text = _fill_blank(words, config.get('promptDropLeading'), config.get('promptDropTrailing'), prefix)
    return f'{prefix}{text}{suffix}' if text else ''


def size_labels(card):
    return [option['label'] for option in card_config(card).get('resolutionOptions', [])]


def picture_slots(card):
    """How many pictures the card takes (its acceptsReferenceImages.max)."""
    return int((card_config(card).get('acceptsReferenceImages') or {}).get('max', 1))


def default_size(card):
    labels = size_labels(card)
    tier = card_config(card).get('defaultResolutionTier', 0)
    return labels[tier] if isinstance(tier, int) and 0 <= tier < len(labels) else labels[0]


def single_pass_limits():
    """(max seconds of one pass, reference frame rate), the same for every card node."""
    limits = set()
    for card in CARDS:
        config = card_config(card)
        limits.add(((config.get('sceneChain') or {}).get('maxSinglePassSeconds'), config.get('referenceVideoFps')))
    if len(limits) != 1:
        raise ValueError(f'The card nodes disagree on their single pass limits: {sorted(limits)}')
    return limits.pop()
