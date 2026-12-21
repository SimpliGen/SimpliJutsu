// The page's ComfyUI client id. ComfyUI sends a prompt's socket events only to the client
// id that queued it, so the id is kept for the tab (sessionStorage): a reloaded page that
// picks a run up again still hears how it ends.

export const CLIENT_ID_KEY = 'simplijutsu.clientId';

/** crypto.randomUUID exists only in a secure context, and ComfyUI is often opened over plain http on a LAN. */
const randomId = () => globalThis.crypto?.randomUUID?.()
  ?? `sj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

/**
 * The tab's kept id, made and kept on first use. A storage that cannot be used gives a
 * fresh id each time (the page then works, but a reload does not hear a resumed run's end).
 * @param {{getItem: Function, setItem: Function}|null|undefined} storage  sessionStorage
 * @param {() => string} [makeId]
 */
export function pageClientId(storage, makeId = randomId) {
  try {
    const known = storage?.getItem(CLIENT_ID_KEY);
    if (typeof known === 'string' && known) return known;
  } catch { /* storage refused: a fresh id below */ }
  const id = makeId();
  try { storage?.setItem(CLIENT_ID_KEY, id); } catch { /* kept for this page only */ }
  return id;
}
