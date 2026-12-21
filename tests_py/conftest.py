import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parent.parent
if str(REPO) not in sys.path:
    sys.path.insert(0, str(REPO))
if str(Path(__file__).parent) not in sys.path:
    sys.path.insert(0, str(Path(__file__).parent))

from simplijutsu_comfy.paths import Roots  # noqa: E402


@pytest.fixture
def repo():
    return REPO


@pytest.fixture
def model_root(tmp_path):
    return tmp_path / 'models'


@pytest.fixture
def roots(tmp_path, model_root):
    input_dir = tmp_path / 'input'
    output_dir = tmp_path / 'output'
    input_dir.mkdir()
    output_dir.mkdir()
    model_root.mkdir()

    def model_dirs(folder):
        return [str(model_root / folder)]

    return Roots(input_dir=input_dir, output_dir=output_dir, model_dirs=model_dirs)
