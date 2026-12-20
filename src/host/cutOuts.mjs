// Cut-outs before a swap. A character picture's own backdrop leaks into the people swap
// (measured 2026-12-20) and the same picture cut out on light grey does not, so a run
// can have SimpliGen cut its pictures out first (media.removeBackground). This module
// holds the background removal model's state as an external store (getState and
// subscribe, for useSyncExternalStore), starts the model's download from the Run click,
// and cuts the pictures, keeping each cut-out by its source handle so a picture is cut
// once. A handle can name a file that changes in place (a character's sheet is redrawn
// at the same path when its look changes), so a kept cut-out is used only while the
// source's content is still what was cut. Every call goes through `sg`, so it runs
// under `node --test` with a fake.

import { BG_DOWNLOAD_FAILED, BG_FAILED } from '../editor/hostContract.mjs';

/** The storage key of the cut-outs kept: `{ [sourceHandle]: { handle, at, identity } }`. */
export const CACHE_KEY = 'cutOuts';
/**
 * The key a cut-out of a source that has since changed is kept under. It is not deleted
 * at once (a queued job may still name it): it ages out with the rest of the cache.
 */
const RETIRED = 'retired:';
/** The most cut-outs kept; the oldest beyond this are given back. */
export const CACHE_LIMIT = 50;

/**
 * How long to wait before a cut SimpliGen answered busy is asked once more. Busy means
 * another media call of this plugin is running (a filmstrip or a probe of a clip just
 * loaded), which ends in moments.
 */
export const BUSY_RETRY_MS = 1500;
/** The share of the older cut-outs given back when the plugin's file area is full. */
const FULL_GIVE_BACK_SHARE = 0.5;

/** What a SimpliGen without background removal answers: then it is not offered, for good. */
const NOT_OFFERED = new Set(['unknown_method', 'permission_denied']);

const INITIAL = Object.freeze({ offered: false, installed: false, bytes: null, progress: null });

/** A host error the editor maps to a sentence by its code, like runs.mjs's. */
function codedError(code, message, cause) {
  const err = new Error(message);
  err.code = code;
  if (cause !== undefined) err.cause = cause;
  return err;
}

/** The default way to read the page's own file: an sg-plugin url is same origin. */
async function readOwnFile(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`The file could not be read (${res.status})`);
  return res.arrayBuffer();
}

const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');

const cutFailed = (cause) => codedError(BG_FAILED, 'The background could not be removed', cause);
const downloadFailed = (cause) => codedError(BG_DOWNLOAD_FAILED, 'The background removal download stopped', cause);

/** The model state SimpliGen reports, as the editor reads it. */
function stateOf(view) {
  return Object.freeze({
    offered: true,
    installed: view.installed === true,
    bytes: Number.isFinite(view.bytes) && view.bytes > 0 ? view.bytes : null,
    // The share done, 0 to 1, while the download runs; null otherwise.
    progress: view.downloading === true && Number.isFinite(view.progress) ? view.progress : null,
  });
}

const sameState = (a, b) => a.offered === b.offered && a.installed === b.installed && a.bytes === b.bytes && a.progress === b.progress;

/** The kept cut-outs as read from storage; anything else there is ignored. */
function cacheOf(value) {
  const cache = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return cache;
  for (const [source, entry] of Object.entries(value)) {
    if (typeof entry?.handle === 'string' && entry.handle && Number.isFinite(entry.at)) {
      cache[source] = { handle: entry.handle, at: entry.at, identity: typeof entry.identity === 'string' ? entry.identity : null };
    }
  }
  return cache;
}

