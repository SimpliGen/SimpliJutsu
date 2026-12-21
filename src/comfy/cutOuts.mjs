import { BG_DOWNLOAD_FAILED, BG_FAILED } from '../editor/hostContract.mjs';
import { handleFromComfy, uploadNameOf } from './handles.mjs';

// Cut-outs before a swap, on ComfyUI's own background removal nodes (the BiRefNet model).
// A character picture's own backdrop leaks into the people swap, so a run can have its
// pictures cut out onto light grey first. This is the ComfyUI twin of the SimpliGen host's
// cut-outs: the same state shape for the editor ({offered, installed, bytes, progress}),
// the same two error codes, and a cut-out kept for the page's life so a picture is cut once.

const MODEL_ID = 'background-removal';
const MODEL_FILE = 'birefnet.safetensors';
const MODEL_BYTES = 444473596;
/** 0xEBEBEB, the grey SimpliGen cuts onto (235, 235, 235). */
const GREY = 15461355;
const CUTOUTS_DIR = 'input/simplijutsu/cutouts';
const PREFIX = 'simplijutsu/cutouts/cut';
const NEEDED = ['LoadBackgroundRemovalModel', 'RemoveBackground'];

const INITIAL = Object.freeze({ offered: false, installed: false, bytes: MODEL_BYTES, progress: null });

function coded(code, message, cause) {
  const err = new Error(message);
  err.code = code;
  if (cause !== undefined) err.cause = cause;
  return err;
}

/**
 * The prompt that cuts one picture out onto grey. ComfyUI 0.48 added `resolution` to
 * RemoveBackground (default 1024); 0.45 has none and refuses an unknown input, so it is
 * sent only when `resolution` says the node takes it.
 * @param {string} uploadName  a LoadImage name (`simplijutsu/uploads/a.png`)
 * @param {string} prefix      the SaveImage filename_prefix
 * @param {{resolution?: boolean}} [options]
 */
export function cutOutGraph(uploadName, prefix, { resolution = false } = {}) {
  return {
    1: { class_type: 'LoadImage', inputs: { image: uploadName } },
    2: { class_type: 'GetImageSize', inputs: { image: ['1', 0] } },
    3: { class_type: 'EmptyImage', inputs: { width: ['2', 0], height: ['2', 1], batch_size: 1, color: GREY } },
    4: { class_type: 'LoadBackgroundRemovalModel', inputs: { bg_removal_name: MODEL_FILE } },
    5: {
      class_type: 'RemoveBackground',
      inputs: { bg_removal_model: ['4', 0], image: ['1', 0], ...(resolution ? { resolution: 1024 } : {}) },
    },
    6: {
      class_type: 'ImageCompositeMasked',
      inputs: { destination: ['3', 0], source: ['1', 0], x: 0, y: 0, resize_source: false, mask: ['5', 0] },
    },
    7: { class_type: 'SaveImage', inputs: { images: ['6', 0], filename_prefix: prefix } },
  };
}

const sameState = (a, b) => a.offered === b.offered && a.installed === b.installed && a.progress === b.progress;

/**
 * @param {{
 *   api: ReturnType<import('./comfyApi.mjs').createComfyApi>,
 *   watcher: ReturnType<import('./promptWatcher.mjs').createPromptWatcher>,
 *   objectInfo: () => Promise<Set<string>>,
 *   installs: ReturnType<import('./installs.mjs').createInstalls>,
 *   clientId: string,
 * }} deps  `clientId` is the watcher's: ComfyUI sends a prompt's events to the client that queued it.
 */
export function createComfyCutOuts({ api, watcher, objectInfo, installs, clientId }) {
  let state = INITIAL;
  let asked = false;
  let known = false;
  let reading = null;
  let takesResolution = false;
  /** source handle -> cut-out handle, for the page's life. */
  const kept = new Map();
  let queue = Promise.resolve();
  const listeners = new Set();

  const publish = (next) => {
    if (sameState(state, next)) return;
    state = Object.freeze(next);
    for (const fn of [...listeners]) fn();
  };

  /** The share of the model downloaded while the install store is fetching this file, else null. */
  function progressNow() {
    const s = installs.getState();
    if (!s.active || installs.activePreset() !== MODEL_ID) return null;
    return s.total > 0 ? Math.min(1, s.received / s.total) : 0;
  }

  /** Ask ComfyUI what it has: the two nodes, RemoveBackground's inputs and the model file. */
  function read() {
    if (!reading) {
      reading = (async () => {
        const classes = await objectInfo();
        const offered = NEEDED.every((c) => classes.has(c));
        let installed = false;
        if (offered) {
          takesResolution = (await api.nodeInputs('RemoveBackground'))?.has('resolution') === true;
          installed = (await api.get(`/simplijutsu/api/models/${MODEL_ID}`))?.ready === true;
        }
        publish({ ...state, offered, installed, progress: progressNow() });
        known = true;
      })().catch(() => {
        asked = false; // ask again on a later read
      }).finally(() => { reading = null; });
    }
    return reading;
  }

  let wasActive = false;
  installs.subscribe(() => {
    const active = installs.getState().active && installs.activePreset() === MODEL_ID;
    publish({ ...state, progress: progressNow() });
    // An install that just ended: the file may be there now.
    if (wasActive && !active) read();
    wasActive = active;
  });

  async function cutOne(source) {
    const promptId = await api.queuePrompt(
      cutOutGraph(uploadNameOf(source), PREFIX, { resolution: takesResolution }),
      clientId,
    );
    const entry = await watcher.done(promptId);
    const image = Object.values(entry.outputs ?? {}).flatMap((o) => o.images ?? []).find((i) => i.type === 'output');
    if (!image) throw coded(BG_FAILED, 'ComfyUI made no cut-out picture');
    const out = await api.api('/simplijutsu/api/file/to-input', {
      handle: handleFromComfy(image),
      dir: CUTOUTS_DIR,
    });
    if (typeof out?.handle !== 'string' || !out.handle) throw coded(BG_FAILED, 'The cut-out could not be kept');
    return out.handle;
  }

  async function cutAll(handles) {
    if (!known) await read(); // takesResolution must be known before the first graph
    const out = [];
    for (const source of handles) {
      if (!kept.has(source)) {
        try {
          kept.set(source, await cutOne(source));
        } catch (e) {
          throw e?.code === BG_FAILED ? e : coded(BG_FAILED, 'The background could not be removed', e);
        }
      }
      out.push(kept.get(source));
    }
    return out;
  }

  return {
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    /** The first read asks ComfyUI; the state is the initial one until it answers. */
    getState() {
      if (!asked) {
        asked = true;
        read();
      }
      return state;
    },

    /** Install the model when it is offered and missing; rejects bg_download_failed when it is still missing after. */
    async startInstallIfNeeded() {
      if (!known) await read();
      if (!state.offered || state.installed) return;
      await installs.start(MODEL_ID);
      // start() hands back the run already going when another preset is installing, and that
      // run never tried our model. activePreset() names the preset a run was started for, so
      // once it has ended (whatever its outcome) the model's own install is started for real.
      if (installs.activePreset() !== MODEL_ID) await installs.start(MODEL_ID);
      await read();
      if (!state.installed) throw coded(BG_DOWNLOAD_FAILED, 'The background removal download stopped', installs.getState().error ?? undefined);
    },

    /** The cut-out input handle of each picture, in order; one picture at a time, runs one after another. */
    prepare(handles) {
      const run = queue.then(() => cutAll(handles));
      queue = run.catch(() => {});
      return run;
    },
  };
}
