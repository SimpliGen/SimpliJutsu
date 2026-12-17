// The SimpliGen host's recipes: the SimpliJutsu pack's presets read as the editor's
// Recipe (hostContract.mjs). Everything a studio needs from a preset comes from its
// `video` block and the `video.simplijutsu` block in it.
//
// How many parts a run takes is not decided here: it is `computeSceneChainPlan`,
// the same plan the render splits the clip by. What a run asks SimpliGen for
// (size label, ratio, seconds) is `runOptions`, read by both the run and the
// estimate so the two never disagree.

import { computeSceneChainPlan, resolveSceneChainConfig } from '@simpligen/workflow-core';
import { MODE_ORDER } from '../editor/model/modes.mjs';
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
function recipeFromPreset(preset, ready) {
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
    sound: video.acceptsReferenceVideos?.soundtrack && studio.mode !== 'motion' ? 'kept' : 'new',
    passesFor: (seconds) => passesFor(video, seconds),
    cloud: false,
    ready: ready === true,
    // SimpliGen checks a plugin's model files by their content the first time it sees
    // them, which can take minutes for large files: until it answers, the mode waits.
    checking: ready === undefined,
  };
}

/** The pack's studio presets, ordered people, things, motion; others are left out. */
function studioPresetsOf(pack) {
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
 */
export function recipesFromPack(pack, readyById = {}) {
  return studioPresetsOf(pack).map((p) => recipeFromPreset(p, typeof readyById[p.id] === 'boolean' ? readyById[p.id] : undefined));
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

/**
 * The recipes as a small external store for `useSyncExternalStore`. The first
 * subscriber starts the load and watches the presets. The load lists every recipe at
 * once, each `checking`, then asks each preset's readiness in turn and publishes every
 * answer as it comes, so one mode is usable while the next is still checked; a
 * `presets.view` event for one of them asks its readiness again when the view's busy
 * flag or actions changed (an install starting, pausing or ending; not each progress
 * step). Answers can arrive out of order, so only the latest ask per preset counts.
 * The last one leaving unwatches them; the next first subscriber asks every
 * readiness again.
 * @param {{sg: object, pack: object}} deps
 */
export function createRecipesStore({ sg, pack }) {
  const presets = studioPresetsOf(pack);
  const ownIds = new Set(presets.map((p) => presetIdOf(p.id)));
  const readyById = {};
  const listeners = new Set();
  let snapshot = { status: 'loading', recipes: [] };
  let loading = null;
  let unsubscribeView = null;
  /** preset id -> the number of its latest readiness ask; an older answer is dropped. */
  const asks = new Map();
  /** preset id -> the busy flag and actions of its last view. */
  const lastView = new Map();
  const STALE = Symbol('stale');

  const publish = (next) => {
    snapshot = next;
    for (const fn of [...listeners]) fn();
  };
  const rebuild = () => publish({ status: 'ready', recipes: recipesFromPack(pack, readyById) });

  async function readinessOf(preset) {
    try {
      const answer = await sg.presets.readiness({ presetId: presetIdOf(preset.id), mediaType: 'video' });
      return answer?.ready === true;
    } catch {
      return false;
    }
  }

  /** The preset's readiness, or STALE when a newer ask was made meanwhile. */
  async function latestReadiness(preset) {
    const ask = (asks.get(preset.id) ?? 0) + 1;
    asks.set(preset.id, ask);
    const ready = await readinessOf(preset);
    return asks.get(preset.id) === ask ? ready : STALE;
  }

  function load() {
    if (!loading) {
      rebuild();
      loading = (async () => {
        for (const preset of presets) {
          const ready = await latestReadiness(preset);
          if (ready === STALE || readyById[preset.id] === ready) continue;
          readyById[preset.id] = ready;
          rebuild();
        }
      })();
    }
    return loading;
  }

  /** What in a view can change readiness: busy, and the actions offered. */
  const viewKey = (view) => `${view?.busy === true}|${Array.isArray(view?.actions) ? view.actions.join(',') : ''}`;

  async function onView(event) {
    if (!ownIds.has(event?.id)) return;
    const preset = presets.find((p) => presetIdOf(p.id) === event.id);
    const key = viewKey(event.view);
    if (lastView.get(preset.id) === key) return;
    lastView.set(preset.id, key);
    const ready = await latestReadiness(preset);
    if (ready === STALE) return;
    if (readyById[preset.id] === ready && snapshot.status === 'ready') return;
    readyById[preset.id] = ready;
    if (snapshot.status === 'ready') rebuild();
  }

  /** Every preset's readiness again; subscribers hear of it only when one changed. */
  async function refresh() {
    let changed = false;
    for (const preset of presets) {
      const ready = await latestReadiness(preset);
      if (ready === STALE) continue;
      if (readyById[preset.id] !== ready) changed = true;
      readyById[preset.id] = ready;
    }
    if (changed) rebuild();
  }

  /** Call `presets.watch` or `presets.unwatch` for every preset (a refusal is left). */
  function each(method) {
    for (const p of presets) {
      try {
        Promise.resolve(sg.presets[method]({ presetId: presetIdOf(p.id), mediaType: 'video' })).catch(() => {});
      } catch { /* the install button still works without our watch */ }
    }
  }

  function start() {
    unsubscribeView = sg.on('presets.view', onView);
    each('watch');
    // An install may have finished while nobody listened: ask again.
    if (loading) loading.then(refresh);
    else load();
  }

  function stop() {
    if (!unsubscribeView) return;
    unsubscribeView();
    unsubscribeView = null;
    // Views are not heard while nobody listens: the next one is news again.
    lastView.clear();
    each('unwatch');
  }

  return {
    load,
    getSnapshot: () => snapshot,
    subscribe(fn) {
      listeners.add(fn);
      if (!unsubscribeView) start();
      return () => {
        listeners.delete(fn);
        if (listeners.size === 0) stop();
      };
    },
    dispose() {
      listeners.clear();
      stop();
    },
  };
}
