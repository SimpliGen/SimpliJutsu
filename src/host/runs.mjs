// The SimpliGen host's runs. A run is ONE SimpliGen queue job; its take id is the
// job id, which is also its Gallery item id. This module reads a job as the
// editor's RunState (hostContract.mjs), holds every run the page knows in a small
// store fed by `queue.progress` events, and starts, cancels, deletes and downloads.
//
// SimpliGen renders the workflow, the prompt switches and the quality itself, so a
// run sends only the preset, the files and the options (recipes.mjs runOptions).

import { presetIdOf, runOptions } from './recipes.mjs';

/** The job statuses a run cannot leave. */
const TERMINAL = new Set(['completed', 'failed', 'cancelled']);
/** The RunState statuses that still change. */
const ACTIVE = new Set(['queued', 'running']);

export const TICK_MS = 1000;
/** A window this close to the clip's own length is the whole clip (no trim). */
const WHOLE_CLIP_TOLERANCE_S = 0.05;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** A run that is still in the queue or on the GPU. */
export function isActiveRun(run) {
  return Boolean(run && ACTIVE.has(run.status));
}

/**
 * The part a chained run is on, and how far into it. SimpliGen reports one percent
 * for the whole run, `((i + within / 100) / total) * 100` for part i of total.
 * @param {number} percent  0..100
 * @param {number} passes
 * @returns {{pass: number, chunkProgress: number}}
 */
export function partsOf(percent, passes) {
  const total = Number.isFinite(passes) && passes >= 1 ? Math.round(passes) : 1;
  const done = (clamp(percent, 0, 100) * total) / 100;
  const pass = Math.min(total, Math.floor(done) + 1);
  return { pass, chunkProgress: clamp((done - (pass - 1)) * 100, 0, 100) };
}

const errorOf = (job) => ({
  code: typeof job?.error?.code === 'string' && job.error.code ? job.error.code : 'failed',
  message: typeof job?.error?.message === 'string' ? job.error.message : '',
});

/**
 * A SimpliGen job as the editor's RunState. `elapsedMs` is the store's to count.
 * @param {object} job       the toolkit's Job
 * @param {number} passes    parts the run takes (recipe.passesFor at the run seconds)
 * @returns {import('../editor/hostContract.mjs').RunState}
 */
export function jobToRunState(job, passes) {
  const total = Number.isFinite(passes) && passes >= 1 ? Math.round(passes) : 1;
  const base = {
    status: 'queued',
    where: 'local',
    pass: 0,
    passes: total,
    chunkProgress: 0,
    elapsedMs: 0,
    phaseLabel: '',
    resultPath: null,
    error: null,
    cancellable: true,
  };
  switch (job?.status) {
    case 'completed':
      return { ...base, status: 'done', pass: total, chunkProgress: 100, resultPath: job.results?.[0]?.handle ?? null, cancellable: false };
    case 'failed':
      return { ...base, status: 'failed', error: errorOf(job), cancellable: false };
    case 'cancelled':
      return { ...base, status: 'cancelled', error: job.error ? errorOf(job) : null, cancellable: false };
    default: {
      const percent = job?.progress?.percent;
      if (!Number.isFinite(percent)) return base;
      return { ...base, status: 'running', ...partsOf(percent, total) };
    }
  }
}

const isNotFound = (err) => err?.code === 'not_found';

function lostState(prev) {
  return {
    status: 'lost',
    where: 'local',
    pass: prev?.pass ?? 0,
    passes: prev?.passes ?? 1,
    chunkProgress: prev?.chunkProgress ?? 0,
    elapsedMs: prev?.elapsedMs ?? 0,
    phaseLabel: '',
    resultPath: null,
    error: null,
    cancellable: false,
  };
}

/** What the user is told when the run's events could not be started twice. */
export const WATCH_FAILED_MESSAGE = 'SimpliJutsu lost track of this run. Its result will still appear in your Gallery.';

function watchFailedState(prev) {
  return { ...prev, status: 'failed', error: { code: 'watch_failed', message: WATCH_FAILED_MESSAGE }, cancellable: false };
}

