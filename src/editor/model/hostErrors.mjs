// What the editor says after a host call failed. Pure.
import { BG_DOWNLOAD_FAILED, BG_FAILED, DROP_UNSUPPORTED } from '../hostContract.mjs';

// A run that could not cut its pictures out has a notice of its own, so the person knows
// what to change (switch it off) or that Run continues the download.
const BY_CODE = Object.freeze({
  [BG_FAILED]: 'removeBackgroundFailed',
  [BG_DOWNLOAD_FAILED]: 'removeBackgroundDownloadStopped',
});

/**
 * The notice to raise after a failed host call made while doing `kind` ('clipRead',
 * 'picture', 'runStart'), or null. A dropped file the host refused (DROP_UNSUPPORTED)
 * raises none: the host has already told the user how to choose the file instead. A
 * background removal code (BG_FAILED, BG_DOWNLOAD_FAILED) raises its own notice.
 * @param {string} kind
 * @param {unknown} err
 */
export function noticeAfterError(kind, err) {
  const code = err && typeof err === 'object' ? err.code : undefined;
  if (code === DROP_UNSUPPORTED) return null;
  return (typeof code === 'string' && Object.hasOwn(BY_CODE, code)) ? BY_CODE[code] : kind;
}
