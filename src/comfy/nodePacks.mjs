import { parseWorkflowTemplate } from '@simpligen/workflow-core';

// The node classes a standalone ComfyUI does not ship, and the node pack that provides
// each. A class a graph needs that is not here belongs to ComfyUI itself, so a missing
// one means ComfyUI is too old, not that a pack is absent.
export const NODE_PACKS = Object.freeze({
  'Power Lora Loader (rgthree)': 'rgthree-comfy',
  GetImageSizeAndCount: 'ComfyUI-KJNodes',
  VRAM_Debug: 'ComfyUI-KJNodes',
});

/**
 * The node classes a recipe's run needs: every class in its workflow template, plus
 * VRAM_Debug when the preset asks to free VRAM, since that node is added at render time.
 * @param {object} video  the preset's `video` block
 * @param {string} workflowText  the template as the pack ships it (not valid JSON until parsed)
 * @returns {string[]}
 */
export function requiredClasses(video, workflowText) {
  const graph = parseWorkflowTemplate(workflowText);
  const classes = new Set();
  for (const node of Object.values(graph ?? {})) {
    if (node && typeof node.class_type === 'string') classes.add(node.class_type);
  }
  if (video?.reclaimVramBeforeSampling || video?.reclaimVramBeforeDecode) classes.add('VRAM_Debug');
  return [...classes];
}
