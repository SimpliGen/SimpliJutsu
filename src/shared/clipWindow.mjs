// Whether a run's window of a clip is the whole clip, whatever host runs it. A run
// on part of a clip runs on a cut of that part; a window that covers the clip is
// sent as it is, so nothing is re-encoded to shave a rounding error.

/** A window this close to the clip's own length is the whole clip (no trim). */
export const WHOLE_CLIP_TOLERANCE_S = 0.05;

/**
 * Whether the run's window is shorter than the clip, so the run needs a cut.
 * @param {{start: number, seconds: number}} clip   the run's window of the clip
 * @param {unknown} probedSeconds  the clip's own length as probed; anything that is
 *   not a number reads as unknown, and an unknown length is cut
 */
export function needsTrim(clip, probedSeconds) {
  if (clip.start > 0) return true;
  return !(clip.seconds >= Number(probedSeconds) - WHOLE_CLIP_TOLERANCE_S);
}
