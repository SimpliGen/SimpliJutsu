// When the models area says "install done" in the editor's live region. Pure: the
// caller keeps `watch` between readiness reads and speaks when `announce` is true.
//
// It speaks only when THIS preset was known not ready and is now ready (an install
// finishing, here or from another surface). A first read that is already ready says
// nothing, and so does switching to another mode's preset that happens to be ready:
// the watch belongs to one preset and starts over when the preset changes.

export const INSTALL_WATCH_START = Object.freeze({ presetId: null, wasNotReady: false });

/**
 * @param {{presetId: string|null, wasNotReady: boolean}} watch
 * @param {{presetId: string|null, known: boolean, ready: boolean}} read
 *   known: readiness has an answer for the preset (not missing, not checking)
 * @returns {{watch: {presetId: string|null, wasNotReady: boolean}, announce: boolean}}
 */
export function installAnnouncement(watch, { presetId, known, ready }) {
  const mine = watch?.presetId === presetId ? watch : { presetId: presetId ?? null, wasNotReady: false };
  if (!presetId || !known) return { watch: mine, announce: false };
  if (!ready) return { watch: { presetId, wasNotReady: true }, announce: false };
  return { watch: { presetId, wasNotReady: false }, announce: mine.wasNotReady };
}
