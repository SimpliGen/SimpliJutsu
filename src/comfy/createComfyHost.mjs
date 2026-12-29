// SimpliJutsu's host in a browser page served by ComfyUI: the editor's Host contract
// (hostContract.mjs) over ComfyUI's HTTP API and our /simplijutsu/api routes. This file
// only composes the modules beside it (recipes, installs, clips, cut-outs, runs, the
// session) and adds the React hooks, each a thin useSyncExternalStore over one of their
// stores. Every call to ComfyUI goes through `api` (createComfyApi's), so the whole host
// runs under `node --test` with a fake. The editor cannot tell it from SimpliGen's.

import React from 'react';
import { HOST_CONTRACT_VERSION } from '../editor/hostContract.mjs';
import { recipesFromPack, studioPresetsOf } from '../shared/recipes.mjs';
import { createSession } from '../shared/session.mjs';
import { pageClientId } from './clientId.mjs';
import { browserStorage } from './storage.mjs';
import { createComfyClips } from './clips.mjs';
import { createComfyCutOuts } from './cutOuts.mjs';
import { createInstalls } from './installs.mjs';
import { createObjectInfoReader } from './objectInfoReader.mjs';
import { createPromptWatcher } from './promptWatcher.mjs';
import { createComfyRecipesStore } from './recipes.mjs';
import { createRunRecords } from './runRecords.mjs';
import { createComfyRunActions, createComfyRunStore } from './runs.mjs';

/** Where the browser keeps the studio session (localStorage). */
export const COMFY_SESSION_KEY = 'simplijutsu.session';

function keptSession(storage) {
  try {
    const text = storage?.getItem(COMFY_SESSION_KEY);
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/**
 * @param {object} deps
 * @param {ReturnType<import('./comfyApi.mjs').createComfyApi>} deps.api
 * @param {object} deps.pack                  the pack (GET /simplijutsu/api/pack)
 * @param {{t: Function}} deps.translator     createTranslator's
 * @param {Record<string, string>} [deps.guides]  prompting guide text by mode (people has none)
 * @param {(guide: string) => void} [deps.openGuidePanel]
 * @param {{getItem: Function, setItem: Function}|null} [deps.storage]  localStorage: the session and the run records
 * @param {string} [deps.clientId]            the tab's kept ComfyUI client id (clientId.mjs)
 * @param {Document} [deps.document]          where file inputs and download links are made
 * @returns {import('../editor/hostContract.mjs').Host & {
 *   clipStrip: Function, useBackgroundRemoval: Function, copyText: Function,
 *   stores: {recipes: ReturnType<typeof createComfyRecipesStore>, installs: ReturnType<typeof createInstalls>},
 *   dispose: () => void,
 * }}  `stores` is for the page's slots (createComfySlots), not the editor.
 */
export function createComfyHost({
  api,
  pack,
  translator,
  guides = {},
  openGuidePanel = () => {},
  storage = browserStorage('localStorage'),
  clientId = pageClientId(browserStorage('sessionStorage')),
  document = globalThis.document,
}) {
  const t = (key, fallback, vars) => translator.t(key, fallback, vars);

  // One /object_info read shared by everyone; the recipes' check reads it anew.
  const objectInfo = createObjectInfoReader(() => api.objectInfo());
  const recipesStore = createComfyRecipesStore({ api: { ...api, objectInfo: objectInfo.refresh }, pack });
  const presetIds = new Set(studioPresetsOf(pack).map((p) => p.id));
  const installs = createInstalls({
    api,
    // An install that ended: ask ComfyUI again what every recipe has, since recipes share
    // files (Swap a Person's install brings most of Swap a Thing's). The background
    // removal model is not a recipe; the cut-outs read their own state.
    onDone: (presetId) => { if (presetIds.has(presetId)) recipesStore.refresh(); },
  });

  const watcher = createPromptWatcher({ api, clientId });
  const clips = createComfyClips({ api, document });
  const cutOuts = createComfyCutOuts({ api, watcher, objectInfo: objectInfo.read, installs, clientId });
  const runs = createComfyRunStore({ api, records: createRunRecords({ storage }), watcher });
  const runActions = createComfyRunActions({
    api,
    pack,
    recipes: recipesFromPack(pack),
    runs,
    objectInfo: objectInfo.read,
    cutOuts,
    t,
    clientId,
    shapeOf: clips.shapeOf,
    document,
  });

  const session = createSession({
    initial: keptSession(storage),
    storage: {
      set: ({ value }) => storage?.setItem(COMFY_SESSION_KEY, JSON.stringify(value)),
    },
  });

  return {
    contractVersion: HOST_CONTRACT_VERSION,
    edition: 'free',
    t,

    useRecipes() {
      return React.useSyncExternalStore(recipesStore.subscribe, recipesStore.getSnapshot);
    },

    pickClip: clips.pickClip,
    probeClip: clips.probeClip,
    pickPicture: clips.pickPicture,
    attachPicture: clips.attachPicture,
    mediaUrl: clips.mediaUrl,
    clipStrip: clips.clipStrip,

    startRun: runActions.startRun,
    cancelRun: runActions.cancelRun,
    deleteTake: runActions.deleteTake,
    downloadTake: runActions.downloadTake,

    /** The run's state; a run this page does not hold (the page was reloaded) is picked up again by its id. */
    useRun(takeId) {
      const state = React.useSyncExternalStore(runs.subscribe, () => (takeId ? runs.getRun(takeId) : null));
      React.useEffect(() => {
        if (takeId && !runs.getRun(takeId)) runs.resume(takeId);
      }, [takeId]);
      return state;
    },

    /** Background removal's state: { offered, installed, bytes, progress } (cutOuts.mjs). */
    useBackgroundRemoval() {
      return React.useSyncExternalStore(cutOuts.subscribe, cutOuts.getState);
    },

    /** ComfyUI gives no time estimate. */
    useEstimate() {
      return null;
    },

    /** Copy through the browser (called straight from the click); rejects where there is no clipboard (plain http on a LAN). */
    copyText(text) {
      const clipboard = globalThis.navigator?.clipboard;
      if (typeof clipboard?.writeText !== 'function') return Promise.reject(new Error('The clipboard is not available here'));
      return clipboard.writeText(text);
    },

    openGuide(recipe) {
      const guide = recipe?.mode ? guides[recipe.mode] : null;
      if (guide) openGuidePanel(guide);
    },

    session,

    stores: { recipes: recipesStore, installs },

    /** Stop listening and write a waiting session save (the page is closing). */
    dispose() {
      runs.dispose();
      watcher.close();
      session.flush();
    },
  };
}
