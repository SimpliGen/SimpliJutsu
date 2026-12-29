// The SimpliGen host's recipes store: the SimpliJutsu pack's presets as the editor's
// Recipe list (see src/shared/recipes.mjs), with each preset's readiness as SimpliGen
// answers it.

import { presetIdOf, recipesFromPack, studioPresetsOf } from '../shared/recipes.mjs';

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
    const before = lastView.get(preset.id);
    if (before === key) return;
    lastView.set(preset.id, key);
    // An install that ended may have brought files the other presets share (Swap a
    // Person's brings most of Swap a Thing's), and their own views do not change: ask them too.
    if (before?.startsWith('true|') && key.startsWith('false|') && snapshot.status === 'ready') {
      refresh(presets.filter((p) => p !== preset));
    }
    const ready = await latestReadiness(preset);
    if (ready === STALE) return;
    if (readyById[preset.id] === ready && snapshot.status === 'ready') return;
    readyById[preset.id] = ready;
    if (snapshot.status === 'ready') rebuild();
  }

  /** Every preset's readiness again (or those of `list`); subscribers hear of it only when one changed. */
  async function refresh(list = presets) {
    let changed = false;
    for (const preset of list) {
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
