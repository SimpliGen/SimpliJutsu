// The recipes: the SimpliJutsu pack's presets read as the editor's
// Recipe (hostContract.mjs). Everything a studio needs from a preset comes from its
// `video` block and the `video.simplijutsu` block in it.
//
// How many parts a run takes is not decided here: it is `computeSceneChainPlan`,
// the same plan the render splits the clip by. What a run asks SimpliGen for
// (size label, ratio, seconds) is `runOptions`, read by both the run and the
// estimate so the two never disagree.

import { computeSceneChainPlan, resolveSceneChainConfig } from '@simpligen/workflow-core';
import { MODES, MODE_ORDER } from '../editor/model/modes.mjs';
import { nearestAspect } from '../editor/model/clipMath.mjs';

/** The pack every SimpliJutsu preset lives in. */
export const PACK_ID = 'simplijutsu-pack';

/** The ratio a run asks for when no offered ratio fits the clip. */
const FALLBACK_ASPECT = '16:9';

/** The name SimpliGen knows a preset by: `<pack id>:<preset id>`. */
export function presetIdOf(recipeId) {
  return `${PACK_ID}:${recipeId}`;
}

const studioOf = (video) => (video && typeof video === 'object' ? video.simplijutsu ?? null : null);

/** How many parts (scene chain passes) a run of `seconds` takes for this video block. */
export function passesFor(video, seconds) {
  const chain = resolveSceneChainConfig(video, 'video');
  if (!chain || !(seconds > 0)) return 1;
  try {
    return computeSceneChainPlan({ durationSeconds: seconds, config: chain }).scenes.length;
  } catch {
    // Past the longest chain: the slider never offers it, so count the most there can be.
    return chain.maxScenes ?? 1;
  }
}

/**
 * @param {{id: string, name: string, video: object}} preset
 * @param {boolean|undefined} ready undefined while SimpliGen has not answered (`checking`)
 * @returns {import('../editor/hostContract.mjs').Recipe & {sizes: Array<{index: number, label: string, aspects: string[]}>}}
 */
function recipeFromPreset(preset, ready, blocker) {
  const { video } = preset;
  const studio = studioOf(video);
  const options = Array.isArray(video.resolutionOptions) ? video.resolutionOptions : [];
  return {
    mode: studio.mode,
    id: preset.id,
    name: preset.name,
    range: { min: video.duration?.min, max: video.duration?.max },
    slots: video.acceptsReferenceImages?.max ?? 1,
    // `aspects` is the host's own: the ratios the size offers, read by runAspect.
    sizes: options.map((o, index) => ({ index, label: o.label, aspects: Object.keys(o.aspects ?? {}) })),
    defaultSize: video.defaultResolutionTier ?? 0,
    qualities: Array.isArray(video.qualities) && video.qualities.length ? video.qualities : null,
    credit: studio.credit ?? null,
    // Only a mode that keeps the clip's sound plays it; restyle and motion make their own.
    sound: video.acceptsReferenceVideos?.soundtrack && MODES[studio.mode].sound === 'kept' ? 'kept' : 'new',
    passesFor: (seconds) => passesFor(video, seconds),
    cloud: false,
    ready: ready === true,
    // SimpliGen checks a plugin's model files by their content the first time it sees
    // them, which can take minutes for large files: until it answers, the mode waits.
    checking: ready === undefined,
    ...(blocker === 'setup' ? { blocker } : {}),
  };
}

/** The pack's studio presets, in MODE_ORDER (people, things, restyle, motion); others are left out. */
export function studioPresetsOf(pack) {
  const presets = Array.isArray(pack?.presets) ? pack.presets : [];
  return presets
    .filter((p) => MODE_ORDER.includes(studioOf(p?.video)?.mode))
    .sort((a, b) => MODE_ORDER.indexOf(a.video.simplijutsu.mode) - MODE_ORDER.indexOf(b.video.simplijutsu.mode));
}

/**
 * The studio's recipes from the pack. `readyById` answers per preset id whether its
 * local models are ready; a preset it does not name has no answer yet (checking, not ready).
 * @param {object} pack
 * @param {Record<string, boolean>} [readyById]
 * @param {Record<string, 'setup'>} [blockerById] presets held back only by ComfyUI's setup
 */
export function recipesFromPack(pack, readyById = {}, blockerById = {}) {
  return studioPresetsOf(pack).map((p) => recipeFromPreset(p, typeof readyById[p.id] === 'boolean' ? readyById[p.id] : undefined, blockerById[p.id]));
}

/**
 * The ratio a run asks for: the chosen size's offered ratio nearest the clip's own,
 * else 16:9.
 * @param {import('../editor/hostContract.mjs').RunInput} input
 * @param {{sizes: Array<{index: number, aspects?: string[]}>}} recipe
 */
export function runAspect(input, recipe) {
  const size = recipe?.sizes?.find((s) => s.index === input.size);
  const aspects = Array.isArray(size?.aspects) ? size.aspects : [];
  return nearestAspect(input.clip.width, input.clip.height, aspects) ?? FALLBACK_ASPECT;
}

/**
 * What a run asks SimpliGen for (`inputs.options` of queue.submit and presets.estimate):
 * the size's label, the ratio, the run seconds, and a seed only when one is set.
 */
export function runOptions(input, recipe) {
  const size = recipe?.sizes?.find((s) => s.index === input.size);
  return {
    resolution: size?.label ?? null,
    aspectRatio: runAspect(input, recipe),
    durationSeconds: input.clip.seconds,
    ...(Number.isFinite(input.seed) ? { seed: input.seed } : {}),
  };
}
