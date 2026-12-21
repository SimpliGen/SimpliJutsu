// The ComfyUI host's files: choosing a clip or picture, uploading it, probing a clip, the
// address the page loads a held file from, and the clip's frame strip. A file the page
// holds is named by its handle (handles.mjs), which is the editor's `path`.
//
// Unlike SimpliGen, a page in the browser may take a file dropped on it, so a dropped
// File is uploaded like a chosen one. Uploads go through our own route (comfyApi's
// uploadFile), which takes the multi-GB clips ComfyUI's /upload/image refuses.

import { viewUrlOf } from './handles.mjs';

const isHandle = (v) => typeof v === 'string' && v.length > 0;
const nameOfHandle = (handle) => handle.split('/').pop() || handle;

/**
 * A hidden file input, clicked at once (inside the user's click, which the browser
 * requires), answering the chosen File or null when the chooser is cancelled.
 * @param {Document} document
 * @param {string} accept
 */
function chooseFile(document, accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    let settled = false;
    const finish = (file) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(file ?? null);
    };
    input.addEventListener('change', () => finish(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => finish(null));
    document.body.appendChild(input);
    input.click();
  });
}

/**
 * @param {object} deps
 * @param {ReturnType<import('./comfyApi.mjs').createComfyApi>} deps.api
 * @param {Document} [deps.document]  where the hidden file inputs are made
 */
export function createComfyClips({ api, document = globalThis.document }) {
  const shapes = new Map();

  /** The clip's shape, probed once per handle (the run asks for it again). A failed probe is not kept. */
  function shapeOf(handle) {
    if (!shapes.has(handle)) {
      const asking = api.api('/simplijutsu/api/clip/probe', { handle });
      shapes.set(handle, asking);
      asking.catch(() => { if (shapes.get(handle) === asking) shapes.delete(handle); });
    }
    return shapes.get(handle);
  }

  /** A File uploaded, or a handle as it is, with the name to show. */
  async function held(fileOrHandle) {
    if (isHandle(fileOrHandle)) return { handle: fileOrHandle, name: nameOfHandle(fileOrHandle) };
    const handle = await api.uploadFile(fileOrHandle);
    return { handle, name: fileOrHandle.name || nameOfHandle(handle) };
  }

  async function picture(file) {
    const { handle, name } = await held(file);
    return { path: handle, name };
  }

  return {
    shapeOf,

    /** Needs a click. The chosen clip's File (probeClip uploads it), or null when cancelled. */
    pickClip: () => chooseFile(document, 'video/*'),

    /** The clip's shape (ClipInfo). A File, chosen or dropped, is uploaded first. ComfyUI finds no hard cuts. */
    async probeClip(fileOrHandle) {
      const { handle, name } = await held(fileOrHandle);
      const shape = await shapeOf(handle);
      return {
        path: handle,
        name,
        seconds: Number(shape?.seconds) || 0,
        width: Number(shape?.width) || 0,
        height: Number(shape?.height) || 0,
        hasAudio: Boolean(shape?.hasAudio),
        cuts: Array.isArray(shape?.cuts) ? shape.cuts : [],
      };
    },

    /** Needs a click. The chosen picture, uploaded, or null when cancelled. */
    async pickPicture() {
      const file = await chooseFile(document, 'image/*');
      return file ? picture(file) : null;
    },

    /** A dropped picture, uploaded. */
    attachPicture: (file) => picture(file),

    /** ComfyUI's /view of a held file; empty for anything that is not a handle (never throws while drawing). */
    mediaUrl(handle) {
      try {
        return viewUrlOf(handle);
      } catch {
        return '';
      }
    },

    /**
     * The clip's frames side by side for the timeline, or null when they cannot be made
     * (the timeline then shows no frames).
     */
    async clipStrip(handle, { count, height }) {
      try {
        const strip = await api.api('/simplijutsu/api/clip/strip', { handle, count, height });
        if (!isHandle(strip?.handle)) return null;
        return { url: viewUrlOf(strip.handle), count: strip.count, tileWidth: strip.tileWidth, tileHeight: strip.tileHeight };
      } catch {
        return null;
      }
    },
  };
}
