import { comfyError } from './comfyApi.mjs';

// One socket for the whole page. It opens on first use and reopens after a drop; every time it
// opens, each followed prompt is checked against /history, so an end that came while the
// socket was closed is found there instead of being lost.
//
// While the socket reads open, each followed prompt is also checked against /history every
// CHECK_EVERY_MS. ComfyUI sends a prompt's events only to the client id that queued it and
// drops that id's socket when any socket with the id closes; a duplicated tab shares the id
// (sessionStorage is copied), so an open socket can go deaf without closing.

/** How often a followed prompt is checked against /history while the socket is open. */
export const CHECK_EVERY_MS = 20_000;

const END_TYPES = new Set(['execution_success', 'execution_error', 'execution_interrupted']);

/** The end (if any) that a history entry records, as a synthetic socket message. */
function endOf(promptId, entry) {
  const status = entry?.status;
  if (!status) return null;
  const messages = status.messages ?? [];
  const find = (type) => messages.find((m) => m?.[0] === type)?.[1];
  const failed = find('execution_error');
  if (failed) return { type: 'execution_error', data: { prompt_id: promptId, ...failed } };
  const interrupted = find('execution_interrupted');
  if (interrupted) return { type: 'execution_interrupted', data: { prompt_id: promptId, ...interrupted } };
  if (status.status_str === 'success' || status.completed === true) {
    return { type: 'execution_success', data: { prompt_id: promptId } };
  }
  if (status.status_str === 'error') {
    return { type: 'execution_error', data: { prompt_id: promptId, exception_message: 'The run failed' } };
  }
  return null;
}

const failureOf = (message) => {
  const data = message.data ?? {};
  if (message.type === 'execution_interrupted') {
    return comfyError('interrupted', 'The run was stopped', { exceptionType: 'interrupted' });
  }
  return comfyError('execution_error', data.exception_message ?? 'The run failed', {
    exceptionType: data.exception_type ?? null,
  });
};

/**
 * @param {{ api: ReturnType<import('./comfyApi.mjs').createComfyApi>, clientId: string,
 *           wait?: (ms: number) => Promise<void>, retryMs?: number, checkEveryMs?: number,
 *           setInterval?: Function, clearInterval?: Function }} deps
 */
export function createPromptWatcher({
  api, clientId, retryMs = 1000, wait = (ms) => new Promise((r) => setTimeout(r, ms)),
  checkEveryMs = CHECK_EVERY_MS,
  setInterval: startTimer = globalThis.setInterval,
  clearInterval: stopTimer = globalThis.clearInterval,
}) {
  const followers = new Map(); // promptId -> Set of handlers
  let closeSocket = null;
  let stopped = false;
  let isOpen = false;
  let checker = null;
  let checking = false;

  const dispatch = (message) => {
    const id = message.data?.prompt_id;
    if (!id) return;
    for (const handler of [...(followers.get(id) ?? [])]) handler(message);
  };

  /** Read a history entry, trying again when ComfyUI does not answer; null once the tries are spent. */
  async function readHistory(promptId, tries = 5, needEntry = false) {
    for (let i = 0; i < tries; i += 1) {
      try {
        const entry = await api.history(promptId);
        if (entry || !needEntry || i === tries - 1) return entry;
        await wait(200);
        continue;
      } catch {
        if (i < tries - 1) await wait(200);
      }
    }
    return null;
  }

  /** Whether a followed prompt already ended (before it was followed, or while the socket was closed). */
  async function check(promptId) {
    const end = endOf(promptId, await readHistory(promptId));
    if (end && followers.has(promptId)) dispatch(end);
  }

  /** One slow pass over the followed prompts: an end found in /history ends the follow as a socket end does. */
  async function checkAll() {
    if (checking) return;
    checking = true;
    try {
      for (const id of [...followers.keys()]) {
        const end = endOf(id, await readHistory(id, 1));
        if (end && followers.has(id)) dispatch(end);
      }
    } finally {
      checking = false;
    }
  }

  /** The slow check runs while the socket reads open and something is followed, and only then. */
  function updateChecker() {
    const wanted = isOpen && !stopped && followers.size > 0;
    if (wanted && !checker) {
      checker = startTimer(() => { checkAll(); }, checkEveryMs);
      checker?.unref?.(); // never what keeps a Node process (a test) alive
    } else if (!wanted && checker) {
      stopTimer(checker);
      checker = null;
    }
  }

  function open() {
    if (closeSocket || stopped) return;
    closeSocket = api.openSocket(clientId, dispatch, {
      onOpen: () => {
        isOpen = true;
        updateChecker();
        for (const id of [...followers.keys()]) check(id);
      },
      onClose: async () => {
        closeSocket = null;
        isOpen = false;
        updateChecker();
        if (stopped || followers.size === 0) return;
        await wait(retryMs);
        if (followers.size > 0) open();
      },
    });
  }

  function follow(promptId, onEvent) {
    if (!followers.has(promptId)) followers.set(promptId, new Set());
    followers.get(promptId).add(onEvent);
    // A prompt can end before it is followed (a fully cached run), and the socket will never say so.
    if (isOpen) check(promptId);
    open();
    updateChecker();
    return () => {
      const set = followers.get(promptId);
      set?.delete(onEvent);
      if (set?.size === 0) followers.delete(promptId);
      updateChecker();
    };
  }

  /** Resolves with the history entry on success; rejects {code, message, exceptionType} on an error or stop. */
  function done(promptId) {
    return new Promise((resolve, reject) => {
      const unfollow = follow(promptId, async (message) => {
        if (!END_TYPES.has(message.type)) return;
        unfollow();
        if (message.type !== 'execution_success') { reject(failureOf(message)); return; }
        const entry = await readHistory(promptId, 6, true);
        if (entry) resolve(entry);
        else reject(comfyError('history_missing', 'ComfyUI finished the run but holds no record of it'));
      });
    });
  }

  return {
    follow,
    done,
    /** Close the socket for good (the page is going away). */
    close() {
      stopped = true;
      closeSocket?.();
      closeSocket = null;
      isOpen = false;
      updateChecker();
    },
  };
}