/**
 * @param {object} deps
 * @param {object} deps.sg          the toolkit's `simpligen` object
 * @param {() => number} [deps.now]  the time a cut-out was last used
 * @param {(url: string) => Promise<ArrayBuffer>} [deps.readFile]  reads a file this page holds, by its url
 * @param {(ms: number) => Promise<void>} [deps.wait]  waits before a busy cut is asked again
 * @returns {{
 *   getState: () => {offered: boolean, installed: boolean, bytes: number|null, progress: number|null},
 *   subscribe: (fn: () => void) => () => void,
 *   startInstallIfNeeded: () => Promise<void>,
 *   prepare: (handles: string[]) => Promise<string[]>,
 *   dispose: () => void,
 * }}
 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createCutOuts({ sg, now = () => Date.now(), readFile = readOwnFile, wait = sleep }) {
  let state = INITIAL;
  /** 'unread', 'asking', 'known', or 'refused' (an older SimpliGen: not offered, for good). */
  let asked = 'unread';
  let unsubscribe = null;
  let disposed = false;
  /** The download this page started and waits on: { promise, resolve, reject, answered, seenRunning }. */
  let install = null;
  /** Cuts run one after another: SimpliGen now queues media calls, but an older one answers busy to a second. */
  let queue = Promise.resolve();
  const listeners = new Set();

  const notify = () => { for (const fn of [...listeners]) fn(); };

  function apply(view) {
    if (disposed || asked === 'refused' || !view || typeof view !== 'object') return;
    const next = stateOf(view);
    if (sameState(state, next)) return;
    state = next;
    notify();
  }

  function finishInstall(pending, err) {
    if (install !== pending) return;
    install = null;
    if (err) pending.reject(err);
    else pending.resolve();
  }

  // SimpliGen tells only a plugin that asked about the model, so the event is heard from
  // the first read on. A download this page started ends here: installed, or stopped.
  // A stop counts once the download was seen running or SimpliGen answered the start, so
  // a state announced before the start cannot end it.
  function onModel(view) {
    apply(view);
    const pending = install;
    if (!pending || !view || typeof view !== 'object') return;
    if (view.installed === true) finishInstall(pending, null);
    else if (view.downloading === true) pending.seenRunning = true;
    else if (pending.answered || pending.seenRunning) finishInstall(pending, downloadFailed());
  }

  function listen() {
    if (!unsubscribe && !disposed) unsubscribe = sg.on('media.backgroundModel', onModel);
  }

  function stopListening() {
    try { unsubscribe?.(); } catch { /* ignore */ }
    unsubscribe = null;
  }

  /** Ask SimpliGen about the model once. Another failure than NOT_OFFERED is asked again on a later read. */
  function read() {
    if (asked !== 'unread' || disposed) return;
    // A toolkit from before background removal has no such call at all.
    if (typeof sg.media?.removeBackgroundModel !== 'function') {
      asked = 'refused';
      return;
    }
    asked = 'asking';
    listen();
    Promise.resolve()
      .then(() => sg.media.removeBackgroundModel())
      .then((view) => {
        if (disposed) return;
        asked = 'known';
        apply(view);
      }, (err) => {
        if (disposed) return;
        if (NOT_OFFERED.has(err?.code)) {
          asked = 'refused';
          stopListening();
        } else {
          asked = 'unread';
        }
      });
  }

  /**
   * Whether SimpliGen still holds the file. Only not_found is gone (the plugin deleted
   * it, or storage was cleared); another error says nothing about the file.
   */
  async function stillThere(handle) {
    try {
      await sg.files.info({ handle });
      return true;
    } catch (err) {
      return err?.code !== 'not_found';
    }
  }

  /**
   * What the source holds now: the SHA-256 of its content, or its size when the content
   * cannot be read (a size alone can match a redrawn picture, so content comes first).
   * Null when neither is known: then no kept cut-out is used for it.
   */
  async function identityOf(source) {
    let info;
    try {
      info = await sg.files.info({ handle: source });
    } catch {
      return null;
    }
    if (typeof info?.url === 'string' && info.url) {
      try {
        return `sha256:${hex(await globalThis.crypto.subtle.digest('SHA-256', await readFile(info.url)))}`;
      } catch { /* the size below */ }
    }
    return Number.isFinite(info?.bytes) ? `bytes:${info.bytes}` : null;
  }

  /** The kept cut-outs, or null when storage could not be read (then nothing is written over it). */
  async function readCache() {
    try {
      return cacheOf(await sg.storage.get({ key: CACHE_KEY }));
    } catch {
      return null;
    }
  }

  async function writeCache(cache) {
    try {
      await sg.storage.set({ key: CACHE_KEY, value: cache });
    } catch { /* a convenience only */ }
  }

  /** Keep the newest CACHE_LIMIT; the handles of the rest, oldest first. */
  function trimCache(cache) {
    const byAge = Object.entries(cache).sort((a, b) => b[1].at - a[1].at);
    const dropped = byAge.slice(CACHE_LIMIT).reverse();
    for (const [source] of dropped) delete cache[source];
    return dropped.map(([, entry]) => entry.handle);
  }

  /** Give cut-outs' room back, one call at a time; one that is already gone is fine. */
  async function giveBack(handles) {
    for (const handle of handles) {
      try {
        await sg.media.delete({ handle });
      } catch { /* gone already, or a leftover file nothing shows */ }
    }
  }

  /**
   * The model file went missing after it was installed: the state says not installed
   * (so the next Run starts the download) and the next read asks SimpliGen again.
   */
  function modelWentMissing() {
    if (asked === 'refused' || disposed) return;
    asked = 'unread';
    if (state.installed) {
      state = Object.freeze({ ...state, installed: false });
      notify();
    }
  }

  /**
   * Make room in a full file area: give back the older half of the kept cut-outs, oldest
   * first, never one this run has prepared. Which kept cut-out a queued job still names
   * cannot be told from here, so age alone decides, as for the cache's limit. False when
   * there was nothing to give back.
   */
  async function makeRoom(cache, prepared) {
    const older = Object.entries(cache)
      .filter(([, entry]) => !prepared.has(entry.handle))
      .sort((a, b) => a[1].at - b[1].at);
    if (!older.length) return false;
    const dropped = older.slice(0, Math.ceil(older.length * FULL_GIVE_BACK_SHARE));
    for (const [source] of dropped) delete cache[source];
    await giveBack(dropped.map(([, entry]) => entry.handle));
    return true;
  }

  /**
   * Ask SimpliGen for one cut. Busy (another media call of this plugin is running) is
   * asked once more after a short wait, and a full file area once more after older
   * cut-outs were given back: both pass, so neither should turn the switch off. A second
   * busy or full, and every other answer, is bg_failed.
   */
  async function cutOnce(source, cache, prepared) {
    let busyRetried = false;
    let fullRetried = false;
    for (;;) {
      try {
        return await sg.media.removeBackground({ handle: source });
      } catch (err) {
        if (err?.code === 'busy' && !busyRetried) {
          busyRetried = true;
          await wait(BUSY_RETRY_MS);
          continue;
        }
        if (err?.code === 'storage_full' && !fullRetried) {
          fullRetried = true;
          if (await makeRoom(cache, prepared)) continue;
        }
        if (err?.code === 'model_missing') modelWentMissing();
        throw cutFailed(err);
      }
    }
  }

  async function cutOutOf(source, cache, prepared) {
    const identity = await identityOf(source);
    const kept = cache[source];
    if (kept) {
      if (identity && kept.identity === identity) {
        if (await stillThere(kept.handle)) {
          cache[source] = { handle: kept.handle, at: now(), identity };
          return kept.handle;
        }
        // Gone: nothing to give back.
      } else if (await stillThere(kept.handle)) {
        // The source changed (or the entry predates identities): its cut-out ages out.
        cache[`${RETIRED}${kept.handle}`] = { handle: kept.handle, at: kept.at, identity: null };
      }
      delete cache[source];
    }
    const held = await cutOnce(source, cache, prepared);
    if (typeof held?.handle !== 'string' || !held.handle) throw cutFailed();
    cache[source] = { handle: held.handle, at: now(), identity };
    return held.handle;
  }

  /**
   * The cuts of one run. What was cut is kept even when a later picture fails. When the
   * cache could not be read, nothing is written or given back: writing would lose every
   * entry and leave their files in the plugin's storage with nothing to find them.
   */
  async function cutAll(handles) {
    const read = await readCache();
    const cache = read ?? {};
    const out = [];
    const prepared = new Set();
    try {
      for (const source of handles) {
        const handle = await cutOutOf(source, cache, prepared);
        prepared.add(handle);
        out.push(handle);
      }
    } finally {
      if (read) {
        const dropped = trimCache(cache);
        await writeCache(cache);
        // After the cuts, never between them: on an older SimpliGen a delete running makes a cut answer busy.
        await giveBack(dropped);
      }
    }
    return out;
  }

  return {
    /** The model's state. The first read asks SimpliGen; the event keeps it current. */
    getState() {
      read();
      return state;
    },

    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    /**
     * Start the model's download when it is offered and not there, and wait for it. The
     * start call is made before anything is awaited: SimpliGen needs the click's
     * activation, which an await would lose. Rejects bg_download_failed when the
     * download stops or SimpliGen refuses to start it. Two runs share one download.
     */
    startInstallIfNeeded() {
      if (!state.offered || state.installed) return Promise.resolve();
      if (install) return install.promise;
      listen();
      let started;
      try {
        started = sg.media.installRemoveBackgroundModel();
      } catch (err) {
        started = Promise.reject(err);
      }
      const pending = { answered: false, seenRunning: false };
      pending.promise = new Promise((resolve, reject) => {
        pending.resolve = resolve;
        pending.reject = reject;
      });
      install = pending;
      Promise.resolve(started).then(
        () => { pending.answered = true; },
        (err) => finishInstall(pending, downloadFailed(err)),
      );
      return pending.promise;
    },

    /**
     * The cut-out of each picture, in order: a kept one while SimpliGen still holds it,
     * otherwise a new cut. One picture at a time, and one run's pictures after another's.
     * Rejects bg_failed when a cut fails.
     */
    prepare(handles) {
      const run = queue.then(() => cutAll(handles));
      queue = run.catch(() => {});
      return run;
    },

    /** Stop listening (the page is closing). */
    dispose() {
      disposed = true;
      stopListening();
      listeners.clear();
    },
  };
}
