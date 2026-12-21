"""SimpliJutsu as a ComfyUI custom node: no nodes of its own, it serves the studio page at /simplijutsu."""
import logging

NODE_CLASS_MAPPINGS = {}
NODE_DISPLAY_NAME_MAPPINGS = {}
# WEB_DIRECTORY is deliberately not set: the page is ours, not a ComfyUI frontend extension.
__all__ = ['NODE_CLASS_MAPPINGS', 'NODE_DISPLAY_NAME_MAPPINGS']

try:
    from .simplijutsu_comfy import comfy_bindings

    comfy_bindings.register()
except Exception:  # a failure here must never stop ComfyUI from starting
    # With its traceback: an import error deep in a module says nothing on its own.
    logging.getLogger(__name__).exception('SimpliJutsu could not register its routes')
