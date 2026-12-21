// The standalone host's recipes store: the SimpliJutsu pack's presets as the editor's
// Recipe list (src/shared/recipes.mjs), each ready only when this ComfyUI has the node
// classes its workflow uses, is new enough, and has every model file.

import { recipesFromPack, studioPresetsOf } from '../shared/recipes.mjs';
import { workflowNameOf } from './prepare.mjs';
import { readinessOf } from './readiness.mjs';

const errorOf = (e) => ({ code: e?.code ?? 'failed', message: e?.message ?? String(e) });

/**
 * The recipes as a small external store for `useSyncExternalStore`. The first subscriber
 * starts the check: every recipe is listed at once, each `checking`, then each one's
 * answer is published as it arrives. The last one leaving lets the next first subscriber
 * ask again. Answers can arrive out of order, so only the latest ask per recipe counts.
 * @param {{api: object, pack: object}} deps  api is createComfyApi's
 */
export function createComfyRecipesStore({ api, pack }) {
  const presets = studioPresetsOf(pack);
  const answers = new Map();
  const readyById = {};
  const blockerById = {};
  const workflows = new Map();
  const asks = new Map();
  const listeners = new Set();
  let snapshot = { status: 'ready', recipes: recipesFromPack(pack, {}) };
  let started = false;

  const publish = () => {
    snapshot = { status: 'ready', recipes: recipesFromPack(pack, readyById, blockerById) };
    for (const fn of [...listeners]) fn();
  };

  async function workflowText(preset) {
    const name = workflowNameOf(preset.video);
    if (!workflows.has(name)) workflows.set(name, await api.getText(`/simplijutsu/api/workflow/${encodeURIComponent(name)}`));
    return workflows.get(name);
  }

  /** What ComfyUI has, asked once for a pass over several recipes. */
  const environment = () => Promise.all([api.systemStats(), api.objectInfo()]).then(([stats, objectInfo]) => ({
    comfyVersion: stats?.system?.comfyui_version,
    objectInfo,
  }));

  async function check(preset, env) {
    const ask = (asks.get(preset.id) ?? 0) + 1;
    asks.set(preset.id, ask);
    let answer;
    try {
      const { comfyVersion, objectInfo } = await env;
      const [text, models] = await Promise.all([
        workflowText(preset),
        api.get(`/simplijutsu/api/models/${encodeURIComponent(preset.id)}`),
      ]);
      answer = readinessOf({ video: preset.video, workflowText: text, objectInfo, comfyVersion, models });
    } catch (e) {
      answer = {
        ready: false, comfyOld: false, missingPacks: [], missingClasses: [], missingFiles: [], installable: false,
        checkFailed: true, error: errorOf(e),
      };
    }
    if (asks.get(preset.id) !== ask) return;
    answers.set(preset.id, answer);
    readyById[preset.id] = answer.ready;
    // Files missing keep the install line; only a pack, a node or an old ComfyUI is "setup".
    const setupOnly = !answer.ready && !answer.checkFailed && answer.missingFiles.length === 0;
    if (setupOnly) blockerById[preset.id] = 'setup';
    else delete blockerById[preset.id];
    publish();
  }

  async function run(list) {
    // One ask of ComfyUI itself, shared by the recipes of this pass. A refusal reaches
    // each check, which then reports its recipe as not checked.
    const env = environment();
    env.catch(() => {});
    for (const preset of list) await check(preset, env);
  }

  return {
    getSnapshot: () => snapshot,
    /** The recipe's readiness (what is missing), or null while it is being checked. */
    readinessOf: (recipeId) => answers.get(recipeId) ?? null,

    /** Ask again, for one recipe or all; resolves when the answers are in. */
    async refresh(recipeId) {
      const list = recipeId ? presets.filter((p) => p.id === recipeId) : presets;
      await run(list);
    },

    subscribe(fn) {
      listeners.add(fn);
      if (!started) {
        started = true;
        answers.clear();
        for (const k of Object.keys(readyById)) delete readyById[k];
        for (const k of Object.keys(blockerById)) delete blockerById[k];
        snapshot = { status: 'ready', recipes: recipesFromPack(pack, {}) };
        run(presets);
      }
      return () => {
        listeners.delete(fn);
        if (listeners.size === 0) started = false;
      };
    },
  };
}
