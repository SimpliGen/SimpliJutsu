// What the page remembers of each run it started, so a reloaded page can pick the run
// up again (runs.mjs resume): the prompts it queued, whether it was a scene chain, and
// how it ended. One JSON object under one localStorage key, keyed by take id. A
// convenience, never the truth: ComfyUI's history and queue are, so a storage that
// cannot be read or written reads as no records and never throws.

import { browserStorage } from './storage.mjs';

export const RUNS_KEY = 'simplijutsu.runs';

/**
 * @typedef {Object} RunRecord
 * @property {string[]} promptIds        every prompt the run queued, in order
 * @property {boolean} chained           a scene chain (it needs the page that ran it)
 * @property {string} status             the RunState status last seen
 * @property {string} [resultHandle]     the take's file, once the run is done
 * @property {number} [startedAt]        when the run started (ms), for its elapsed time
 * @property {{code: string, message: string}} [error]  how a failed run failed
 */

/** @param {{storage?: {getItem: Function, setItem: Function}|null}} [deps]  default: localStorage */
export function createRunRecords({ storage = browserStorage('localStorage') } = {}) {
  function readAll() {
    try {
      const parsed = JSON.parse(storage?.getItem(RUNS_KEY) ?? 'null');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function writeAll(all) {
    try {
      storage?.setItem(RUNS_KEY, JSON.stringify(all));
    } catch { /* a full or refused storage: the run still goes, only a reload loses it */ }
  }

  return {
    /** @param {string} takeId @param {RunRecord} record  replaces the take's record */
    put(takeId, record) {
      const all = readAll();
      all[takeId] = { ...record };
      writeAll(all);
    },
    /** @returns {RunRecord|null} */
    get(takeId) {
      const record = readAll()[takeId];
      return record && typeof record === 'object' ? record : null;
    },
    drop(takeId) {
      const all = readAll();
      if (!(takeId in all)) return;
      delete all[takeId];
      writeAll(all);
    },
  };
}
