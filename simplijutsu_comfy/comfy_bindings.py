"""The only module that imports ComfyUI: it builds the roots from folder_paths and mounts the routes."""
from __future__ import annotations

from pathlib import Path

from .paths import Roots
from .routes import Deps, add_routes

REPO = Path(__file__).resolve().parent.parent


def register() -> None:
    import folder_paths  # ComfyUI's own module, present only inside ComfyUI
    from server import PromptServer

    roots = Roots(
        input_dir=Path(folder_paths.get_input_directory()),
        output_dir=Path(folder_paths.get_output_directory()),
        model_dirs=folder_paths.get_folder_paths,
    )
    add_routes(PromptServer.instance.routes, Deps(repo=REPO, roots=roots))
