// The oldest SimpliGen and ComfyUI SimpliJutsu runs on, and the one comparison both
// hosts use. A version that cannot be read is "unknown", never "too old": older
// SimpliGen builds may not report one, and a notice for a guess would only worry people.

export const MIN_SIMPLIGEN = '1.103.0';
export const MIN_COMFYUI = '0.42.0';

const READABLE = /^v?(\d+)\.(\d+)\.(\d+)(?:-.*)?$/;

const parts = (version) => {
  const m = READABLE.exec(String(version ?? '').trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};

/**
 * @param {string|null|undefined} version  `x.y.z`, with an optional leading `v` and a `-suffix` that is ignored
 * @param {string} min                     `x.y.z`
 * @returns {boolean|null} true when version >= min, null when `version` is not readable
 */
export function versionAtLeast(version, min) {
  const have = parts(version);
  const need = parts(min);
  if (!have || !need) return null;
  for (let i = 0; i < 3; i += 1) {
    if (have[i] !== need[i]) return have[i] > need[i];
  }
  return true;
}
