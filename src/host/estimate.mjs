// How long a run will take, as SimpliGen measures it on this PC (presets.estimate),
// asked with the same options the run sends (shared/recipes.mjs runOptions). SimpliGen
// does not name the card, so `gpuLabel` is empty. The answers are held per key in a
// small store for useSyncExternalStore.

import { presetIdOf, runOptions } from '../shared/recipes.mjs';

/**
 * The estimate of one run, or null when there is none (no input, no recipe, no
 * measurement, or SimpliGen could not say).
 * @param {object} sg
 * @param {import('../editor/hostContract.mjs').RunInput|null} input
 * @param {import('../editor/hostContract.mjs').Recipe|null} recipe
 * @returns {Promise<{minutes: number, gpuLabel: string}|null>}
 */
export async function estimateFor(sg, input, recipe) {
  try {
    return await askEstimate(sg, input, recipe);
  } catch {
    return null;
  }
}

/** estimateFor, but a call that fails rejects (the store then asks again next time). */
async function askEstimate(sg, input, recipe) {
  if (!input?.clip || !recipe) return null;
  const answer = await sg.presets.estimate({
    presetId: presetIdOf(recipe.id),
    mediaType: 'video',
    inputs: { options: runOptions(input, recipe) },
  });
  const minutes = answer?.minutes;
  return Number.isFinite(minutes) ? { minutes, gpuLabel: '' } : null;
}

/** What an estimate depends on, as one string; null without an input or a recipe. */
export function estimateKey(input, recipe) {
  if (!input?.clip || !recipe) return null;
  return JSON.stringify([presetIdOf(recipe.id), runOptions(input, recipe)]);
}

/**
 * Estimates by key: `request` asks once per key, `get` reads the answer (null until
 * it lands, and when there is none). A call that fails is not kept, so the next
 * request for the key asks again.
 * @param {{sg: object}} deps
 */
export function createEstimateStore({ sg }) {
  const answers = new Map();
  const asked = new Set();
  const listeners = new Set();

  return {
    get: (key) => (key ? answers.get(key) ?? null : null),
    request(input, recipe) {
      const key = estimateKey(input, recipe);
      if (!key || asked.has(key)) return;
      asked.add(key);
      askEstimate(sg, input, recipe).then(
        (answer) => {
          answers.set(key, answer);
          for (const fn of [...listeners]) fn();
        },
        // Not kept: the next ask for this key tries again.
        () => { asked.delete(key); },
      );
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
