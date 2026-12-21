// SimpliJutsu's host inside SimpliGen: the editor's Host contract (hostContract.mjs)
// over the plugin toolkit. This file only composes the modules beside it (recipes,
// clips, runs, estimate, session, incoming clip, cut-outs) and adds the React hooks, each a thin
// useSyncExternalStore over one of their stores. Every call to SimpliGen goes
// through `sg`, which has the shape of the toolkit's `simpligen` object, so the
// whole host runs under `node --test` with a fake.

import React from 'react';
import { HOST_CONTRACT_VERSION } from '../editor/hostContract.mjs';
import { recipesFromPack } from '../shared/recipes.mjs';
import { createRecipesStore } from './recipes.mjs';
import { createFileCache, createClipActions } from './clips.mjs';
import { createRunStore, createRunActions } from './runs.mjs';
import { createEstimateStore, estimateKey } from './estimate.mjs';
import { createSession } from '../shared/session.mjs';
import { createIncomingClip } from './incomingClip.mjs';
import { createCutOuts } from './cutOuts.mjs';

/**
 * @param {object} deps
 * @param {object} deps.sg                    the toolkit's `simpligen` object
 * @param {object} deps.pack                  packs/simplijutsu-pack.json
 * @param {{t: Function}} deps.translator     createTranslator's
 * @param {{initial: object|null}} deps.session  the session SimpliGen held when the page opened
 * @param {Record<string, string>} [deps.guides]  prompting guide text by mode (people has none)
 * @param {() => void} [deps.onDropRefused]    tell the user a dropped file cannot be used
 * @param {(guide: string) => void} [deps.openGuidePanel]
 * @param {string|null} [deps.baseHref]       the page's address (default: location.href)
 * @returns {import('../editor/hostContract.mjs').Host & {clipStrip: Function, useIncomingClip: Function, pickCharacterPicture: Function, useBackgroundRemoval: Function, dispose: () => void}}
 */
export function createSimpliGenHost({
  sg,
  pack,
  translator,
  session,
  guides = {},
  onDropRefused = () => {},
  openGuidePanel = () => {},
  baseHref,
}) {
  const files = createFileCache(baseHref === undefined ? {} : { baseHref });
  const clips = createClipActions({ sg, files, onDropRefused });
  const incoming = createIncomingClip({ sg, files });
  const recipesStore = createRecipesStore({ sg, pack });
  const runs = createRunStore({ sg, files });
  const cutOuts = createCutOuts({ sg });
  const runActions = createRunActions({
    sg,
    recipes: recipesFromPack(pack),
    runs,
    files,
    shapeOf: clips.shapeOf,
    t: (key, fallback, vars) => translator.t(key, fallback, vars),
    cutOuts,
  });
  const estimates = createEstimateStore({ sg });
  const savedSession = createSession({ initial: session?.initial ?? null, storage: sg.storage });

  return {
    contractVersion: HOST_CONTRACT_VERSION,
    edition: 'simpligen',
    t: (key, fallback, vars) => translator.t(key, fallback, vars),

    useRecipes() {
      return React.useSyncExternalStore(recipesStore.subscribe, recipesStore.getSnapshot);
    },

    pickClip: clips.pickClip,
    probeClip: clips.probeClip,
    pickPicture: clips.pickPicture,
    attachPicture: clips.attachPicture,
    pickCharacterPicture: clips.pickCharacterPicture,
    mediaUrl: clips.mediaUrl,
    clipStrip: clips.clipStrip,

    /** The latest clip SimpliGen handed over (Send to), or null. */
    useIncomingClip() {
      return React.useSyncExternalStore(incoming.subscribe, incoming.getSnapshot);
    },

    startRun: runActions.startRun,
    cancelRun: runActions.cancelRun,
    deleteTake: runActions.deleteTake,
    downloadTake: runActions.downloadTake,

    /** The run's state; a run this page does not hold is picked up again by its id. */
    useRun(takeId) {
      const state = React.useSyncExternalStore(runs.subscribe, () => (takeId ? runs.getRun(takeId) : null));
      React.useEffect(() => {
        if (takeId && !runs.getRun(takeId)) runs.resume(takeId);
      }, [takeId]);
      return state;
    },

    /**
     * Background removal's state: { offered, installed, bytes, progress }. `offered` is
     * false on a SimpliGen without it; `progress` (0 to 1) is set while the model downloads.
     */
    useBackgroundRemoval() {
      return React.useSyncExternalStore(cutOuts.subscribe, cutOuts.getState);
    },

    useEstimate(input, recipe) {
      const key = estimateKey(input, recipe);
      const estimate = React.useSyncExternalStore(estimates.subscribe, () => estimates.get(key));
      React.useEffect(() => {
        if (key) estimates.request(input, recipe);
      }, [key]);
      return estimate;
    },

    /** Copy through SimpliGen (the call must be made inside the click that asked). */
    copyText(text) {
      return sg.app.copyText({ text });
    },

    openGuide(recipe) {
      const guide = recipe?.mode ? guides[recipe.mode] : null;
      if (guide) openGuidePanel(guide);
    },

    session: savedSession,

    /** Stop listening and write a waiting session save (the page is closing). */
    dispose() {
      recipesStore.dispose();
      incoming.dispose();
      runs.dispose();
      cutOuts.dispose();
      savedSession.flush();
    },
  };
}
