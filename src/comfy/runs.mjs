// The ComfyUI host's runs. A run is one ComfyUI prompt, or for a long clip a scene
// chain of prompts (workflow-core's runSceneChain) joined into one take. Its take id
// is ours (`take-<time>-<random>`), and its files live in the take's folders
// (handles.mjs takeDirs). This module reads a run as the editor's RunState
// (hostContract.mjs), the same shape the SimpliGen host gives, holds every run the
// page knows in a small store fed by ComfyUI's socket, and starts, cancels, resumes
// and deletes. The graph work is prepare.mjs.
//
// A reloaded page picks a run up from runRecords.mjs and ComfyUI's history and queue.
// ComfyUI sends a prompt's events only to the client that queued it, so the watcher's
// client id must outlive a reload (the page keeps it in sessionStorage) for a resumed
// run to hear its end.

import {
  continuesFromH3Take,
  jobDataFor,
  REF_SOUND_CHANNELS,
  REF_SOUND_SAMPLE_RATE,
  runSceneChain,
  SCENE_GUIDE_NODE_CLASS,
  sceneChainSetup,
  seedOf,
  windowReferenceMedia,
} from '@simpligen/workflow-core';
import { needsTrim } from '../shared/clipWindow.mjs';
import { cancelFailed, isActiveRun } from '../shared/runProgress.mjs';
import { viewUrlOf } from './handles.mjs';
import {
  holdsTakes, jobInputsFor, mediaConfigOf, renderPass, savedTakeOf, savedVideoOf, sceneTakeStage, scenePrefix, workflowNameOf,
} from './prepare.mjs';
import { createComfyRunMedia } from './runMedia.mjs';

export const TICK_MS = 1000;

/** Backoff of a resume whose reads of ComfyUI fail: then the run is lost. */
export const RESUME_RETRY_MS = Object.freeze([1000, 3000, 9000]);

/** An exception type that names running out of memory (torch.OutOfMemoryError, torch.cuda.OutOfMemoryError ...). */
const OUT_OF_MEMORY = /out_?of_?memory|\bOOM\b/i;

/** The failure codes that mean the run was stopped, not that it failed. */
const STOPPED = new Set(['interrupted', 'cancelled']);

const TAKE_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

