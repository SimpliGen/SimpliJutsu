import { parseWorkflowTemplate } from '@simpligen/workflow-core';

// The node classes a standalone ComfyUI does not ship, and the node pack that provides
// each. A class a graph needs that is not here belongs to ComfyUI itself, so a missing
// one means ComfyUI is too old, not that a pack is absent.
export const NODE_PACKS = Object.freeze({
  'Power Lora Loader (rgthree)': 'rgthree-comfy',
  GetImageSizeAndCount: 'ComfyUI-KJNodes',
});

/**
 * The node classes a recipe's run needs: every class in its workflow template. VRAM_Debug
 * is not one: the run preparation adds it only when ComfyUI has the node, so a preset
 * that asks to free VRAM still runs without ComfyUI-KJNodes.
 * @param {object} video  the preset's `video` block (unused today, kept for the callers' shape)
 * @param {string} workflowText  the template as the pack ships it (not valid JSON until parsed)
 * @returns {string[]}
 */
export function requiredClasses(_video, workflowText) {
  const graph = parseWorkflowTemplate(workflowText);
  const classes = new Set();
  for (const node of Object.values(graph ?? {})) {
    if (node && typeof node.class_type === 'string') classes.add(node.class_type);
  }
  return [...classes];
}
