// What the editor says after a host call failed. Pure.
import { DROP_UNSUPPORTED } from '../hostContract.mjs';

/**
 * The notice to raise after a failed host call made while doing `kind` ('clipRead',
 * 'picture'), or null. A dropped file the host refused (DROP_UNSUPPORTED) raises none:
 * the host has already told the user how to choose the file instead.
 * @param {string} kind
 * @param {unknown} err
 */
export function noticeAfterError(kind, err) {
  if (err && typeof err === 'object' && err.code === DROP_UNSUPPORTED) return null;
  return kind;
}