function coded(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

const cancelledError = () => coded('cancelled', 'The run was cancelled');

/** The error a cloud run is refused with: SimpliJutsu runs on this PC only. */
function noCloud() {
  return coded('no_cloud', 'SimpliJutsu runs on this PC only.');
}

/** A new take id, `take-<time base 36>-<6 of [a-z0-9]>`, as the Python side's take folders accept. */
export function newTakeId(now = Date.now(), random = Math.random) {
  let tail = '';
  for (let i = 0; i < 6; i += 1) tail += TAKE_ALPHABET[Math.floor(random() * TAKE_ALPHABET.length) % TAKE_ALPHABET.length];
  return `take-${now.toString(36)}-${tail}`;
}

/**
 * A failure as the editor's error: OOM when ComfyUI's exception type names running out
 * of memory, else that type, else the error's own code; the message is ComfyUI's.
 */
export function errorOf(err) {
  const type = typeof err?.exceptionType === 'string' && err.exceptionType ? err.exceptionType : null;
  const message = typeof err?.message === 'string' ? err.message : '';
  if (type && OUT_OF_MEMORY.test(type)) return { code: 'OOM', message };
  const code = type ?? (typeof err?.code === 'string' && err.code ? err.code : 'failed');
  return { code, message };
}

/** A RunState; a queued or running one can be cancelled. */
function stateOf(status, { pass = 0, passes = 1, chunkProgress = 0, elapsedMs = 0, resultPath = null, error = null } = {}) {
  return {
    status,
    where: 'local',
    pass,
    passes,
    chunkProgress,
    elapsedMs,
    phaseLabel: '',
    resultPath,
    error,
    cancellable: status === 'queued' || status === 'running',
  };
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const listed = (list, promptId) => (Array.isArray(list) ? list : []).some((item) => Array.isArray(item) && item[1] === promptId);

/**
 * The runs this page knows, by take id, as an external store (`subscribe` and `getRun`
 * for useSyncExternalStore). One 1 s ticker serves every run, started on first use.
 * The members past `dispose` are for the run actions below.
 * @param {object} deps
 * @param {ReturnType<import('./comfyApi.mjs').createComfyApi>} deps.api
 * @param {ReturnType<import('./runRecords.mjs').createRunRecords>} deps.records
 * @param {ReturnType<import('./promptWatcher.mjs').createPromptWatcher>} deps.watcher
 * @param {(...args: unknown[]) => void} [deps.log]
 * @param {() => number} [deps.now]
 * @param {Function} [deps.setInterval]
 * @param {Function} [deps.clearInterval]
 * @param {(ms: number) => Promise<void>} [deps.wait]  the pause between resume retries
 */
export function createComfyRunStore({
  api,
  records,
  watcher,
  log = (...args) => console.error(...args),
  now = () => Date.now(),
  setInterval: startTimer = globalThis.setInterval,
  clearInterval: stopTimer = globalThis.clearInterval,
  wait = (ms) => new Promise((resolve) => { globalThis.setTimeout(resolve, ms); }),
}) {
  /**
   * takeId -> { state, passes, chained, startedAt, promptIds, current, unfollow, cancelling, abort }.
   * `current` is the prompt the run waits on (null between a chain's scenes); `abort`
   * ends that wait when a cancel took the prompt out of the queue (it then never ends).
   */
  const entries = new Map();
  const listeners = new Set();
  const resuming = new Set();
  let ticker = null;
  let disposed = false;

  const notify = () => { for (const fn of [...listeners]) fn(); };
  const runOf = (takeId) => entries.get(takeId)?.state ?? null;

  function setState(entry, next) {
    entry.state = next;
    notify();
  }

  function remember(takeId, entry) {
    const { state } = entry;
    records.put(takeId, {
      promptIds: [...entry.promptIds],
      chained: entry.chained,
      status: state.status,
      startedAt: entry.startedAt,
      ...(state.resultPath ? { resultHandle: state.resultPath } : {}),
      ...(state.status === 'failed' && state.error ? { error: state.error } : {}),
    });
  }

  function tick() {
    if (ticker) return;
    ticker = startTimer(() => {
      let changed = false;
      const at = now();
      for (const entry of entries.values()) {
        if (!isActiveRun(entry.state)) continue;
        const elapsedMs = Math.max(0, at - entry.startedAt);
        if (elapsedMs === entry.state.elapsedMs) continue;
        entry.state = { ...entry.state, elapsedMs };
        changed = true;
      }
      if (changed) notify();
      if (![...entries.values()].some((e) => isActiveRun(e.state))) {
        stopTimer(ticker);
        ticker = null;
      }
    }, TICK_MS);
  }

  function hold(takeId, { passes = 1, chained = false, startedAt = now(), promptIds = [] }, status, extra = {}) {
    const entry = {
      passes, chained, startedAt, promptIds: [...promptIds], current: null, unfollow: null, cancelling: false, abort: null,
      state: stateOf(status, { passes, elapsedMs: Math.max(0, now() - startedAt), ...extra }),
    };
    entries.set(takeId, entry);
    notify();
    if (isActiveRun(entry.state)) tick();
    return entry;
  }

  /** The run's end: its socket events stop, and the record says how it ended. */
  function end(takeId, entry, next) {
    entry.unfollow?.();
    entry.unfollow = null;
    entry.current = null;
    setState(entry, { ...next, elapsedMs: entry.state.elapsedMs });
    remember(takeId, entry);
  }

  /** Socket events of the prompt the run is on: started, and how far into its pass. */
  function followPrompt(entry, promptId, index) {
    entry.unfollow?.();
    entry.unfollow = watcher.follow(promptId, (message) => {
      if (!isActiveRun(entry.state) || entry.current !== promptId) return;
      const data = message.data ?? {};
      const pass = index + 1;
      const samePass = entry.state.status === 'running' && entry.state.pass === pass;
      if (message.type === 'execution_start' || (message.type === 'executing' && data.node != null)) {
        if (!samePass) setState(entry, { ...entry.state, status: 'running', pass, chunkProgress: 0 });
      } else if (message.type === 'progress') {
        const max = Number(data.max);
        const value = Number(data.value);
        if (!(max > 0) || !Number.isFinite(value)) return;
        setState(entry, { ...entry.state, status: 'running', pass, chunkProgress: clamp((value / max) * 100, 0, 100) });
      }
    });
  }

  function markLost(takeId) {
    const prev = entries.get(takeId);
    if (prev && !isActiveRun(prev.state)) return;
    prev?.unfollow?.();
    hold(takeId, { passes: prev?.passes ?? 1, startedAt: prev?.startedAt ?? now() }, 'lost', {
      pass: prev?.state.pass ?? 0, chunkProgress: prev?.state.chunkProgress ?? 0,
    });
  }

  /** Where ComfyUI has the prompt: ended ('history'), 'running', 'pending', or nowhere (null). */
  async function placeOf(promptId) {
    if (await api.history(promptId)) return 'history';
    const queue = await api.queue();
    if (listed(queue?.queue_running, promptId)) return 'running';
    if (listed(queue?.queue_pending, promptId)) return 'pending';
    // It may have ended between the two reads.
    return (await api.history(promptId)) ? 'history' : null;
  }

  /** Take the prompt the run waits on out of the queue, or interrupt it. Nothing current: nothing to do. */
  async function stopCurrent(entry) {
    const promptId = entry.current;
    if (!promptId) return;
    const queue = await api.queue();
    if (listed(queue?.queue_pending, promptId)) {
      await api.deleteQueued([promptId]);
      entry.abort?.(cancelledError());
    } else if (listed(queue?.queue_running, promptId)) {
      await api.interrupt(promptId);
    }
  }

  const store = {
    getRun: runOf,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    /**
     * Pick up a run this page does not hold (the page was reloaded). No record: lost.
     * A record of an ended run reads as it ended. A single-pass run is looked for in
     * ComfyUI's history, then its queue, and followed to its end; not found, it is
     * lost. A chain is lost, never resumed: its next scene needs the page that ran it,
     * and lost (not failed) invites no second run on the GPU while a scene may still go.
     * Reads that fail are asked again after 1, 3 and 9 s; then the run is lost.
     */
    async resume(takeId) {
      if (!takeId || entries.has(takeId) || resuming.has(takeId)) return;
      resuming.add(takeId);
      try {
        const record = records.get(takeId);
        if (!record) { markLost(takeId); return; }
        const known = {
          chained: record.chained === true,
          startedAt: Number.isFinite(record.startedAt) ? record.startedAt : now(),
          promptIds: Array.isArray(record.promptIds) ? record.promptIds : [],
        };
        if (typeof record.resultHandle === 'string' && record.resultHandle) {
          hold(takeId, known, 'done', { pass: 1, chunkProgress: 100, resultPath: record.resultHandle });
          return;
        }
        if (record.status === 'failed') {
          hold(takeId, known, 'failed', { error: record.error ?? { code: 'failed', message: '' } });
          return;
        }
        if (record.status === 'cancelled') { hold(takeId, known, 'cancelled'); return; }
        const promptId = known.promptIds.at(-1);
        if (known.chained || !promptId) { markLost(takeId); return; }
        let place;
        for (let attempt = 0; ; attempt += 1) {
          try {
            place = await placeOf(promptId);
            break;
          } catch (err) {
            if (attempt >= RESUME_RETRY_MS.length) {
              log('SimpliJutsu: could not pick up run', takeId, err);
              markLost(takeId);
              return;
            }
          }
          await wait(RESUME_RETRY_MS[attempt]);
          if (disposed || entries.has(takeId)) return;
        }
        if (disposed || entries.has(takeId)) return;
        if (!place) { markLost(takeId); return; }
        const entry = hold(takeId, known, place === 'running' ? 'running' : 'queued', place === 'running' ? { pass: 1 } : {});
        entry.current = promptId;
        followPrompt(entry, promptId, 0);
        store.watch(takeId, promptId);
      } finally {
        resuming.delete(takeId);
      }
    },

    /**
     * Stop the run. A prompt waiting in the queue is deleted from it (it then never
     * ends on its own, so its wait is ended here), a running one is interrupted (its
     * interrupt ends it). Between a chain's scenes nothing is queued: the chain is told,
     * and queues no later scene. Rejects CANCEL_FAILED when ComfyUI refused. A cancel
     * once accepted stays in force: a later refused one never takes it back.
     */
    async cancel(takeId) {
      const entry = entries.get(takeId);
      if (!entry || !isActiveRun(entry.state)) return;
      const wasCancelling = entry.cancelling;
      entry.cancelling = true;
      try {
        await stopCurrent(entry);
      } catch (err) {
        entry.cancelling = wasCancelling;
        throw cancelFailed(err);
      }
    },

    /** Stop listening (tests, and a page torn down). */
    dispose() {
      disposed = true;
      for (const entry of entries.values()) {
        entry.unfollow?.();
        entry.unfollow = null;
      }
      if (ticker) stopTimer(ticker);
      ticker = null;
      listeners.clear();
    },

    // ---- for the run actions ----

    /** The take is gone: the page forgets its run and its record. An active run is kept. */
    forget(takeId) {
      if (isActiveRun(runOf(takeId))) return;
      entries.get(takeId)?.unfollow?.();
      if (entries.delete(takeId)) notify();
      records.drop(takeId);
    },

    /** A run whose first prompt was just queued: hold it, count its time. */
    started(takeId, { passes, chained }) {
      hold(takeId, { passes, chained }, 'queued');
    },

    /** Prompt `index` of the run is in ComfyUI's queue: follow its events, and remember it for a reload. */
    queued(takeId, promptId, index) {
      const entry = entries.get(takeId);
      if (!entry) return;
      entry.promptIds.push(promptId);
      entry.current = promptId;
      if (index > 0 && entry.state.status === 'running') setState(entry, { ...entry.state, pass: index + 1, chunkProgress: 0 });
      followPrompt(entry, promptId, index);
      remember(takeId, entry);
    },

    /**
     * A cancel accepted while the prompt was being queued found nothing to stop: stop
     * it now. Best effort, and the accepted cancel stays whatever ComfyUI answers, so
     * the chain still queues no later scene.
     */
    async stopAfterCancel(takeId) {
      const entry = entries.get(takeId);
      if (!entry?.cancelling || !isActiveRun(entry.state)) return;
      try {
        await stopCurrent(entry);
      } catch { /* the scene runs on; the chain stops after it */ }
    },

    /** Whether a cancel was asked for (a chain then queues no later scene). */
    isCancelling: (takeId) => entries.get(takeId)?.cancelling === true,

    /** The history entry of the prompt once it succeeded; rejects how it failed, or `cancelled` when a cancel took it from the queue. */
    outcome(takeId, promptId) {
      const entry = entries.get(takeId);
      return new Promise((resolve, reject) => {
        if (entry) entry.abort = reject;
        watcher.done(promptId).then(resolve, reject);
      }).finally(() => {
        if (!entry) return;
        entry.abort = null;
        if (entry.current === promptId) entry.current = null;
      });
    },

    /** Follow a single-pass run to its end: done with its SaveVideo file, else failed or cancelled. Never rejects. */
    watch(takeId, promptId) {
      return store.outcome(takeId, promptId)
        .then((history) => {
          const handle = savedVideoOf(history);
          if (!handle) throw coded('no_output', 'ComfyUI finished the run but saved no video');
          store.finish(takeId, handle);
        })
        .catch((err) => store.fail(takeId, err));
    },

    finish(takeId, resultHandle) {
      const entry = entries.get(takeId);
      if (!entry || !isActiveRun(entry.state)) return;
      end(takeId, entry, stateOf('done', { pass: entry.passes, passes: entry.passes, chunkProgress: 100, resultPath: resultHandle }));
    },

    /** The run stopped on an error; an interrupt or a cancel reads cancelled. */
    fail(takeId, err) {
      const entry = entries.get(takeId);
      if (!entry || !isActiveRun(entry.state)) return;
      const { pass, chunkProgress, passes } = entry.state;
      if (STOPPED.has(err?.code)) {
        end(takeId, entry, stateOf('cancelled', { pass, passes, chunkProgress }));
        return;
      }
      end(takeId, entry, stateOf('failed', { pass, passes, chunkProgress, error: errorOf(err) }));
    },
  };
  return store;
}

/**
 * @param {object} deps
 * @param {ReturnType<import('./comfyApi.mjs').createComfyApi>} deps.api
 * @param {object} deps.pack                 packs/simplijutsu-pack.json (the presets' video blocks)
 * @param {Array<object>} deps.recipes       recipesFromPack
 * @param {ReturnType<typeof createComfyRunStore>} deps.runs
 * @param {(takeId: string) => object} [deps.media]  the run's RunMedia (default: createComfyRunMedia)
 * @param {() => Set<string>|Promise<Set<string>>} deps.objectInfo  the node classes ComfyUI has
 * @param {ReturnType<import('./cutOuts.mjs').createComfyCutOuts>|null} [deps.cutOuts]
 * @param {(key: string, fallback?: string, vars?: object) => string} deps.t  the page's copy (no run copy needs it yet)
 * @param {string} deps.clientId             the watcher's: ComfyUI sends a prompt's events to the client that queued it
 * @param {(handle: string) => Promise<{seconds: number}>} [deps.shapeOf]  the clip's probed shape
 * @param {object} [deps.document]           where a download link is made
 * @param {() => string} [deps.makeTakeId]
 */
export function createComfyRunActions({
  api,
  pack,
  recipes,
  runs,
  media = (takeId) => createComfyRunMedia({ api: api.api, takeId }),
  objectInfo,
  cutOuts = null,
  t,
  clientId,
  shapeOf = (handle) => api.api('/simplijutsu/api/clip/probe', { handle }),
  document = globalThis.document,
  makeTakeId = () => newTakeId(),
}) {
  const recipeOf = (id) => recipes.find((r) => r.id === id) ?? null;
  const presetOf = (id) => (Array.isArray(pack?.presets) ? pack.presets : []).find((p) => p.id === id) ?? null;
  const workflows = new Map();

  async function workflowText(video) {
    const name = workflowNameOf(video);
    if (!workflows.has(name)) workflows.set(name, await api.getText(`/simplijutsu/api/workflow/${encodeURIComponent(name)}`));
    return workflows.get(name);
  }

  /** Whether the run's window is shorter than the clip (it then runs on a cut). A clip that will not probe is cut. */
  async function runsOnCut(clip) {
    if (clip.start > 0) return true;
    try {
      return needsTrim(clip, (await shapeOf(clip.path))?.seconds);
    } catch {
      return true;
    }
  }

  async function trimmed(clip) {
    const answer = await api.api('/simplijutsu/api/clip/trim', { handle: clip.path, start: clip.start, seconds: clip.seconds });
    if (typeof answer?.handle !== 'string' || !answer.handle) throw coded('bad_answer', 'The clip could not be cut to the run');
    return answer.handle;
  }

  /** The clip's own sound as SimpliGen sends it (16-bit PCM, 32000 Hz, stereo), or null for a silent clip. */
  async function ownTrackOf(runMedia, clip, seconds) {
    const window = { startSeconds: 0, durationSeconds: seconds, sampleRate: REF_SOUND_SAMPLE_RATE, channels: REF_SOUND_CHANNELS };
    const path = await runMedia.cutSound(clip, window, 'own_sound');
    return typeof path === 'string' && path ? { path, durationSeconds: seconds } : null;
  }

  /** One prompt for the whole run; resolves once it is queued, then follows it. */
  async function singlePass({ takeId, runMedia, request, pass }) {
    const windowed = await windowReferenceMedia({
      referenceVideos: request.referenceVideos,
      referenceAudios: request.referenceAudios,
      requestedSeconds: Number(request.duration),
      fps: pass.mediaConfig.referenceVideoFps,
      media: runMedia,
    });
    const graph = await renderPass({
      ...pass,
      request: { ...request, referenceVideos: windowed.referenceVideos, referenceAudios: windowed.referenceAudios },
      prefix: scenePrefix(takeId, 0),
    });
    const promptId = await api.queuePrompt(graph, clientId);
    runs.started(takeId, { passes: 1, chained: false });
    runs.queued(takeId, promptId, 0);
    runs.watch(takeId, promptId);
  }

  /**
   * The scene chain. Resolves once the first scene is queued (a failure before that
   * rejects, and no run is held); the chain then goes on and ends the run itself.
   */
  function sceneChain({ takeId, runMedia, request, pass, setup }) {
    const passes = setup.plan.scenes.length;
    let started = false;
    let firstQueued;
    let firstFailed;
    const first = new Promise((resolve, reject) => { firstQueued = resolve; firstFailed = reject; });

    // The takes this run held, by their name in the input folder's root: what each holds.
    const held = new Map();

    /** Put the take a scene saved where the next scene's loader reads it; null leaves that scene to pictures. */
    async function holdTake(history, index) {
      const saved = savedTakeOf(history);
      if (!saved) return null;
      try {
        const answer = await api.api('/simplijutsu/api/take/hold', { takeId, saved });
        if (typeof answer?.file !== 'string' || !answer.file) return null;
        held.set(answer.file, answer.header ?? null);
        return answer.file;
      } catch (err) {
        console.warn(`SimpliJutsu: scene ${index + 1}'s take could not be held; the next scene gets its last frames as pictures`, err);
        return null;
      }
    }

    async function runScene({ index, request: sceneRequest }) {
      // runSceneChain cut each scene's clips already; its reference sounds it leaves alone.
      const { referenceAudios } = await windowReferenceMedia({
        referenceAudios: sceneRequest.referenceAudios,
        requestedSeconds: Number(sceneRequest.duration),
        media: runMedia,
      });
      const graph = await renderPass({
        ...pass,
        request: { ...sceneRequest, referenceAudios },
        prefix: scenePrefix(takeId, index),
        takeStage: sceneTakeStage(sceneRequest, (file) => held.get(file) ?? null),
      });
      if (runs.isCancelling(takeId)) throw cancelledError();
      const promptId = await api.queuePrompt(graph, clientId);
      if (!started) {
        started = true;
        runs.started(takeId, { passes, chained: true });
        firstQueued();
      }
      runs.queued(takeId, promptId, index);
      // A cancel that came while the prompt was being queued found nothing to stop.
      if (runs.isCancelling(takeId)) runs.stopAfterCancel(takeId);
      const history = await runs.outcome(takeId, promptId);
      const handle = savedVideoOf(history);
      if (!handle) throw coded('no_output', `ComfyUI finished scene ${index + 1} but saved no video`);
      // A held scene says so: core then joins it where its picture is still the take before's.
      return { file: handle, take: sceneRequest.keepTake ? await holdTake(history, index) : null, held: continuesFromH3Take(graph) };
    }

    runSceneChain({
      request,
      setup,
      media: runMedia,
      seedBase: seedOf(request.seed),
      beforeScene: () => { if (runs.isCancelling(takeId)) throw cancelledError(); },
      runScene,
      // With the hand-off nodes each scene opens on the very frames the scene before made, so
      // the run does not jump where two parts meet; without them, the tail goes as pictures.
      holdsTakes: holdsTakes(pass.classes),
    }).then(
      ({ file }) => runs.finish(takeId, file),
      (err) => { if (started) runs.fail(takeId, err); else firstFailed(err); },
    );
    return first;
  }

  return {
    /**
     * Start a run: cut the pictures out when the run asks for it (bg_download_failed,
     * bg_failed), cut the clip to the run's window when it is shorter than the clip, cut
     * the clip's own sound when the mode keeps it, then queue ONE prompt, or the first
     * scene of a chain when ComfyUI has the scene guide node and the run is long.
     * @param {import('../editor/hostContract.mjs').RunInput} input
     * @param {'local'|'cloud'} where
     */
    async startRun(input, where) {
      if (where !== 'local') throw noCloud();
      const recipe = recipeOf(input?.recipeId);
      const preset = presetOf(input?.recipeId);
      if (!recipe || !preset) throw new Error(`Unknown recipe: ${input?.recipeId}`);
      // The model's download is started before anything is awaited, as in SimpliGen,
      // where an await here would lose the Run click.
      const cutsOut = input.removeBackground === true && Boolean(cutOuts?.getState().offered);
      const download = cutsOut ? cutOuts.startInstallIfNeeded() : null;
      const takeId = makeTakeId();
      let pictures = input.pictures ?? [];
      if (cutsOut) {
        await download;
        const handles = await cutOuts.prepare(pictures.map((p) => p.path));
        pictures = pictures.map((p, i) => ({ ...p, path: handles[i] }));
      }
      const { clip } = input;
      const video = (await runsOnCut(clip)) ? await trimmed(clip) : clip.path;
      const runMedia = media(takeId);
      const ownTrack = recipe.sound === 'kept' ? await ownTrackOf(runMedia, video, clip.seconds) : null;
      const inputs = jobInputsFor({ ...input, pictures, clip: { ...clip, path: video } }, recipe, { ownTrack });
      const { mediaConfig, prompt, request } = jobDataFor({ id: preset.id, mediaType: 'video', config: mediaConfigOf(preset) }, inputs);
      const [workflowJson, classes] = await Promise.all([workflowText(preset.video), objectInfo()]);
      const pass = { presetId: preset.id, mediaConfig, prompt, workflowJson, classes };
      const setup = classes.has(SCENE_GUIDE_NODE_CLASS) ? sceneChainSetup(request, mediaConfig) : null;
      if (setup) await sceneChain({ takeId, runMedia, request, pass, setup });
      else await singlePass({ takeId, runMedia, request, pass });
      return { takeId };
    },

    /** Rejects (code CANCEL_FAILED) when ComfyUI did not stop the run. */
    cancelRun: (takeId) => runs.cancel(takeId),

    /**
     * The take's two folders go: its results (output/simplijutsu/<take>) and its working
     * files (input/simplijutsu/runs/<take>). A take whose run still goes is left (cancel it first).
     */
    async deleteTake(takeId) {
      if (isActiveRun(runs.getRun(takeId))) return;
      await api.api('/simplijutsu/api/take/delete', { takeId });
      runs.forget(takeId);
    },

    /** Save the take's file: a hidden download link to ComfyUI's /view of it. */
    downloadTake(take) {
      if (typeof take?.path !== 'string' || !take.path || !document) return;
      const a = document.createElement('a');
      a.href = viewUrlOf(take.path);
      a.download = take.path.split('/').pop();
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
    },
  };
}
