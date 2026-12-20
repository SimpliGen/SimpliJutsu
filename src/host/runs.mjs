// The SimpliGen host's runs. A run is ONE SimpliGen queue job; its take id is the
// job id, which is also its Gallery item id. This module reads a job as the
// editor's RunState (hostContract.mjs), holds every run the page knows in a small
// store fed by `queue.progress` events, and starts, cancels and deletes. A take is
// saved from SimpliGen's Gallery: a plugin page cannot download a file.
//
// SimpliGen renders the workflow, the prompt switches and the quality itself, so a
// run sends only the preset, the files and the options (recipes.mjs runOptions). A run
// that asks for it sends its pictures cut out on light grey (cutOuts.mjs) instead.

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

/** The codes SimpliGen may report for a run that ran out of video memory; the editor's word is OOM. */
const OUT_OF_MEMORY = new Set(['out_of_memory', 'OOM']);

/** Backoff of a resume whose status call fails (not a missing job): then the run is lost. */
export const RESUME_RETRY_MS = Object.freeze([1000, 3000, 9000]);

const errorOf = (job) => {
  const code = typeof job?.error?.code === 'string' && job.error.code ? job.error.code : 'failed';
  return {
    code: OUT_OF_MEMORY.has(code) ? 'OOM' : code,
    message: typeof job?.error?.message === 'string' ? job.error.message : '',
  };
};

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
 * @param {(ms: number) => Promise<void>} [deps.wait]  the pause between resume retries
 */
export function createRunStore({
  sg,
  files,
  log = (...args) => console.error(...args),
  now = () => Date.now(),
  setInterval: startTimer = globalThis.setInterval,
  clearInterval: stopTimer = globalThis.clearInterval,
  wait = (ms) => new Promise((resolve) => { globalThis.setTimeout(resolve, ms); }),
}) {
  /** takeId -> { state, passes, startedAt, cut? } (`cut`: the trimmed clip the run used) */
  const entries = new Map();
  const listeners = new Set();
  const resuming = new Set();
  let unsubscribe = null;
  let ticker = null;
  let disposed = false;

  const notify = () => { for (const fn of [...listeners]) fn(); };
  const runOf = (takeId) => entries.get(takeId)?.state ?? null;

  /** The trimmed clip a run used goes once the run has ended (a failed delete is left). */
  function dropCut(entry) {
    if (!entry?.cut) return;
    Promise.resolve()
      .then(() => sg.media.delete({ handle: entry.cut }))
      .catch(() => { /* a leftover file, nothing the user sees */ });
  }

  /** `keepCut`: the run ends here but its job may still run on the cut (a run it cannot follow). */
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
    // A failure says where it stopped: the part the run was on.
    if (next.status === 'failed' && !(next.pass > 0)) {
      next = { ...next, pass: entry.state.pass, chunkProgress: entry.state.chunkProgress };
    }
    next = { ...next, elapsedMs: entry.state.elapsedMs };
    put(takeId, { ...entry, state: next });
  }

  /**
   * The run is lost: gone from SimpliGen, or no longer followed. `keepCut` when its
   * job may still go on (it could not be followed), so its cut is not deleted under it.
   */
  function markLost(takeId, { keepCut = false } = {}) {
    const entry = entries.get(takeId);
    // A run that already ended keeps its ending.
    if (entry && !isActiveRun(entry.state)) return;
    put(takeId, { ...entry, passes: entry?.passes ?? 1, startedAt: entry?.startedAt ?? now(), state: lostState(entry?.state) }, { keepCut });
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
   * watches once more; when that fails too the run is lost, because no event would
   * ever move it again. Lost, not failed: the job may still be going and its take
   * still land in the Gallery, so nothing invites a second run on the GPU. Never rejects.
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
    markLost(takeId, { keepCut: true });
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
     * as one part. A job SimpliGen no longer knows is lost. A call that fails
     * otherwise is asked again after 1, 3 and 9 s (RESUME_RETRY_MS); when the last
     * fails too the run is lost, so the studio never waits on it for good.
     */
    async resume(takeId) {
      if (!takeId || entries.has(takeId) || resuming.has(takeId)) return;
      resuming.add(takeId);
      try {
        listen();
        let job;
        for (let attempt = 0; ; attempt += 1) {
          try {
            job = await sg.queue.status({ jobId: takeId });
            break;
          } catch (err) {
            if (isNotFound(err)) { markLost(takeId); return; }
            if (attempt >= RESUME_RETRY_MS.length) {
              log('SimpliJutsu: could not pick up run', takeId, err);
              markLost(takeId);
              return;
            }
          }
          await wait(RESUME_RETRY_MS[attempt]);
          if (disposed || entries.has(takeId)) return;
        }
        if (disposed || !job || entries.has(takeId)) return;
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
      disposed = true;
      try { unsubscribe?.(); } catch { /* ignore */ }
      unsubscribe = null;
      if (ticker) stopTimer(ticker);
      ticker = null;
      listeners.clear();
    },
  };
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
 * @param {(key: string, fallback?: string, vars?: object) => string} deps.t  the page's copy
 * @param {ReturnType<import('./cutOuts.mjs').createCutOuts>|null} [deps.cutOuts]  background removal, when SimpliGen offers it
 */
export function createRunActions({
  sg,
  recipes,
  runs,
  files,
  shapeOf = (handle) => sg.media.probe({ handle }),
  t,
  cutOuts = null,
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
     * Start a run: cut the pictures out when the run asks for it (bg_download_failed,
     * bg_failed), cut the clip to the run's window when it is shorter than the clip,
     * then queue ONE job on this PC and watch it.
     * @param {import('../editor/hostContract.mjs').RunInput} input
     * @param {'local'|'cloud'} where
     */
    async startRun(input, where) {
      if (where !== 'local') throw noCloud();
      const recipe = recipeOf(input?.recipeId);
      if (!recipe) throw new Error(`Unknown recipe: ${input?.recipeId}`);
      // The model's download is started before anything is awaited: SimpliGen starts it
      // only from a click, and an await here would lose the Run click's activation.
      const cutsOut = input.removeBackground === true && Boolean(cutOuts?.getState().offered);
      const download = cutsOut ? cutOuts.startInstallIfNeeded() : null;
      let pictures = input.pictures ?? [];
      if (cutsOut) {
        await download;
        const handles = await cutOuts.prepare(pictures.map((p) => p.path));
        pictures = pictures.map((p, i) => ({ ...p, path: handles[i] }));
      }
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
          references: pictures.map((p, i) => ({ handle: p.path, label: `Picture ${i + 1}` })),
          // Every mode's workflow reads the clip as a reference clip (ref_video_1, and its sound in
          // ref_video_audio_1), never as the main video: sent as `video`, the clip was ignored and
          // a new one was made. A mode that makes a new sound sends the clip without its own.
          referenceVideos: [{ handle: video, soundtrack: recipe.sound === 'kept' ? 'own' : 'none', durationSeconds: clip.seconds }],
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

    /**
     * A plugin page cannot download (SimpliGen cancels every download it starts), and the
     * toolkit cannot open the Gallery at an item, so the take's own place is named: every
     * take is a Gallery item, saved from there.
     */
    downloadTake(take) {
      if (!take?.path) return;
      const text = t('download.inGallery', 'This take is in your Gallery. Save it from there.');
      Promise.resolve()
        .then(() => sg.ui.toast({ text, kind: 'info' }))
        .catch(() => { /* telling the user is best effort */ });
    },
  };
}