/** The error cancelRun rejects with when SimpliGen did not stop the run. */
export function cancelFailed(cause) {
  const err = new Error('The run could not be stopped');
  err.code = 'CANCEL_FAILED';
  if (cause !== undefined) err.cause = cause;
  return err;
}

/**
 * The runs this page knows, by take id, as an external store (`subscribe` and
 * `getRun` for useSyncExternalStore). One `queue.progress` subscription and one 1 s
 * ticker serve every run, both started on first use.
 * @param {object} deps
 * @param {object} deps.sg
 * @param {{remember: Function}} deps.files   learns each result's address
 * @param {(...args: unknown[]) => void} [deps.log]  where a lost watch is reported
 * @param {() => number} [deps.now]
 * @param {Function} [deps.setInterval]
 * @param {Function} [deps.clearInterval]
 */
export function createRunStore({
  sg,
  files,
  log = (...args) => console.error(...args),
  now = () => Date.now(),
  setInterval: startTimer = globalThis.setInterval,
  clearInterval: stopTimer = globalThis.clearInterval,
}) {
  /** takeId -> { state, passes, startedAt, cut? } (`cut`: the trimmed clip the run used) */
  const entries = new Map();
  const listeners = new Set();
  const resuming = new Set();
  let unsubscribe = null;
  let ticker = null;

  const notify = () => { for (const fn of [...listeners]) fn(); };
  const runOf = (takeId) => entries.get(takeId)?.state ?? null;

  /** The trimmed clip a run used goes once the run has ended (a failed delete is left). */
  function dropCut(entry) {
    if (!entry?.cut) return;
    Promise.resolve()
      .then(() => sg.media.delete({ handle: entry.cut }))
      .catch(() => { /* a leftover file, nothing the user sees */ });
  }

  /** `keepCut`: the run ends here but its job may still run on the cut (watch_failed). */
  function put(takeId, entry, { keepCut = false } = {}) {
    const before = entries.get(takeId)?.state ?? null;
    entries.set(takeId, entry);
    if (!keepCut && isActiveRun(before) && !isActiveRun(entry.state)) dropCut(entry);
    notify();
  }

  /** Apply a job SimpliGen reported to the run it belongs to. */
  function apply(job) {
    const takeId = job?.jobId;
    const entry = takeId ? entries.get(takeId) : null;
    if (!entry || !isActiveRun(entry.state)) return;
    for (const result of job.results ?? []) files?.remember?.(result);
    let next = jobToRunState(job, entry.passes);
    // Once running, a job without a percent (a watch answer, a part starting, the
    // gap between parts) says nothing about how far it is: the run keeps its place.
    if (next.status === 'queued' && entry.state.status === 'running') return;
    next = { ...next, elapsedMs: entry.state.elapsedMs };
    put(takeId, { ...entry, state: next });
  }

  function markLost(takeId) {
    const entry = entries.get(takeId);
    // A run that already ended keeps its ending.
    if (entry && !isActiveRun(entry.state)) return;
    put(takeId, { ...entry, passes: entry?.passes ?? 1, startedAt: entry?.startedAt ?? now(), state: lostState(entry?.state) });
  }

  function markWatchFailed(takeId) {
    const entry = entries.get(takeId);
    if (!entry || !isActiveRun(entry.state)) return;
    put(takeId, { ...entry, state: watchFailedState(entry.state) }, { keepCut: true });
  }

  function listen() {
    if (!unsubscribe) unsubscribe = sg.on('queue.progress', apply);
  }

  function tick() {
    if (ticker) return;
    ticker = startTimer(() => {
      let changed = false;
      const at = now();
      for (const [takeId, entry] of entries) {
        if (!isActiveRun(entry.state)) continue;
        const elapsedMs = Math.max(0, at - entry.startedAt);
        if (elapsedMs === entry.state.elapsedMs) continue;
        entries.set(takeId, { ...entry, state: { ...entry.state, elapsedMs } });
        changed = true;
      }
      if (changed) notify();
      if (![...entries.values()].some((e) => isActiveRun(e.state))) {
        stopTimer(ticker);
        ticker = null;
      }
    }, TICK_MS);
  }

  /**
   * Start progress events for the job. A job SimpliGen no longer knows is lost. A
   * watch that fails otherwise reads the job (it may have moved on, or ended) and
   * watches once more; when that fails too the run ends as failed (watch_failed),
   * because no event would ever move it again. Never rejects.
   */
  async function watch(takeId) {
    const tryWatch = async () => {
      try {
        apply(await sg.queue.watch({ jobId: takeId }));
        return null;
      } catch (err) {
        if (isNotFound(err)) { markLost(takeId); return null; }
        return err;
      }
    };
    if (!(await tryWatch())) return;
    try {
      apply({ ...(await sg.queue.status({ jobId: takeId })), jobId: takeId });
    } catch (err) {
      if (isNotFound(err)) { markLost(takeId); return; }
    }
    if (!isActiveRun(runOf(takeId))) return;
    const again = await tryWatch();
    if (!again) return;
    log('SimpliJutsu: could not follow run', takeId, again);
    markWatchFailed(takeId);
  }

  function hold(job, passes, cut = null) {
    const createdAt = Date.parse(job.createdAt ?? '');
    const startedAt = Number.isFinite(createdAt) ? createdAt : now();
    for (const result of job.results ?? []) files?.remember?.(result);
    const state = { ...jobToRunState(job, passes), elapsedMs: Math.max(0, now() - startedAt) };
    put(job.jobId, { passes, startedAt, state, ...(cut ? { cut } : {}) });
    if (!isActiveRun(state)) dropCut(entries.get(job.jobId));
    return state;
  }

  return {
    getRun: runOf,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    /**
     * A run just joined the queue: hold it, count its time, watch it to its end.
     * `cut` is the trimmed clip it runs on, deleted once the run ends.
     */
    started(job, passes, { cut = null } = {}) {
      listen();
      const state = hold(job, passes, cut);
      if (!isActiveRun(state)) return Promise.resolve();
      tick();
      return watch(job.jobId);
    },

    /**
     * Pick up a run by its id when the page does not hold it (a session restored
     * after SimpliGen restarted). Its part count is not known again, so it shows
     * as one part. A job SimpliGen no longer knows is lost; a call that fails
     * otherwise leaves the run for the next ask.
     */
    async resume(takeId) {
      if (!takeId || entries.has(takeId) || resuming.has(takeId)) return;
      resuming.add(takeId);
      try {
        listen();
        let job;
        try {
          job = await sg.queue.status({ jobId: takeId });
        } catch (err) {
          if (isNotFound(err)) markLost(takeId);
          return;
        }
        if (!job || entries.has(takeId)) return;
        const state = hold({ ...job, jobId: takeId }, 1);
        if (!isActiveRun(state)) return;
        tick();
        await watch(takeId);
      } finally {
        resuming.delete(takeId);
      }
    },

    /** Ask SimpliGen to cancel the job. Rejects (CANCEL_FAILED) when it could not. */
    async cancel(takeId) {
      let job;
      try {
        job = await sg.queue.cancel({ jobId: takeId });
      } catch (err) {
        throw cancelFailed(err);
      }
      if (job && TERMINAL.has(job.status)) apply({ ...job, jobId: job.jobId ?? takeId });
    },

    /** Stop listening (tests, and a host torn down). */
    dispose() {
      try { unsubscribe?.(); } catch { /* ignore */ }
      unsubscribe = null;
      if (ticker) stopTimer(ticker);
      ticker = null;
      listeners.clear();
    },
  };
}

