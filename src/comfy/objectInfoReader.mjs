// ComfyUI's node classes, read once and shared: the recipes' check, the runs and the
// cut-outs all need the list, and /object_info is a large answer. The recipes refresh it
// (their check is when ComfyUI may have changed); everyone else reads what is kept.

/**
 * @param {() => Promise<Set<string>>} fetchClasses  createComfyApi's objectInfo
 * @returns {{read: () => Promise<Set<string>>, refresh: () => Promise<Set<string>>}}
 */
export function createObjectInfoReader(fetchClasses) {
  let kept = null;

  function ask() {
    const asking = Promise.resolve().then(fetchClasses);
    kept = asking;
    // A failed read is not kept: the next one asks ComfyUI again.
    asking.catch(() => { if (kept === asking) kept = null; });
    return asking;
  }

  return {
    read: () => kept ?? ask(),
    refresh: ask,
  };
}
