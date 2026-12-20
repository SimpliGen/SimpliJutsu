// Cut-outs before a swap. A character picture's own backdrop leaks into the people swap
// (measured 2026-12-20) and the same picture cut out on light grey does not, so a run
// can have SimpliGen cut its pictures out first (media.removeBackground). This module
// holds the background removal model's state as an external store (getState and
// subscribe, for useSyncExternalStore), starts the model's download from the Run click,
// and cuts the pictures, keeping each cut-out by its source handle so a picture is cut
// once. Every call goes through `sg`, so it runs under `node --test` with a fake.

/** The storage key of the cut-outs kept: `{ [sourceHandle]: { handle, at } }`. */
export const CACHE_KEY = 'cutOuts';
/** The most cut-outs kept; the oldest beyond this are given back. */
export const CACHE_LIMIT = 50;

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

const cutFailed = (cause) => codedError('bg_failed', 'The background could not be removed', cause);
const downloadFailed = (cause) => codedError('bg_download_failed', 'The background removal download stopped', cause);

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
      cache[source] = { handle: entry.handle, at: entry.at };
    }
  }
  return cache;
}

/**
 * @param {object} deps
 * @param {object} deps.sg          the toolkit's `simpligen` object
 * @param {() => number} [deps.now]  the time a cut-out was last used
 * @returns {{
 *   getState: () => {offered: boolean, installed: boolean, bytes: number|null, progress: number|null},
 *   subscribe: (fn: () => void) => () => void,
 *   startInstallIfNeeded: () => Promise<void>,
 *   prepare: (handles: string[]) => Promise<string[]>,
 *   dispose: () => void,
 * }}
 */
export function createCutOuts({ sg, now = () => Date.now() }) {
  let state = INITIAL;
  /** 'unread', 'asking', 'known', or 'refused' (an older SimpliGen: not offered, for good). */
  let asked = 'unread';
  let unsubscribe = null;
  let disposed = false;
  /** The download this page started and waits on: { promise, resolve, reject, answered, seenRunning }. */
  let install = null;
  /** Cuts run one after another: SimpliGen answers busy to a second media call of this plugin. */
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

  /** Whether SimpliGen still holds the file (a cut-out the plugin deleted, or storage cleared, is gone). */
  async function stillThere(handle) {
    try {
      await sg.files.info({ handle });
      return true;
    } catch {
      return false;
    }
  }

  async function readCache() {
    try {
      return cacheOf(await sg.storage.get({ key: CACHE_KEY }));
    } catch {
      return {}; // the cache is a convenience: without it every picture is cut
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

  async function cutOutOf(source, cache, replaced) {
    const kept = cache[source];
    if (kept && (await stillThere(kept.handle))) {
      cache[source] = { handle: kept.handle, at: now() };
      return kept.handle;
    }
    if (kept) replaced.push(kept.handle);
    let held;
    try {
      held = await sg.media.removeBackground({ handle: source });
    } catch (err) {
      // busy too: a cut is never asked again in a loop, the run just does not start.
      throw cutFailed(err);
    }
    if (typeof held?.handle !== 'string' || !held.handle) throw cutFailed();
    cache[source] = { handle: held.handle, at: now() };
    return held.handle;
  }

  /** The cuts of one run. What was cut is kept even when a later picture fails. */
  async function cutAll(handles) {
    const cache = await readCache();
    const replaced = [];
    const out = [];
    try {
      for (const source of handles) out.push(await cutOutOf(source, cache, replaced));
    } finally {
      const dropped = trimCache(cache);
      await writeCache(cache);
      // After the cuts, never between them: a delete running makes a cut answer busy.
      await giveBack([...replaced, ...dropped]);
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
