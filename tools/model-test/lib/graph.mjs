// API-format ComfyUI graphs: an input that is [nodeId, outputIndex] is a link.

const isLink = (v) => Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && Number.isInteger(v[1]);

/** The nodes the given output nodes need, following links back; everything else dropped. */
export function prune(workflow, outputs) {
  const keep = new Set();
  const visit = (id) => {
    if (keep.has(id)) return;
    const node = workflow[id];
    if (!node) throw new Error(`node ${id} is linked but missing`);
    keep.add(id);
    for (const v of Object.values(node.inputs || {})) if (isLink(v)) visit(v[0]);
  };
  for (const o of outputs) visit(String(o));
  return Object.fromEntries(Object.entries(workflow).filter(([id]) => keep.has(id)));
}