const extOf = (name) => /\.[a-z0-9]+$/i.exec(String(name ?? ''))?.[0] ?? '.mp4';

/** Save a file through a temporary download link (the page's own download). */
export function downloadWithAnchor(url, name) {
  const doc = globalThis.document;
  if (!doc) return;
  const a = doc.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  a.style.display = 'none';
  doc.body.appendChild(a);
  a.click();
  a.remove();
}

/** The error a cloud run is refused with: SimpliJutsu runs on this PC only. */
function noCloud() {
  const err = new Error('SimpliJutsu runs on this PC only.');
  err.code = 'no_cloud';
  return err;
}

/**
 * @param {object} deps
 * @param {object} deps.sg
 * @param {Array<object>} deps.recipes   recipesFromPack (passesFor and sizes are read)
 * @param {ReturnType<typeof createRunStore>} deps.runs
 * @param {{urlOf: Function, nameOf: Function, remember: Function}} deps.files
 * @param {(handle: string) => Promise<{seconds: number}>} [deps.shapeOf]  the clip's probed shape
 * @param {(url: string, name: string) => void} [deps.download]
 */
export function createRunActions({
  sg,
  recipes,
  runs,
  files,
  shapeOf = (handle) => sg.media.probe({ handle }),
  download = downloadWithAnchor,
}) {
  const recipeOf = (id) => recipes.find((r) => r.id === id) ?? null;

  /** Whether the run's window is shorter than the clip (it then runs on a cut). */
  async function needsTrim(clip) {
    if (clip.start > 0) return true;
    try {
      const shape = await shapeOf(clip.path);
      return !(clip.seconds >= Number(shape?.seconds) - WHOLE_CLIP_TOLERANCE_S);
    } catch {
      return true;
    }
  }

  return {
    /**
     * Start a run: cut the clip to the run's window when it is shorter than the clip,
     * then queue ONE job on this PC and watch it.
     * @param {import('../editor/hostContract.mjs').RunInput} input
     * @param {'local'|'cloud'} where
     */
    async startRun(input, where) {
      if (where !== 'local') throw noCloud();
      const recipe = recipeOf(input?.recipeId);
      if (!recipe) throw new Error(`Unknown recipe: ${input?.recipeId}`);
      const { clip } = input;
      let video = clip.path;
      if (await needsTrim(clip)) {
        const trimmed = await sg.media.trim({ handle: clip.path, start: clip.start, seconds: clip.seconds });
        files.remember(trimmed);
        video = trimmed.handle;
      }
      const cut = video === clip.path ? null : video;
      const dropCut = () => {
        if (cut) Promise.resolve().then(() => sg.media.delete({ handle: cut })).catch(() => {});
      };
      const wantsQuality = Array.isArray(recipe.qualities) && recipe.qualities.length > 0 && input.quality != null;
      const submit = () => sg.queue.submit({
        presetId: presetIdOf(recipe.id),
        mediaType: 'video',
        engine: 'auto',
        inputs: {
          prompt: input.sentence,
          video: { handle: video },
          references: (input.pictures ?? []).map((p, i) => ({ handle: p.path, label: `Picture ${i + 1}` })),
          switches: input.switches ?? {},
          ...(wantsQuality ? { quality: input.quality } : {}),
          options: runOptions(input, recipe),
        },
      });
      let job;
      try {
        job = await submit();
        if (!job?.jobId) throw new Error('The run was not queued');
      } catch (err) {
        dropCut();
        throw err;
      }
      await runs.started(job, recipe.passesFor(clip.seconds), { cut });
      return { takeId: job.jobId };
    },

    /** Rejects (code CANCEL_FAILED) when SimpliGen did not stop the run. */
    cancelRun: (takeId) => runs.cancel(takeId),

    /** The take leaves the Gallery. A take whose run still goes is left (cancel it first). */
    async deleteTake(takeId) {
      if (isActiveRun(runs.getRun(takeId))) return;
      await sg.gallery.delete({ id: takeId });
    },

    /** Save the take's file as simplijutsu-<mode>-<id><ext>. */
    downloadTake(take) {
      if (!take?.path) return;
      const name = `simplijutsu-${take.mode || 'take'}-${take.id}${extOf(files.nameOf(take.path))}`;
      try {
        download(files.urlOf(take.path), name);
      } catch (err) {
        console.error('SimpliJutsu: download failed', err);
      }
    },
  };
}
