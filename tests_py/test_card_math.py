import ast
import operator
import re
from fractions import Fraction
from pathlib import Path

import pytest

from simplijutsu_nodes import card_math as cm

REPO = Path(__file__).resolve().parent.parent


# The workflows' ComfyMathExpression strings, computed here so the Python math is checked against
# exactly what the studio's workflows compute. A small evaluator, not eval(): numbers, the inputs
# a to e, + - * / // % and min/max, which is all these expressions use; anything else fails the test.
_OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv,
        ast.FloorDiv: operator.floordiv, ast.Mod: operator.mod}
_CALLS = {'min': min, 'max': max}


def _calc(expr, **values):
    def walk(node):
        if isinstance(node, ast.Expression):
            return walk(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
            return node.value
        if isinstance(node, ast.Name) and node.id in values:
            return values[node.id]
        if isinstance(node, ast.BinOp) and type(node.op) in _OPS:
            return _OPS[type(node.op)](walk(node.left), walk(node.right))
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
            return -walk(node.operand)
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in _CALLS and not node.keywords:
            return _CALLS[node.func.id](*(walk(a) for a in node.args))
        raise ValueError('unexpected in a workflow expression: %s' % ast.dump(node))
    return walk(ast.parse(expr, mode='eval'))


def test_calc_reads_what_the_workflows_write():
    assert _calc('min(362, max(124, a + (17 - (a - 5) % 17) % 17))', a=120) == 124
    assert _calc('max(0.01, min(a * b, c * d) / 1000000)', a=1920, b=1080, c=864, d=480) == 864 * 480 / 1000000
    with pytest.raises(ValueError):
        _calc('__import__("os")')


def _expression(card, node):
    text = (REPO / 'workflows' / f'video_simplijutsu_{card}.json').read_text(encoding='utf-8')
    block = text[text.index(f'"{node}": {{'):]
    return re.search(r'"expression": "([^"]*)"', block).group(1)


def test_snap_length_matches_every_cards_workflow():
    for card in ('people', 'things', 'motion'):
        expr = _expression(card, 'h3_length')
        for a in range(0, 400):
            assert cm.snap_length(a) == _calc(expr, a=a), (card, a)


def test_ref_frames_matches_every_cards_pad_nodes():
    # The pad nodes take the clip's first a - 1 frames, then its last frame again; ComfyUI then keeps
    # the first `length` frames of what reaches it. That has to be exactly ref_frames, cut the same way.
    for card in ('people', 'things', 'motion'):
        head = _expression(card, 'sgopt_ref_video_1__pad_head_frames')
        last = _expression(card, 'sgopt_ref_video_1__pad_last_index')
        copies = _expression(card, 'sgopt_ref_video_1__pad_copies')
        for a in range(1, 400):
            b = cm.snap_length(a)
            n = _calc(head, a=a)
            built = list(range(n)) + [_calc(last, a=a)] * _calc(copies, a=a, b=b)
            assert built[:b] == cm.ref_frames(a)[:b], (card, a)


def test_ref_frames_holds_the_clip_whole_on_the_grid():
    assert cm.ref_frames(120) == list(range(120)) + [119] * 4  # a 5 s clip: 124, not cut to 107
    assert cm.ref_frames(124) == list(range(124))
    assert cm.ref_frames(141) == list(range(141))
    assert cm.ref_frames(140) == list(range(140)) + [139]
    assert cm.ref_frames(24)[-1] == 23 and len(cm.ref_frames(24)) == 124
    assert cm.ref_frames(400) == list(range(400))  # past the longest take ComfyUI keeps the first 362


def test_ref_megapixels_matches_the_workflow():
    for card, node in (('people', 'sgopt_ref_video_1__mp'), ('people', 'sgopt_ref_image_1__mp'),
                       ('motion', 'sgopt_ref_image_1__mp')):
        expr = _expression(card, node)
        for w, h, ow, oh in [(1920, 1080, 864, 480), (320, 240, 864, 480), (1, 1, 640, 640)]:
            assert cm.ref_megapixels(w, h, ow, oh) == _calc(
                expr, a=w, b=h, c=ow, d=oh, e=1), (card, node)


def test_output_size_picks_the_clips_aspect():
    assert cm.output_size('people', '480p', 1920, 1080) == (864, 480)
    assert cm.output_size('people', '480p', 1080, 1920) == (480, 864)
    assert cm.output_size('people', '480p', 1000, 1000) == (640, 640)
    assert cm.output_size('people', '480p', 2560, 1080) == (992, 416)
    assert cm.output_size('people', '480p', 2000, 1000) == (864, 480)  # exactly 2:1 is not 21:9
    assert cm.output_size('motion', '672p', 1440, 1080) == (1056, 800)


def test_output_size_rejects_an_unknown_size():
    with pytest.raises(ValueError):
        cm.output_size('people', '4k', 1920, 1080)


def test_nearest_aspect_matches_the_studio():
    keys = ['1:1', '16:9', '9:16', '4:3', '3:4', '21:9']
    assert cm.nearest_aspect(1920, 1080, keys) == '16:9'
    assert cm.nearest_aspect(1440, 1080, keys) == '4:3'
    assert cm.nearest_aspect(2560, 1080, keys) == '21:9'
    assert cm.nearest_aspect(100, 100, []) is None


def test_resample_to_24_fps():
    assert cm.resample_indices(120, 24, 24, 5) == list(range(120))
    thirty = cm.resample_indices(300, 30, 24, 5)
    assert thirty[:5] == [0, 1, 3, 4, 5] and len(thirty) == 120
    assert len(cm.resample_indices(600, 60, 24, 5)) == 120   # a 10 s clip is cut to 5 s
    assert len(cm.resample_indices(10, 24, 24, 5)) == 10      # a very short clip keeps its frames
    assert len(cm.resample_indices(1, 24, 24, 5)) == 1
    assert cm.resample_indices(90, 0, 24, 5) == cm.resample_indices(90, 30, 24, 5)
    assert cm.resample_indices(90, None, 24, 5) == cm.resample_indices(90, 30, 24, 5)
    assert cm.resample_indices(300, Fraction(30000, 1001), 24, 5) == cm.resample_indices(300, 29.97002997002997, 24, 5)
    assert max(cm.resample_indices(50, 60, 24, 5)) <= 49


def test_resample_an_empty_clip_raises():
    with pytest.raises(ValueError):
        cm.resample_indices(0, 24, 24, 5)


def test_a_rate_of_one_is_read_as_unknown():
    # ComfyUI reports Fraction(1) when a file carries no frame rate.
    assert cm.source_rate(Fraction(1)) == 30.0
    assert cm.resample_indices(150, Fraction(1), 24, 5) == cm.resample_indices(150, 30, 24, 5)
