// The model install, as a small external store for `useSyncExternalStore`. The Python
// side downloads one file at a time and answers its own state; this store starts it,
// polls that state while it runs and tells its owner when it ended, so the recipes ask
// ComfyUI what is present again.

const POLL_MS = 1000;
/**
 * Failed polls in a row before the page gives up on an install. One failed answer (ComfyUI
 * busy, a hiccup on the network) must not read as stopped while the download goes on.
 */
export const MAX_POLL_FAILURES = 5;

const IDLE = Object.freeze({ active: false, file: null, done: 0, count: 0, received: 0, total: 0, error: null });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errorOf = (e) => ({ code: e?.code ?? 'failed', message: e?.message ?? String(e) });

/**
 * @param {{
 *   api: {get: Function, api: Function},
 *   onDone?: (presetId: string) => void,
 *   wait?: (ms: number) => Promise<void>,
 * }} deps
 */
export function createInstalls({ api, onDone, wait = sleep }) {
  const listeners = new Set();
  let state = IDLE;
  let presetId = null;
  /** The loop that is polling now, or null. */
  let running = null;

  const publish = (next) => {
    state = next;
    for (const fn of [...listeners]) fn();
  };

  async function poll() {
    // The ask that started it has already said it is active.
    let failures = 0;
    while (state.active) {
      await wait(POLL_MS);
      try {
        publish(await api.get('/simplijutsu/api/install'));
        failures = 0;
      } catch (e) {
        failures += 1;
        // The state shown stays the last one read until the failures run out.
        if (failures >= MAX_POLL_FAILURES) publish({ ...IDLE, error: errorOf(e) });
      }
    }
  }

  return {
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getState: () => state,
    /** The preset the current state (progress or error) belongs to. */
    activePreset: () => presetId,

    /** Starts installing a preset's models and resolves when the install has ended. */
    async start(id) {
      if (running) return running;
      presetId = id;
      running = (async () => {
        try {
          publish(await api.api(`/simplijutsu/api/models/${encodeURIComponent(id)}/install`));
        } catch (e) {
          publish({ ...IDLE, error: errorOf(e) });
        }
        await poll();
        if (!state.error) onDone?.(id);
      })().finally(() => { running = null; });
      return running;
    },

    async cancel() {
      try {
        publish(await api.api('/simplijutsu/api/install/cancel'));
      } catch { /* the poll shows the truth */ }
    },
  };
}
