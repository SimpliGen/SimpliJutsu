"""SimpliJutsu as a ComfyUI custom node: no nodes of its own, it serves the studio page at /simplijutsu."""
import logging

NODE_CLASS_MAPPINGS = {}
NODE_DISPLAY_NAME_MAPPINGS = {}
# WEB_DIRECTORY is deliberately not set: the page is ours, not a ComfyUI frontend extension.
__all__ = ['NODE_CLASS_MAPPINGS', 'NODE_DISPLAY_NAME_MAPPINGS']

try:
    from .simplijutsu_comfy import comfy_bindings

    comfy_bindings.register()
except Exception as error:  # a failure here must never stop ComfyUI from starting
    logging.getLogger(__name__).warning('SimpliJutsu could not register its routes: %s', error)
