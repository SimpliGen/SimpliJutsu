"""SimpliJutsu as a ComfyUI custom node: it serves the studio page at /simplijutsu, ships the four
MiniMax H3 hand-off nodes a long run holds each part from the part before with, and the card nodes
(Swap a Person, Swap a Thing, Motion Transfer, Finish Clip) for wiring the cards into your own graphs."""
import logging

NODE_CLASS_MAPPINGS = {}
NODE_DISPLAY_NAME_MAPPINGS = {}
# WEB_DIRECTORY is deliberately not set: the page is ours, not a ComfyUI frontend extension.
__all__ = ['NODE_CLASS_MAPPINGS', 'NODE_DISPLAY_NAME_MAPPINGS']

try:
    from .simplijutsu_nodes import h3_handoff

    NODE_CLASS_MAPPINGS.update(h3_handoff.NODE_CLASS_MAPPINGS)
    NODE_DISPLAY_NAME_MAPPINGS.update(h3_handoff.NODE_DISPLAY_NAME_MAPPINGS)
except Exception:  # without them a long run joins its parts as pictures, as before
    logging.getLogger(__name__).exception('SimpliJutsu could not load its hand-off nodes')

try:
    from .simplijutsu_nodes import card_nodes

    if card_nodes.available():
        NODE_CLASS_MAPPINGS.update(card_nodes.NODE_CLASS_MAPPINGS)
        NODE_DISPLAY_NAME_MAPPINGS.update(card_nodes.NODE_DISPLAY_NAME_MAPPINGS)
    else:
        logging.getLogger(__name__).warning(
            "SimpliJutsu card nodes need ComfyUI's MiniMax H3 nodes (ComfyUI v0.42.0 or later)")
except Exception:  # the studio page and the hand-off nodes work without them
    logging.getLogger(__name__).exception('SimpliJutsu could not load its card nodes')

try:
    from .simplijutsu_comfy import comfy_bindings

    comfy_bindings.register()
except Exception:  # a failure here must never stop ComfyUI from starting
    # With its traceback: an import error deep in a module says nothing on its own.
    logging.getLogger(__name__).exception('SimpliJutsu could not register its routes')
